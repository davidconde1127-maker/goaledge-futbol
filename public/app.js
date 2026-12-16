const state = {
  leagueCode: 'E0',
  homePick: null, // { name, leagueCode, leagueName }
  awayPick: null,
  overview: null,
  lastAnalysis: null,
};

function setTeamPick(side, teamObj) {
  if (side === 'home') {
    state.homePick = teamObj;
    document.getElementById('searchHome').value = teamObj.name;
    document.getElementById('pillHome').innerHTML =
      `<strong>${teamObj.name}</strong> · <small>${teamObj.leagueName || teamObj.leagueCode}</small>`;
  } else {
    state.awayPick = teamObj;
    document.getElementById('searchAway').value = teamObj.name;
    document.getElementById('pillAway').innerHTML =
      `<strong>${teamObj.name}</strong> · <small>${teamObj.leagueName || teamObj.leagueCode}</small>`;
  }
}

function setupTeamAutocomplete(inputId, listId, side) {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  let timer = null;

  async function doSearch(q) {
    try {
      const res = await api(`/api/teams/search?q=${encodeURIComponent(q)}&limit=20`);
      const teams = res.teams || [];
      if (!teams.length) {
        list.innerHTML = '<div class="autocomplete-item"><span>Sin coincidencias</span></div>';
      } else {
        list.innerHTML = teams
          .map(
            (t, idx) => `<div class="autocomplete-item" data-idx="${idx}">
              <span><strong>${t.name}</strong></span>
              <span class="muted">${t.leagueName} (${t.matches} PJ)</span>
            </div>`
          )
          .join('');
        list.querySelectorAll('.autocomplete-item[data-idx]').forEach((el) => {
          el.addEventListener('mousedown', () => {
            const picked = teams[Number(el.dataset.idx)];
            if (picked) {
              setTeamPick(side, picked);
              list.classList.add('hidden');
              runAnalysis();
            }
          });
        });
      }
      list.classList.remove('hidden');
    } catch (err) {
      showToast(err.message);
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => doSearch(input.value), 160);
  });
  input.addEventListener('focus', () => doSearch(input.value));
  input.addEventListener('blur', () => setTimeout(() => list.classList.add('hidden'), 180));
}

function fmtPct(p) {
  return `${(Number(p || 0) * 100).toFixed(1)}%`;
}

function fmtMoney(v) {
  return `$${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function probClass(p) {
  return p >= 0.65 ? 'high' : '';
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `Error HTTP ${res.status}`);
  return json;
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
}

function renderRecentMatches(list) {
  if (!list || !list.length) return '<div class="muted">Sin partidos recientes.</div>';
  return list
    .slice(0, 5)
    .map((m) => {
      const resLabel = m.result === 'W' ? 'G' : m.result === 'D' ? 'E' : 'P';
      const cls = m.result === 'W' ? 'text-pos' : m.result === 'L' ? 'text-neg' : 'muted';
      const cornersTxt = m.cf !== null ? ` · Córners ${m.cf}-${m.ca}` : '';
      return `<div class="stat-row">
        <span><strong class="${cls}">${resLabel}</strong> ${m.isHome ? 'vs' : '@'} ${m.opponent}</span>
        <span><strong>${m.gf}-${m.ga}</strong><small class="muted">${cornersTxt}</small></span>
      </div>`;
    })
    .join('');
}

function renderAnalysis(data) {
  state.lastAnalysis = data;
  const { homeTeam, awayTeam, prediction, betting } = data;
  const pH = (prediction.winner.home * 100).toFixed(1);
  const pD = (prediction.winner.draw * 100).toFixed(1);
  const pA = (prediction.winner.away * 100).toFixed(1);
  const rec = betting.recommendation;

  const out = document.getElementById('analysisOutput');
  out.innerHTML = `
    <div class="card">
      <div class="verdict-box">
        <div style="max-width:650px;">
          <span class="badge-tag">${rec.label}</span>
          <div style="font-size:1.05rem;font-weight:700;">${rec.pick} <small class="muted">(${rec.market})</small></div>
          <p class="muted" style="margin-top:4px;color:var(--text);">${rec.summary}</p>
        </div>
        <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;">
          <div><div class="muted">Confianza</div><strong style="font-size:1.15rem;">${prediction.confidence}/100</strong></div>
          <div><div class="muted">Monto Sugerido</div><strong style="font-size:1.15rem;">${rec.stakeAmount > 0 ? `${fmtMoney(rec.stakeAmount)} (${rec.stakePct}%)` : 'Cuota opcional'}</strong></div>
          <button type="button" class="btn btn-primary btn-sm" id="btnSaveBet">Registrar Apuesta</button>
        </div>
      </div>
    </div>

    <div class="markets-grid">
      <div class="card">
        <h3>Ganador (1X2) y Doble Oportunidad</h3>
        <div style="display:flex;justify-content:space-between;font-weight:700;">
          <span class="text-pos">${homeTeam.name} ${pH}%</span>
          <span class="muted">Empate ${pD}%</span>
          <span style="color:var(--info);">${awayTeam.name} ${pA}%</span>
        </div>
        <div class="bar-1x2">
          <div class="bar-h" style="width:${pH}%"></div>
          <div class="bar-d" style="width:${pD}%"></div>
          <div class="bar-a" style="width:${pA}%"></div>
        </div>
        <div class="stat-row"><span>Local o Empate (1X)</span><span class="prob-pill ${probClass(prediction.winner.doubleChance1X)}">${fmtPct(prediction.winner.doubleChance1X)}</span></div>
        <div class="stat-row"><span>Visita o Empate (X2)</span><span class="prob-pill ${probClass(prediction.winner.doubleChanceX2)}">${fmtPct(prediction.winner.doubleChanceX2)}</span></div>
        <div class="stat-row"><span>Cualquiera Gana (12)</span><span class="prob-pill ${probClass(prediction.winner.doubleChance12)}">${fmtPct(prediction.winner.doubleChance12)}</span></div>
        <div class="stat-row"><span>Local (Empate No Válido)</span><span class="prob-pill ${probClass(prediction.winner.dnbHome)}">${fmtPct(prediction.winner.dnbHome)}</span></div>
      </div>

      <div class="card">
        <h3>Goles y Ambos Marcan (BTTS)</h3>
        <div class="muted" style="margin-bottom:8px;">Goles esperados: <strong>${prediction.lambdaHome}</strong> vs <strong>${prediction.lambdaAway}</strong> (Total: <strong>${prediction.expectedTotalGoals}</strong>)</div>
        <div class="stat-row"><span>Más de 1.5 Goles</span><span class="prob-pill ${probClass(prediction.goals.over15)}">${fmtPct(prediction.goals.over15)}</span></div>
        <div class="stat-row"><span>Más de 2.5 Goles</span><span class="prob-pill ${probClass(prediction.goals.over25)}">${fmtPct(prediction.goals.over25)}</span></div>
        <div class="stat-row"><span>Menos de 2.5 Goles</span><span class="prob-pill ${probClass(prediction.goals.under25)}">${fmtPct(prediction.goals.under25)}</span></div>
        <div class="stat-row"><span>Más de 3.5 Goles</span><span class="prob-pill ${probClass(prediction.goals.over35)}">${fmtPct(prediction.goals.over35)}</span></div>
        <div class="stat-row"><span><strong>Ambos Marcan: SÍ</strong></span><span class="prob-pill ${probClass(prediction.btts.yes)}">${fmtPct(prediction.btts.yes)}</span></div>
        <div class="stat-row"><span>Ambos Marcan: NO</span><span class="prob-pill ${probClass(prediction.btts.no)}">${fmtPct(prediction.btts.no)}</span></div>
      </div>

      <div class="card">
        <h3>Tiros de Esquina (Córners)</h3>
        <div class="muted" style="margin-bottom:8px;">Esperados: <strong>${prediction.corners.expectedHome}</strong> vs <strong>${prediction.corners.expectedAway}</strong> (Total: <strong>${prediction.corners.expectedTotal}</strong>)${prediction.corners.hasRealCornerData ? '' : ' · Estimado por ataque'}</div>
        <div class="stat-row"><span>Más de 7.5 Córners</span><span class="prob-pill ${probClass(prediction.corners.over['7.5'])}">${fmtPct(prediction.corners.over['7.5'])}</span></div>
        <div class="stat-row"><span>Más de 8.5 Córners</span><span class="prob-pill ${probClass(prediction.corners.over['8.5'])}">${fmtPct(prediction.corners.over['8.5'])}</span></div>
        <div class="stat-row"><span>Más de 9.5 Córners</span><span class="prob-pill ${probClass(prediction.corners.over['9.5'])}">${fmtPct(prediction.corners.over['9.5'])}</span></div>
        <div class="stat-row"><span>Más de 10.5 Córners</span><span class="prob-pill ${probClass(prediction.corners.over['10.5'])}">${fmtPct(prediction.corners.over['10.5'])}</span></div>
        <div class="stat-row"><span>Más de 11.5 Córners</span><span class="prob-pill ${probClass(prediction.corners.over['11.5'])}">${fmtPct(prediction.corners.over['11.5'])}</span></div>
      </div>
    </div>

    <div class="markets-grid" style="margin-top:14px;">
      <div class="card">
        <h3>Últimos 5 de ${homeTeam.name} (Local)</h3>
        ${renderRecentMatches(homeTeam.recentForm)}
      </div>
      <div class="card">
        <h3>Últimos 5 de ${awayTeam.name} (Visita)</h3>
        ${renderRecentMatches(awayTeam.recentForm)}
      </div>
      <div class="card">
        <h3>Marcadores Exactos Más Probables</h3>
        ${prediction.topExactScores.map((s) => `<div class="stat-row"><span>Marcador <strong>${s.score}</strong></span><span class="prob-pill">${s.probPct}%</span></div>`).join('')}
      </div>
    </div>
  `;

  document.getElementById('btnSaveBet').addEventListener('click', recordCurrentBet);
}

async function runAnalysis() {
  if (!state.homePick || !state.awayPick) return;
  if (state.homePick.name === state.awayPick.name && state.homePick.leagueCode === state.awayPick.leagueCode) {
    showToast('Elige dos equipos diferentes.');
    return;
  }
  const sameLeague = state.homePick.leagueCode === state.awayPick.leagueCode;
  try {
    const res = await api('/api/predict', {
      method: 'POST',
      body: JSON.stringify({
        leagueCode: sameLeague ? state.homePick.leagueCode : 'WORLD',
        homeLeagueCode: state.homePick.leagueCode,
        awayLeagueCode: state.awayPick.leagueCode,
        homeTeam: state.homePick.name,
        awayTeam: state.awayPick.name,
        oddsHome: document.getElementById('oddsHome').value,
        oddsDraw: document.getElementById('oddsDraw').value,
        oddsAway: document.getElementById('oddsAway').value,
        odds1X: document.getElementById('odds1X').value,
        oddsOver25: document.getElementById('oddsOver25').value,
        oddsUnder25: document.getElementById('oddsUnder25').value,
        oddsBttsYes: document.getElementById('oddsBttsYes').value,
        oddsCornersOver95: document.getElementById('oddsCornersOver95').value,
      }),
    });
    renderAnalysis(res);
  } catch (err) {
    showToast(err.message);
  }
}

async function recordCurrentBet() {
  if (!state.lastAnalysis) return;
  const rec = state.lastAnalysis.betting.recommendation;
  const odds = rec.odds || rec.fairOdds;
  const stake = rec.stakeAmount > 0 ? rec.stakeAmount : Math.max(10, Math.round(state.overview.settings.bankroll * 0.01));
  await api('/api/bets', {
    method: 'POST',
    body: JSON.stringify({
      leagueName: state.lastAnalysis.leagueName,
      matchLabel: `${state.lastAnalysis.homeTeam.name} vs ${state.lastAnalysis.awayTeam.name}`,
      market: rec.market,
      pick: rec.pick,
      probPct: Number((rec.prob * 100).toFixed(1)),
      odds,
      stake,
    }),
  });
  showToast(`Apuesta guardada: ${rec.pick}`);
  await loadOverview();
  await loadBets();
}

async function loadRadar() {
  const box = document.getElementById('radarContainer');
  const res = await api(`/api/radar?league=${state.leagueCode}`);
  const list = res.matchups || [];
  if (!list.length) {
    box.innerHTML = '<div class="empty-state">No hay suficientes equipos con historial en esta liga aún.</div>';
    return;
  }
  box.innerHTML = list
    .map((m, i) => {
      const rec = m.betting.recommendation;
      return `<div class="radar-card">
        <span class="badge-tag">${rec.label}</span>
        <strong>${m.homeTeam} vs ${m.awayTeam}</strong>
        <div class="muted">${rec.pick}: <strong>${fmtPct(rec.prob)}</strong> · Córners esp: <strong>${m.prediction.corners.expectedTotal}</strong></div>
        <button type="button" class="btn btn-secondary btn-sm" data-radar-i="${i}">Abrir en Analizador</button>
      </div>`;
    })
    .join('');

  box.querySelectorAll('[data-radar-i]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = list[Number(btn.dataset.radarI)];
      setTeamPick('home', { name: m.homeTeam, leagueCode: m.leagueCode, leagueName: m.leagueCode });
      setTeamPick('away', { name: m.awayTeam, leagueCode: m.leagueCode, leagueName: m.leagueCode });
      switchTab('analyzer');
      runAnalysis();
    });
  });
}

async function loadEspn() {
  const box = document.getElementById('espnContainer');
  box.innerHTML = '<div class="empty-state">Consultando partidos mundiales en ESPN...</div>';
  try {
    const res = await api('/api/espn');
    const events = res.events || [];
    if (!events.length) {
      box.innerHTML = '<div class="empty-state">No hay partidos activos en el calendario de ESPN ahora mismo.</div>';
      return;
    }
    box.innerHTML = events
      .map((ev, i) => `<div class="radar-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <strong>${ev.rawHome} vs ${ev.rawAway}</strong>
            <div class="muted">${ev.leagueName} · ${ev.status}</div>
          </div>
          ${ev.matchedHome && ev.matchedAway ? `<button type="button" class="btn btn-primary btn-sm" data-espn-i="${i}">Analizar</button>` : '<span class="muted">Sin historial cruzado</span>'}
        </div>
      </div>`)
      .join('');

    box.querySelectorAll('[data-espn-i]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ev = events[Number(btn.dataset.espnI)];
        setTeamPick('home', { name: ev.matchedHome.name, leagueCode: ev.matchedHome.leagueCode, leagueName: ev.leagueName });
        setTeamPick('away', { name: ev.matchedAway.name, leagueCode: ev.matchedAway.leagueCode, leagueName: ev.leagueName });
        switchTab('analyzer');
        runAnalysis();
      });
    });
  } catch (err) {
    box.innerHTML = `<div class="empty-state">Error consultando ESPN: ${err.message}</div>`;
  }
}

function renderBacktestAndTeams(overview) {
  const bt = overview.backtest;
  document.getElementById('backtestCard').innerHTML = `
    <h2>Validación Real Histórica</h2>
    <p class="muted">Probado partido a partido sobre datos reales antes de conocer el resultado.</p>
    <div class="bucket-grid">
      <div class="bucket-item"><div class="muted">Partidos Evaluados</div><strong>${bt?.totalEvaluated || 0}</strong></div>
      <div class="bucket-item"><div class="muted">Precisión 1X2</div><strong class="text-pos">${bt?.accuracy1X2Pct || 0}%</strong></div>
      <div class="bucket-item"><div class="muted">Alta Probabilidad (≥68%)</div><strong class="text-pos">${bt?.highProbPct || 0}%</strong></div>
      <div class="bucket-item"><div class="muted">Más / Menos 2.5 Goles</div><strong class="text-pos">${bt?.over25Pct || 0}%</strong></div>
      <div class="bucket-item"><div class="muted">Ambos Marcan</div><strong class="text-pos">${bt?.bttsPct || 0}%</strong></div>
    </div>
  `;

  const tbody = document.querySelector('#teamsTable tbody');
  tbody.innerHTML = overview.teams
    .map((t) => `<tr>
      <td><strong>${t.name}</strong></td>
      <td>${t.matches}</td>
      <td>${t.wins}-${t.draws}-${t.losses}</td>
      <td>${t.avgGoalsFor}</td>
      <td>${t.avgGoalsAgainst}</td>
      <td>${t.avgCornersFor ?? '—'}</td>
      <td>${t.avgCornersAgainst ?? '—'}</td>
      <td><button type="button" class="btn btn-secondary btn-sm" data-pick-team="${t.name}">Analizar</button></td>
    </tr>`)
    .join('');

  tbody.querySelectorAll('[data-pick-team]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setTeamPick('home', { name: btn.dataset.pickTeam, leagueCode: state.leagueCode, leagueName: state.leagueCode });
      switchTab('analyzer');
      runAnalysis();
    });
  });
}

async function loadBets() {
  const res = await api('/api/bets');
  document.getElementById('inputBankroll').value = res.settings.bankroll;
  document.getElementById('inputKelly').value = String(res.settings.kellyFraction);
  const st = res.stats;
  document.getElementById('betSummaryText').textContent =
    `${st.totalBets} apuestas · ${st.wins}G / ${st.losses}P · Ganancia neta: ${fmtMoney(st.netProfit)}`;

  const tbody = document.querySelector('#betsTable tbody');
  if (!res.bets.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted">Aún no hay apuestas registradas.</td></tr>';
    return;
  }
  const labels = { pending: 'Pendiente', won: 'Ganada', lost: 'Perdida', void: 'Anulada' };
  tbody.innerHTML = res.bets
    .map((b) => `<tr>
      <td>${new Date(b.createdAt).toLocaleDateString('es-ES')}</td>
      <td>${b.matchLabel}</td>
      <td>${b.pick} <small class="muted">(${b.market})</small></td>
      <td>${b.probPct ? `${b.probPct}%` : '—'}</td>
      <td>${b.odds}</td>
      <td>${fmtMoney(b.stake)}</td>
      <td>${labels[b.status] || b.status}</td>
      <td>
        <button type="button" class="btn btn-secondary btn-sm" data-s="${b.id}:won">G</button>
        <button type="button" class="btn btn-secondary btn-sm" data-s="${b.id}:lost">P</button>
        <button type="button" class="btn btn-ghost btn-sm" data-d="${b.id}">✕</button>
      </td>
    </tr>`)
    .join('');

  tbody.querySelectorAll('[data-s]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [id, status] = btn.dataset.s.split(':');
      await api('/api/bets', { method: 'PATCH', body: JSON.stringify({ id, status }) });
      await loadOverview();
      await loadBets();
    });
  });
  tbody.querySelectorAll('[data-d]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/bets?id=${encodeURIComponent(btn.dataset.d)}`, { method: 'DELETE' });
      await loadOverview();
      await loadBets();
    });
  });
}

async function loadOverview() {
  const ov = await api(`/api/overview?league=${state.leagueCode}`);
  state.overview = ov;

  const leagueSelect = document.getElementById('leagueSelect');
  if (!leagueSelect.options.length) {
    leagueSelect.innerHTML =
      `<option value="WORLD">🌍 Todas las Ligas (Cruce Mundial)</option>` +
      ov.leagues
        .map((l) => `<option value="${l.code}">${l.name} (${l.matches})</option>`)
        .join('');
  }
  leagueSelect.value = ov.leagueCode;

  document.getElementById('kpiBankroll').textContent = fmtMoney(ov.betStats.effectiveBankroll);
  document.getElementById('kpiHighProb').textContent = `${ov.backtest?.highProbPct || 0}%`;
  document.getElementById('kpiOver25').textContent = `${ov.backtest?.over25Pct || 0}%`;
  document.getElementById('kpiRoi').textContent = `${ov.betStats.roiPct >= 0 ? '+' : ''}${ov.betStats.roiPct}%`;
  document.getElementById('kpiDataset').textContent = `${ov.totals.matches.toLocaleString('en-US')} partidos`;

  if (!state.homePick && !state.awayPick && ov.teams.length >= 2) {
    const lName = ov.leagues.find((l) => l.code === ov.leagueCode)?.name || ov.leagueCode;
    setTeamPick('home', { name: ov.teams[0].name, leagueCode: ov.teams[0].leagueCode || ov.leagueCode, leagueName: lName });
    setTeamPick('away', { name: ov.teams[1].name, leagueCode: ov.teams[1].leagueCode || ov.leagueCode, leagueName: lName });
    await runAnalysis();
  }

  renderBacktestAndTeams(ov);
}

function wireEvents() {
  document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  document.getElementById('leagueSelect').addEventListener('change', async (e) => {
    state.leagueCode = e.target.value;
    await loadOverview();
    await loadRadar();
  });

  document.getElementById('analyzeBtn').addEventListener('click', runAnalysis);
  document.getElementById('swapBtn').addEventListener('click', () => {
    if (!state.homePick || !state.awayPick) return;
    const tmp = state.homePick;
    setTeamPick('home', state.awayPick);
    setTeamPick('away', tmp);
    runAnalysis();
  });

  setupTeamAutocomplete('searchHome', 'listHome', 'home');
  setupTeamAutocomplete('searchAway', 'listAway', 'away');

  document.getElementById('loadEspnBtn').addEventListener('click', loadEspn);

  document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        bankroll: Number(document.getElementById('inputBankroll').value),
        kellyFraction: Number(document.getElementById('inputKelly').value),
      }),
    });
    showToast('Configuración guardada.');
    await loadOverview();
    await runAnalysis();
  });

  document.getElementById('refreshDataBtn').addEventListener('click', async () => {
    const btn = document.getElementById('refreshDataBtn');
    btn.disabled = true;
    btn.textContent = 'Actualizando...';
    try {
      const r = await api('/api/refresh', { method: 'POST' });
      showToast(`Datos actualizados (${r.updatedCount} archivos).`);
      await loadOverview();
      await loadRadar();
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '↻ Actualizar Datos';
    }
  });
}

async function init() {
  wireEvents();
  await Promise.all([loadOverview(), loadRadar(), loadBets()]);
}

init();
