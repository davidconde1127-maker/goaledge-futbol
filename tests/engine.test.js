import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseMatchDateNum } from '../src/csv.js';
import {
  buildLeagueEngine,
  evaluateFootballMarkets,
  predictFootballMatch,
} from '../src/engine.js';

test('parseCsv and parseMatchDateNum parse football-data formats cleanly', () => {
  const csv = [
    'Date,HomeTeam,AwayTeam,FTHG,FTAG,HC,AC,ExtraCol',
    '15/02/2026,Real Madrid,Barcelona,3,1,7,4,ignored',
    '02/03/26,Atletico,Sevilla,2,0,6,3,ignored',
  ].join('\n');

  const rows = parseCsv(csv, new Set(['Date', 'HomeTeam', 'AwayTeam', 'FTHG', 'FTAG', 'HC', 'AC']));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].ExtraCol, undefined);
  assert.equal(parseMatchDateNum(rows[0].Date), 20260215);
  assert.equal(parseMatchDateNum(rows[1].Date), 20260302);
});

test('buildLeagueEngine and predictFootballMatch produce valid 1X2, goals, BTTS, and corners probabilities', () => {
  const sampleMatches = [];
  for (let i = 0; i < 12; i += 1) {
    sampleMatches.push({
      Date: `0${(i % 9) + 1}/01/2026`,
      dateNum: 20260101 + i,
      HomeTeam: 'Arsenal',
      AwayTeam: 'Everton',
      FTHG: '3',
      FTAG: '1',
      HC: '8',
      AC: '3',
    });
    sampleMatches.push({
      Date: `0${(i % 9) + 1}/02/2026`,
      dateNum: 20260201 + i,
      HomeTeam: 'Everton',
      AwayTeam: 'Arsenal',
      FTHG: '1',
      FTAG: '2',
      HC: '4',
      AC: '7',
    });
  }

  const engine = buildLeagueEngine({ code: 'E0', name: 'Premier League' }, sampleMatches);
  const arsenal = engine.teams.get('Arsenal');
  const everton = engine.teams.get('Everton');
  assert.ok(arsenal && everton);

  const pred = predictFootballMatch(arsenal, everton, engine.leagueStats);
  const sum1x2 = pred.winner.home + pred.winner.draw + pred.winner.away;
  assert.ok(Math.abs(sum1x2 - 1) < 1e-6);
  assert.ok(pred.winner.home > pred.winner.away);
  assert.ok(pred.goals.over25 > 0.5 && pred.goals.over25 < 0.99);
  assert.ok(pred.btts.yes > 0.4 && pred.btts.yes < 0.99);
  assert.ok(pred.corners.expectedTotal > 8 && pred.corners.over['9.5'] > 0.4);
});

test('evaluateFootballMarkets identifies high probability + value and caps stake at 5%', () => {
  const fakePred = {
    winner: { home: 0.72, draw: 0.18, away: 0.10, doubleChance1X: 0.90 },
    goals: { over25: 0.68, under25: 0.32 },
    btts: { yes: 0.61, no: 0.39 },
    corners: { over: { 9.5: 0.64 } },
  };
  const res = evaluateFootballMarkets(fakePred, 'Arsenal', 'Everton', {
    oddsHome: 1.55,
    oddsOver25: 1.85,
    bankroll: 1000,
    kellyFraction: 0.5,
  });
  assert.equal(res.recommendation.badge, 'ALTA_PROB_VALOR');
  assert.ok(res.recommendation.stakePct > 0 && res.recommendation.stakePct <= 5);
});
