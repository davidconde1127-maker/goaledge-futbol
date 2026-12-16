/**
 * Football statistical engine:
 * - Exponentially weighted Home/Away attack & defense ratings
 * - Exact Poisson scoreline matrix (1X2, Double Chance, DNB, Over/Under goals, BTTS, Top scores)
 * - Corner kick model (expected total & home/away corners, Over/Under 7.5–11.5)
 * - Zero-leakage out-of-sample backtest
 * - Odds EV & fractional Kelly stake recommendations
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function numOrNull(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function poissonPmf(k, lambda) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let fact = 1;
  for (let i = 2; i <= k; i += 1) fact *= i;
  return (Math.exp(-lambda) * Math.pow(lambda, k)) / fact;
}

function poissonCdf(maxK, lambda) {
  let sum = 0;
  for (let k = 0; k <= maxK; k += 1) {
    sum += poissonPmf(k, lambda);
  }
  return clamp(sum, 0, 1);
}

function createTeam(name, leagueCode) {
  return {
    name,
    leagueCode,
    matches: 0,
    homeMatches: 0,
    awayMatches: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    gfHome: 0,
    gaHome: 0,
    gfAway: 0,
    gaAway: 0,
    cornersForHome: 0,
    cornersAgainstHome: 0,
    cornersSamplesHome: 0,
    cornersForAway: 0,
    cornersAgainstAway: 0,
    cornersSamplesAway: 0,
    recent: [], // { date, dateNum, isHome, opponent, gf, ga, hc, ac, result }
  };
}

function getOrCreateTeam(teamsMap, name, leagueCode) {
  let t = teamsMap.get(name);
  if (!t) {
    t = createTeam(name, leagueCode);
    teamsMap.set(name, t);
  }
  return t;
}

function weightedRecentStats(team, isHomeSide) {
  const list = team.recent;
  if (!list.length) {
    return { gf: 1.35, ga: 1.25, cf: 5.0, ca: 5.0, cornerSamples: 0, formPts: 1.35 };
  }
  let wSum = 0;
  let gfSum = 0;
  let gaSum = 0;
  let ptsSum = 0;
  let cwSum = 0;
  let cfSum = 0;
  let caSum = 0;

  for (let i = list.length - 1; i >= 0; i -= 1) {
    const idx = list.length - 1 - i;
    if (idx >= 12) break;
    const m = list[i];
    const recency = Math.exp(-idx * 0.14);
    const venueWeight = m.isHome === isHomeSide ? 1.35 : 0.85;
    const w = recency * venueWeight;
    wSum += w;
    gfSum += w * m.gf;
    gaSum += w * m.ga;
    const pts = m.result === 'W' ? 3 : m.result === 'D' ? 1 : 0;
    ptsSum += w * pts;

    if (m.cf !== null && m.ca !== null) {
      cwSum += w;
      cfSum += w * m.cf;
      caSum += w * m.ca;
    }
  }

  return {
    gf: wSum > 0 ? gfSum / wSum : 1.35,
    ga: wSum > 0 ? gaSum / wSum : 1.25,
    formPts: wSum > 0 ? ptsSum / wSum : 1.35,
    cf: cwSum > 0 ? cfSum / cwSum : 5.0,
    ca: cwSum > 0 ? caSum / cwSum : 5.0,
    cornerSamples: cwSum > 0 ? 1 : 0,
  };
}

/**
 * Estimates full match probabilities (1X2, Goals O/U, BTTS, Corners)
 * between homeTeam and awayTeam using current league baselines.
 */
export function predictFootballMatch(homeTeam, awayTeam, leagueStats) {
  const avgHomeGoals = leagueStats.avgHomeGoals || 1.48;
  const avgAwayGoals = leagueStats.avgAwayGoals || 1.18;
  const avgHomeCorners = leagueStats.avgHomeCorners || 5.3;
  const avgAwayCorners = leagueStats.avgAwayCorners || 4.4;

  const hStats = weightedRecentStats(homeTeam, true);
  const aStats = weightedRecentStats(awayTeam, false);

  // Shrinkage toward league average when sample is small
  const shrinkH = clamp(homeTeam.matches / 10, 0.25, 1);
  const shrinkA = clamp(awayTeam.matches / 10, 0.25, 1);

  const homeAttack = 1 + shrinkH * (hStats.gf / avgHomeGoals - 1);
  const homeDefense = 1 + shrinkH * (hStats.ga / avgAwayGoals - 1);
  const awayAttack = 1 + shrinkA * (aStats.gf / avgAwayGoals - 1);
  const awayDefense = 1 + shrinkA * (aStats.ga / avgHomeGoals - 1);

  // Slight form adjustment
  const formDiff = (hStats.formPts - aStats.formPts) * 0.04;
  const lambdaHome = clamp(avgHomeGoals * homeAttack * awayDefense * (1 + formDiff), 0.35, 3.8);
  const lambdaAway = clamp(avgAwayGoals * awayAttack * homeDefense * (1 - formDiff), 0.25, 3.4);

  // Exact Poisson scoreline matrix 0..8 x 0..8
  let pHomeWin = 0;
  let pDraw = 0;
  let pAwayWin = 0;
  let pBttsYes = 0;
  const overGoals = { 0.5: 0, 1.5: 0, 2.5: 0, 3.5: 0 };
  const exactScores = [];

  for (let hg = 0; hg <= 8; hg += 1) {
    const pH = poissonPmf(hg, lambdaHome);
    for (let ag = 0; ag <= 8; ag += 1) {
      const pA = poissonPmf(ag, lambdaAway);
      const p = pH * pA;
      if (hg > ag) pHomeWin += p;
      else if (hg === ag) pDraw += p;
      else pAwayWin += p;

      if (hg >= 1 && ag >= 1) pBttsYes += p;
      const total = hg + ag;
      if (total > 0.5) overGoals[0.5] += p;
      if (total > 1.5) overGoals[1.5] += p;
      if (total > 2.5) overGoals[2.5] += p;
      if (total > 3.5) overGoals[3.5] += p;

      if (hg <= 4 && ag <= 4) {
        exactScores.push({ score: `${hg}-${ag}`, prob: p });
      }
    }
  }

  const totalMass = pHomeWin + pDraw + pAwayWin || 1;
  pHomeWin /= totalMass;
  pDraw /= totalMass;
  pAwayWin /= totalMass;

  exactScores.sort((a, b) => b.prob - a.prob);

  // Corner kick model
  const hasCornerData = hStats.cornerSamples > 0 && aStats.cornerSamples > 0;
  const lambdaCornersHome = hasCornerData
    ? clamp(avgHomeCorners * (hStats.cf / avgHomeCorners) * (aStats.ca / avgHomeCorners), 2.5, 9.5)
    : clamp(avgHomeCorners * (0.75 + 0.25 * (lambdaHome / avgHomeGoals)), 3.0, 8.5);
  const lambdaCornersAway = hasCornerData
    ? clamp(avgAwayCorners * (aStats.cf / avgAwayCorners) * (hStats.ca / avgAwayCorners), 2.0, 8.5)
    : clamp(avgAwayCorners * (0.75 + 0.25 * (lambdaAway / avgAwayGoals)), 2.2, 7.5);
  const lambdaCornersTotal = lambdaCornersHome + lambdaCornersAway;

  const cornersOver = {};
  for (const line of [7.5, 8.5, 9.5, 10.5, 11.5]) {
    cornersOver[String(line)] = clamp(1 - poissonCdf(Math.floor(line), lambdaCornersTotal), 0.02, 0.98);
  }

  // Confidence Index (0-100)
  const sampleScore = clamp(Math.min(homeTeam.matches, awayTeam.matches) / 14, 0, 1) * 55;
  const cornerBonus = hasCornerData ? 15 : 5;
  const maxWinProb = Math.max(pHomeWin, pDraw, pAwayWin);
  const clarityScore = clamp((maxWinProb - 0.34) * 65, 0, 30);
  const confidence = Math.round(clamp(sampleScore + cornerBonus + clarityScore, 20, 96));

  return {
    lambdaHome: Number(lambdaHome.toFixed(2)),
    lambdaAway: Number(lambdaAway.toFixed(2)),
    expectedTotalGoals: Number((lambdaHome + lambdaAway).toFixed(2)),
    winner: {
      home: pHomeWin,
      draw: pDraw,
      away: pAwayWin,
      doubleChance1X: clamp(pHomeWin + pDraw, 0, 0.99),
      doubleChanceX2: clamp(pAwayWin + pDraw, 0, 0.99),
      doubleChance12: clamp(pHomeWin + pAwayWin, 0, 0.99),
      dnbHome: pHomeWin + pAwayWin > 0 ? pHomeWin / (pHomeWin + pAwayWin) : 0.5,
      dnbAway: pHomeWin + pAwayWin > 0 ? pAwayWin / (pHomeWin + pAwayWin) : 0.5,
    },
    goals: {
      over05: overGoals[0.5],
      over15: overGoals[1.5],
      over25: overGoals[2.5],
      under25: clamp(1 - overGoals[2.5], 0, 1),
      over35: overGoals[3.5],
    },
    btts: {
      yes: clamp(pBttsYes, 0, 1),
      no: clamp(1 - pBttsYes, 0, 1),
    },
    corners: {
      hasRealCornerData: hasCornerData,
      expectedHome: Number(lambdaCornersHome.toFixed(1)),
      expectedAway: Number(lambdaCornersAway.toFixed(1)),
      expectedTotal: Number(lambdaCornersTotal.toFixed(1)),
      over: cornersOver,
    },
    topExactScores: exactScores.slice(0, 5).map((s) => ({
      score: s.score,
      probPct: Number((s.prob * 100).toFixed(1)),
    })),
    confidence,
  };
}

/**
 * Evaluates user-provided bookmaker odds across markets and recommends best picks + Kelly stake.
 */
export function evaluateFootballMarkets(prediction, homeName, awayName, options = {}) {
  const bankroll = Math.max(1, numOrNull(options.bankroll) || 1000);
  const kellyFraction = clamp(numOrNull(options.kellyFraction) ?? 0.25, 0.05, 1.0);

  const candidates = [
    {
      market: 'Ganador (1X2)',
      pick: `${homeName} (Local)`,
      prob: prediction.winner.home,
      odds: numOrNull(options.oddsHome),
    },
    {
      market: 'Ganador (1X2)',
      pick: 'Empate (X)',
      prob: prediction.winner.draw,
      odds: numOrNull(options.oddsDraw),
    },
    {
      market: 'Ganador (1X2)',
      pick: `${awayName} (Visita)`,
      prob: prediction.winner.away,
      odds: numOrNull(options.oddsAway),
    },
    {
      market: 'Doble Oportunidad',
      pick: `${homeName} o Empate (1X)`,
      prob: prediction.winner.doubleChance1X,
      odds: numOrNull(options.odds1X),
    },
    {
      market: 'Goles Totales',
      pick: 'Más de 2.5 Goles',
      prob: prediction.goals.over25,
      odds: numOrNull(options.oddsOver25),
    },
    {
      market: 'Goles Totales',
      pick: 'Menos de 2.5 Goles',
      prob: prediction.goals.under25,
      odds: numOrNull(options.oddsUnder25),
    },
    {
      market: 'Ambos Marcan',
      pick: 'Ambos Marcan: Sí',
      prob: prediction.btts.yes,
      odds: numOrNull(options.oddsBttsYes),
    },
    {
      market: 'Tiros de Esquina',
      pick: 'Más de 9.5 Córners',
      prob: prediction.corners.over['9.5'],
      odds: numOrNull(options.oddsCornersOver95),
    },
  ];

  const evaluated = candidates.map((c) => {
    const validOdds = c.odds && c.odds > 1.01 ? c.odds : null;
    const fairOdds = Number((1 / clamp(c.prob, 0.02, 0.98)).toFixed(2));
    if (!validOdds) {
      return {
        ...c,
        fairOdds,
        odds: null,
        ev: null,
        edge: null,
        stakePct: 0,
        stakeAmount: 0,
      };
    }
    const ev = c.prob * validOdds - 1;
    const edge = c.prob - 1 / validOdds;
    const kellyFull = ev > 0 ? clamp(ev / (validOdds - 1), 0, 0.25) : 0;
    const stakePct = ev > 0 ? clamp(kellyFull * kellyFraction, 0, 0.05) : 0;
    return {
      ...c,
      fairOdds,
      odds: validOdds,
      ev,
      edge,
      stakePct: Number((stakePct * 100).toFixed(2)),
      stakeAmount: Number((bankroll * stakePct).toFixed(2)),
    };
  });

  // Top statistical probability picks (even without odds)
  const highProbPicks = [...evaluated]
    .filter((x) => x.prob >= 0.62)
    .sort((a, b) => b.prob - a.prob);

  // Best EV picks when odds are entered
  const valuePicks = [...evaluated]
    .filter((x) => x.ev !== null && x.ev > 0.015)
    .sort((a, b) => b.ev - a.ev);

  const primary = valuePicks[0] || highProbPicks[0] || evaluated[0];
  let badge = 'SOLO_ESTADISTICA';
  let label = 'Análisis Estadístico';
  let summary = `Mercado de mayor probabilidad: ${primary.pick} (${(primary.prob * 100).toFixed(1)}%, cuota justa ${primary.fairOdds}).`;

  if (valuePicks.length > 0 && valuePicks[0].prob >= 0.60) {
    badge = 'ALTA_PROB_VALOR';
    label = 'Alta Probabilidad + Valor';
    summary = `${valuePicks[0].pick} combina ${(valuePicks[0].prob * 100).toFixed(1)}% de probabilidad y EV +${(valuePicks[0].ev * 100).toFixed(1)}% a cuota ${valuePicks[0].odds}.`;
  } else if (valuePicks.length > 0) {
    badge = 'VALUE_BET';
    label = 'Apuesta de Valor (EV+)';
    summary = `${valuePicks[0].pick} tiene EV +${(valuePicks[0].ev * 100).toFixed(1)}% frente a la cuota ${valuePicks[0].odds}.`;
  } else if (highProbPicks.length > 0) {
    badge = 'ALTA_PROB';
    label = 'Alta Probabilidad (≥65%)';
    summary = `${highProbPicks[0].pick} alcanza ${(highProbPicks[0].prob * 100).toFixed(1)}% de probabilidad. Busca cuota mayor a ${highProbPicks[0].fairOdds}.`;
  }

  return {
    bankroll,
    kellyFraction,
    evaluated,
    highProbPicks: highProbPicks.slice(0, 4),
    valuePicks: valuePicks.slice(0, 4),
    recommendation: {
      badge,
      label,
      summary,
      pick: primary.pick,
      market: primary.market,
      prob: primary.prob,
      fairOdds: primary.fairOdds,
      odds: primary.odds,
      ev: primary.ev,
      stakePct: primary.stakePct,
      stakeAmount: primary.stakeAmount,
    },
  };
}

/**
 * Builds a league engine chronologically from sorted matches and computes
 * out-of-sample backtest metrics over the latest matches.
 */
export function buildLeagueEngine(leagueMeta, sortedMatches) {
  const teams = new Map();
  let totalMatches = 0;
  let sumHomeGoals = 0;
  let sumAwayGoals = 0;
  let sumHomeCorners = 0;
  let sumAwayCorners = 0;
  let cornerMatches = 0;
  let latestDateNum = 0;

  const backtest = {
    total: 0,
    correct1X2: 0,
    highProbTotal: 0,
    highProbCorrect: 0,
    over25Total: 0,
    over25Correct: 0,
    bttsTotal: 0,
    bttsCorrect: 0,
  };

  for (const m of sortedMatches) {
    const homeName = m.HomeTeam || m.Home;
    const awayName = m.AwayTeam || m.Away;
    const hg = numOrNull(m.FTHG !== undefined ? m.FTHG : m.HG);
    const ag = numOrNull(m.FTAG !== undefined ? m.FTAG : m.AG);
    if (!homeName || !awayName || hg === null || ag === null) continue;

    const home = getOrCreateTeam(teams, homeName, leagueMeta.code);
    const away = getOrCreateTeam(teams, awayName, leagueMeta.code);

    const hc = numOrNull(m.HC);
    const ac = numOrNull(m.AC);
    const dateNum = m.dateNum || 0;
    if (dateNum > latestDateNum) latestDateNum = dateNum;

    const curLeagueStats = {
      avgHomeGoals: totalMatches >= 20 ? sumHomeGoals / totalMatches : 1.48,
      avgAwayGoals: totalMatches >= 20 ? sumAwayGoals / totalMatches : 1.18,
      avgHomeCorners: cornerMatches >= 20 ? sumHomeCorners / cornerMatches : 5.3,
      avgAwayCorners: cornerMatches >= 20 ? sumAwayCorners / cornerMatches : 4.4,
    };

    // Out-of-sample backtest once teams have at least 6 matches
    if (home.matches >= 6 && away.matches >= 6) {
      const pred = predictFootballMatch(home, away, curLeagueStats);
      const actualRes = hg > ag ? 'H' : hg === ag ? 'D' : 'A';
      const predRes =
        pred.winner.home >= pred.winner.draw && pred.winner.home >= pred.winner.away
          ? 'H'
          : pred.winner.draw >= pred.winner.away
            ? 'D'
            : 'A';

      backtest.total += 1;
      if (predRes === actualRes) backtest.correct1X2 += 1;

      // Double chance or high prob market check (>= 68%)
      if (pred.winner.doubleChance1X >= 0.68) {
        backtest.highProbTotal += 1;
        if (actualRes === 'H' || actualRes === 'D') backtest.highProbCorrect += 1;
      } else if (pred.winner.doubleChanceX2 >= 0.68) {
        backtest.highProbTotal += 1;
        if (actualRes === 'A' || actualRes === 'D') backtest.highProbCorrect += 1;
      }

      const actualOver25 = hg + ag > 2.5;
      if (pred.goals.over25 >= 0.60 || pred.goals.under25 >= 0.60) {
        backtest.over25Total += 1;
        if ((pred.goals.over25 >= 0.5) === actualOver25) backtest.over25Correct += 1;
      }

      const actualBtts = hg >= 1 && ag >= 1;
      if (pred.btts.yes >= 0.60 || pred.btts.no >= 0.60) {
        backtest.bttsTotal += 1;
        if ((pred.btts.yes >= 0.5) === actualBtts) backtest.bttsCorrect += 1;
      }
    }

    // Update running league & team totals
    totalMatches += 1;
    sumHomeGoals += hg;
    sumAwayGoals += ag;
    if (hc !== null && ac !== null) {
      sumHomeCorners += hc;
      sumAwayCorners += ac;
      cornerMatches += 1;
    }

    home.matches += 1;
    home.homeMatches += 1;
    home.gfHome += hg;
    home.gaHome += ag;
    away.matches += 1;
    away.awayMatches += 1;
    away.gfAway += ag;
    away.gaAway += hg;

    if (hg > ag) {
      home.wins += 1;
      away.losses += 1;
    } else if (hg === ag) {
      home.draws += 1;
      away.draws += 1;
    } else {
      away.wins += 1;
      home.losses += 1;
    }

    if (hc !== null && ac !== null) {
      home.cornersForHome += hc;
      home.cornersAgainstHome += ac;
      home.cornersSamplesHome += 1;
      away.cornersForAway += ac;
      away.cornersAgainstAway += hc;
      away.cornersSamplesAway += 1;
    }

    home.recent.push({
      date: m.Date || '',
      dateNum,
      isHome: true,
      opponent: awayName,
      gf: hg,
      ga: ag,
      cf: hc,
      ca: ac,
      result: hg > ag ? 'W' : hg === ag ? 'D' : 'L',
    });
    if (home.recent.length > 16) home.recent.shift();

    away.recent.push({
      date: m.Date || '',
      dateNum,
      isHome: false,
      opponent: homeName,
      gf: ag,
      ga: hg,
      cf: ac,
      ca: hc,
      result: ag > hg ? 'W' : ag === hg ? 'D' : 'L',
    });
    if (away.recent.length > 16) away.recent.shift();
  }

  const leagueStats = {
    avgHomeGoals: totalMatches > 0 ? Number((sumHomeGoals / totalMatches).toFixed(2)) : 1.48,
    avgAwayGoals: totalMatches > 0 ? Number((sumAwayGoals / totalMatches).toFixed(2)) : 1.18,
    avgHomeCorners: cornerMatches > 0 ? Number((sumHomeCorners / cornerMatches).toFixed(2)) : 5.3,
    avgAwayCorners: cornerMatches > 0 ? Number((sumAwayCorners / cornerMatches).toFixed(2)) : 4.4,
    hasCornerData: cornerMatches > 0,
  };

  const backtestSummary = {
    totalEvaluated: backtest.total,
    accuracy1X2Pct: backtest.total > 0 ? Number(((backtest.correct1X2 / backtest.total) * 100).toFixed(1)) : 0,
    highProbPct: backtest.highProbTotal > 0 ? Number(((backtest.highProbCorrect / backtest.highProbTotal) * 100).toFixed(1)) : 0,
    highProbSample: backtest.highProbTotal,
    over25Pct: backtest.over25Total > 0 ? Number(((backtest.over25Correct / backtest.over25Total) * 100).toFixed(1)) : 0,
    bttsPct: backtest.bttsTotal > 0 ? Number(((backtest.bttsCorrect / backtest.bttsTotal) * 100).toFixed(1)) : 0,
  };

  return {
    meta: leagueMeta,
    teams,
    totalMatches,
    latestDateNum,
    leagueStats,
    backtest: backtestSummary,
  };
}

export function serializeTeamSummary(team) {
  const totalGf = team.gfHome + team.gfAway;
  const totalGa = team.gaHome + team.gaAway;
  const cornerSamples = team.cornersSamplesHome + team.cornersSamplesAway;
  const cornersFor = team.cornersForHome + team.cornersForAway;
  const cornersAgainst = team.cornersAgainstHome + team.cornersAgainstAway;

  return {
    name: team.name,
    leagueCode: team.leagueCode,
    matches: team.matches,
    wins: team.wins,
    draws: team.draws,
    losses: team.losses,
    avgGoalsFor: team.matches > 0 ? Number((totalGf / team.matches).toFixed(2)) : 0,
    avgGoalsAgainst: team.matches > 0 ? Number((totalGa / team.matches).toFixed(2)) : 0,
    avgCornersFor: cornerSamples > 0 ? Number((cornersFor / cornerSamples).toFixed(1)) : null,
    avgCornersAgainst: cornerSamples > 0 ? Number((cornersAgainst / cornerSamples).toFixed(1)) : null,
    recentForm: [...team.recent].reverse().slice(0, 8),
  };
}
