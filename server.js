import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDataManager, LEAGUES } from './src/dataManager.js';
import {
  evaluateFootballMarkets,
  predictFootballMatch,
  serializeTeamSummary,
} from './src/engine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3040;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const dataManager = createDataManager(__dirname);

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (!isDirectRun) {
  dataManager.loadAll();
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) reject(new Error('Payload demasiado grande'));
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function computeBetStats(state) {
  const bets = state.bets || [];
  let wins = 0;
  let losses = 0;
  let pending = 0;
  let totalStaked = 0;
  let netProfit = 0;

  for (const b of bets) {
    const stake = Number(b.stake) || 0;
    const odds = Number(b.odds) || 0;
    if (b.status === 'won') {
      wins += 1;
      totalStaked += stake;
      netProfit += stake * (odds - 1);
    } else if (b.status === 'lost') {
      losses += 1;
      totalStaked += stake;
      netProfit -= stake;
    } else if (b.status !== 'void') {
      pending += 1;
    }
  }
  const settled = wins + losses;
  return {
    totalBets: bets.length,
    wins,
    losses,
    pending,
    netProfit: Number(netProfit.toFixed(2)),
    hitRatePct: settled > 0 ? Number(((wins / settled) * 100).toFixed(1)) : 0,
    roiPct: totalStaked > 0 ? Number(((netProfit / totalStaked) * 100).toFixed(1)) : 0,
    effectiveBankroll: Number((state.bankroll + netProfit).toFixed(2)),
  };
}

function serveStatic(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404);
    res.end('No encontrado');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(resolved).pipe(res);
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      if (pathname === '/api/overview' && req.method === 'GET') {
        const engines = dataManager.getEngines();
        const leagueCode = url.searchParams.get('league') || 'E0';
        const isWorld = leagueCode === 'WORLD';
        const engine = isWorld ? null : (engines.get(leagueCode) || engines.get('E0'));
        const state = dataManager.readUserState();

        let totalMatchesAll = 0;
        let totalTeamsAll = 0;
        const allWorldTeams = [];
        const leaguesList = LEAGUES.map((meta) => {
          const eng = engines.get(meta.code);
          const count = eng ? eng.totalMatches : 0;
          const teamsCount = eng ? eng.teams.size : 0;
          totalMatchesAll += count;
          totalTeamsAll += teamsCount;
          if (isWorld && eng) {
            for (const t of eng.teams.values()) {
              if (t.matches >= 4) allWorldTeams.push(serializeTeamSummary(t));
            }
          }
          return {
            code: meta.code,
            name: meta.name,
            matches: count,
            teamsCount,
            hasCornerData: eng?.leagueStats?.hasCornerData || false,
            backtest: eng?.backtest || null,
          };
        });

        const teams = isWorld
          ? allWorldTeams.sort((a, b) => a.name.localeCompare(b.name))
          : (engine
              ? [...engine.teams.values()]
                  .sort((a, b) => (b.wins * 3 + b.draws) / Math.max(1, b.matches) - (a.wins * 3 + a.draws) / Math.max(1, a.matches))
                  .map(serializeTeamSummary)
              : []);

        return sendJson(res, 200, {
          leagueCode: isWorld ? 'WORLD' : (engine ? engine.meta.code : leagueCode),
          lastLoadedAt: dataManager.getLastLoadedAt(),
          totals: {
            matches: totalMatchesAll,
            teams: totalTeamsAll,
            leaguesLoaded: leaguesList.filter((l) => l.matches > 0).length,
          },
          leagues: leaguesList,
          leagueStats: engine ? engine.leagueStats : { avgHomeGoals: 1.48, avgAwayGoals: 1.18, avgHomeCorners: 5.3, avgAwayCorners: 4.4, hasCornerData: true },
          backtest: engine ? engine.backtest : null,
          teams,
          settings: {
            bankroll: state.bankroll,
            kellyFraction: state.kellyFraction,
          },
          betStats: computeBetStats(state),
        });
      }

      if (pathname === '/api/teams/search' && req.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const limit = Math.min(40, Math.max(1, Number(url.searchParams.get('limit')) || 20));
        const engines = dataManager.getEngines();
        const matches = [];

        for (const eng of engines.values()) {
          for (const t of eng.teams.values()) {
            if (t.matches < 2) continue;
            if (q && !t.name.toLowerCase().includes(q) && !eng.meta.name.toLowerCase().includes(q)) {
              continue;
            }
            matches.push({
              name: t.name,
              leagueCode: eng.meta.code,
              leagueName: eng.meta.name,
              matches: t.matches,
              starts: q ? (t.name.toLowerCase().startsWith(q) ? 1 : 0) : 0,
            });
          }
        }

        matches.sort((a, b) => {
          if (b.starts !== a.starts) return b.starts - a.starts;
          return b.matches - a.matches;
        });

        return sendJson(res, 200, { teams: matches.slice(0, limit) });
      }

      if (pathname === '/api/predict' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const engines = dataManager.getEngines();
        const leagueCode = body.leagueCode || 'E0';

        let home = null;
        let away = null;
        let leagueStats = { avgHomeGoals: 1.48, avgAwayGoals: 1.18, avgHomeCorners: 5.3, avgAwayCorners: 4.4 };
        let leagueName = 'Cruce Mundial';

        if (leagueCode === 'WORLD' || body.homeLeagueCode || body.awayLeagueCode) {
          const hEng = body.homeLeagueCode ? engines.get(body.homeLeagueCode) : null;
          const aEng = body.awayLeagueCode ? engines.get(body.awayLeagueCode) : null;
          home = hEng ? hEng.teams.get(body.homeTeam) : null;
          away = aEng ? aEng.teams.get(body.awayTeam) : null;
          if (!home) {
            for (const eng of engines.values()) {
              if (eng.teams.has(body.homeTeam)) { home = eng.teams.get(body.homeTeam); break; }
            }
          }
          if (!away) {
            for (const eng of engines.values()) {
              if (eng.teams.has(body.awayTeam)) { away = eng.teams.get(body.awayTeam); break; }
            }
          }
        } else {
          const engine = engines.get(leagueCode);
          if (!engine) return sendJson(res, 400, { error: 'Liga no encontrada o sin datos cargados.' });
          home = engine.teams.get(body.homeTeam);
          away = engine.teams.get(body.awayTeam);
          leagueStats = engine.leagueStats;
          leagueName = engine.meta.name;
        }

        if (!home || !away) return sendJson(res, 400, { error: 'Selecciona equipo local y visitante.' });
        if (home.name === away.name) return sendJson(res, 400, { error: 'Elige dos equipos diferentes.' });

        const state = dataManager.readUserState();
        const prediction = predictFootballMatch(home, away, leagueStats);
        const betting = evaluateFootballMarkets(prediction, home.name, away.name, {
          ...body,
          bankroll: body.bankroll || state.bankroll,
          kellyFraction: body.kellyFraction || state.kellyFraction,
        });

        return sendJson(res, 200, {
          leagueCode,
          leagueName,
          homeTeam: serializeTeamSummary(home),
          awayTeam: serializeTeamSummary(away),
          prediction,
          betting,
        });
      }

      if (pathname === '/api/radar' && req.method === 'GET') {
        const leagueCode = url.searchParams.get('league') || 'E0';
        const engine = dataManager.getEngines().get(leagueCode);
        if (!engine) return sendJson(res, 200, { matchups: [] });

        const teams = [...engine.teams.values()].filter((t) => t.matches >= 8);
        teams.sort((a, b) => (b.wins * 3 + b.draws) / b.matches - (a.wins * 3 + a.draws) / a.matches);

        const matchups = [];
        const pairs = [
          [0, 11], [1, 14], [2, 9], [3, 15], [4, 7], [5, 12], [6, 13], [8, 10],
        ];
        const state = dataManager.readUserState();
        for (const [iA, iB] of pairs) {
          const h = teams[iA];
          const a = teams[iB];
          if (!h || !a) continue;
          const prediction = predictFootballMatch(h, a, engine.leagueStats);
          const betting = evaluateFootballMarkets(prediction, h.name, a.name, {
            bankroll: state.bankroll,
            kellyFraction: state.kellyFraction,
          });
          matchups.push({
            leagueCode,
            homeTeam: h.name,
            awayTeam: a.name,
            prediction,
            betting,
          });
        }
        return sendJson(res, 200, { matchups });
      }

      if (pathname === '/api/espn' && req.method === 'GET') {
        const events = await dataManager.fetchEspnMatches();
        return sendJson(res, 200, { events });
      }

      if (pathname === '/api/bets' && req.method === 'GET') {
        const state = dataManager.readUserState();
        return sendJson(res, 200, {
          bets: state.bets,
          settings: { bankroll: state.bankroll, kellyFraction: state.kellyFraction },
          stats: computeBetStats(state),
        });
      }

      if (pathname === '/api/bets' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const odds = Number(body.odds);
        const stake = Number(body.stake);
        if (!body.matchLabel || !body.pick || !(odds > 1) || !(stake > 0)) {
          return sendJson(res, 400, { error: 'Datos de apuesta incompletos.' });
        }
        const state = dataManager.readUserState();
        const bet = {
          id: `fbet_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          leagueName: body.leagueName || 'Fútbol',
          matchLabel: String(body.matchLabel),
          market: String(body.market || 'Mercado'),
          pick: String(body.pick),
          probPct: Number(body.probPct) || null,
          odds: Number(odds.toFixed(2)),
          stake: Number(stake.toFixed(2)),
          status: 'pending',
          createdAt: new Date().toISOString(),
        };
        state.bets.unshift(bet);
        dataManager.writeUserState(state);
        return sendJson(res, 201, { bet, stats: computeBetStats(state) });
      }

      if (pathname === '/api/bets' && req.method === 'PATCH') {
        const body = await readJsonBody(req);
        const allowed = new Set(['pending', 'won', 'lost', 'void']);
        if (!body.id || !allowed.has(body.status)) return sendJson(res, 400, { error: 'Estado inválido.' });
        const state = dataManager.readUserState();
        const bet = state.bets.find((b) => b.id === body.id);
        if (!bet) return sendJson(res, 404, { error: 'Apuesta no encontrada.' });
        bet.status = body.status;
        dataManager.writeUserState(state);
        return sendJson(res, 200, { bet, stats: computeBetStats(state) });
      }

      if (pathname === '/api/bets' && req.method === 'DELETE') {
        const id = url.searchParams.get('id');
        const state = dataManager.readUserState();
        state.bets = state.bets.filter((b) => b.id !== id);
        dataManager.writeUserState(state);
        return sendJson(res, 200, { ok: true, stats: computeBetStats(state) });
      }

      if (pathname === '/api/settings' && req.method === 'PUT') {
        const body = await readJsonBody(req);
        const state = dataManager.readUserState();
        if (Number(body.bankroll) > 0) state.bankroll = Number(body.bankroll);
        if (Number(body.kellyFraction) >= 0.05 && Number(body.kellyFraction) <= 1) {
          state.kellyFraction = Number(body.kellyFraction);
        }
        dataManager.writeUserState(state);
        return sendJson(res, 200, { settings: state, stats: computeBetStats(state) });
      }

      if (pathname === '/api/refresh' && req.method === 'POST') {
        const info = await dataManager.refreshRemoteDatasets();
        return sendJson(res, 200, info);
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'Endpoint no encontrado' });
      }

      return serveStatic(pathname, res);
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Error interno' });
    }
  });
}

if (isDirectRun) {
  dataManager.ensureDatasets().then(() => {
    const server = createAppServer();
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Servidor GoalEdge Fútbol activo en http://127.0.0.1:${PORT}`);
    });
  }).catch((err) => {
    console.error('Error iniciando GoalEdge Fútbol:', err);
    process.exit(1);
  });
}
