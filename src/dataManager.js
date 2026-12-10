/**
 * Manages real football league CSVs (football-data.co.uk) with low-memory
 * sequential downloads, ESPN live/upcoming fixtures, and user bet tracking.
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseCsv, parseMatchDateNum } from './csv.js';
import { buildLeagueEngine } from './engine.js';

export const LEAGUES = [
  { code: 'E0', name: 'Premier League (Inglaterra)', espn: 'eng.1', seasons: ['2425', '2526', '2627'] },
  { code: 'SP1', name: 'La Liga (España)', espn: 'esp.1', seasons: ['2425', '2526', '2627'] },
  { code: 'I1', name: 'Serie A (Italia)', espn: 'ita.1', seasons: ['2425', '2526', '2627'] },
  { code: 'D1', name: 'Bundesliga (Alemania)', espn: 'ger.1', seasons: ['2425', '2526', '2627'] },
  { code: 'F1', name: 'Ligue 1 (Francia)', espn: 'fra.1', seasons: ['2425', '2526', '2627'] },
  { code: 'N1', name: 'Eredivisie (Países Bajos)', espn: 'ned.1', seasons: ['2425', '2526', '2627'] },
  { code: 'P1', name: 'Liga Portugal', espn: 'por.1', seasons: ['2425', '2526', '2627'] },
  { code: 'B1', name: 'Pro League (Bélgica)', espn: 'bel.1', seasons: ['2425', '2526', '2627'] },
  { code: 'T1', name: 'Süper Lig (Turquía)', espn: 'tur.1', seasons: ['2425', '2526', '2627'] },
  { code: 'E1', name: 'Championship (Inglaterra 2ª)', espn: 'eng.2', seasons: ['2425', '2526', '2627'] },
  { code: 'SP2', name: 'La Liga 2 (España 2ª)', espn: 'esp.2', seasons: ['2425', '2526', '2627'] },
  { code: 'I2', name: 'Serie B (Italia 2ª)', espn: 'ita.2', seasons: ['2425', '2526', '2627'] },
  { code: 'D2', name: '2. Bundesliga (Alemania 2ª)', espn: 'ger.2', seasons: ['2425', '2526', '2627'] },
  { code: 'F2', name: 'Ligue 2 (Francia 2ª)', espn: 'fra.2', seasons: ['2425', '2526', '2627'] },
  { code: 'SC0', name: 'Premiership (Escocia)', espn: 'sco.1', seasons: ['2425', '2526', '2627'] },
  { code: 'G1', name: 'Super League (Grecia)', espn: 'gre.1', seasons: ['2425', '2526', '2627'] },
  { code: 'BRA', name: 'Brasileirão Serie A (Brasil)', espn: 'bra.1', newUrl: 'https://www.football-data.co.uk/new/BRA.csv' },
  { code: 'ARG', name: 'Liga Profesional (Argentina)', espn: 'arg.1', newUrl: 'https://www.football-data.co.uk/new/ARG.csv' },
  { code: 'MEX', name: 'Liga MX (México)', espn: 'mex.1', newUrl: 'https://www.football-data.co.uk/new/MEX.csv' },
  { code: 'USA', name: 'MLS (Estados Unidos)', espn: 'usa.1', newUrl: 'https://www.football-data.co.uk/new/USA.csv' },
];

const NEEDED_COLUMNS = new Set([
  'Date', 'Season',
  'HomeTeam', 'AwayTeam', 'FTHG', 'FTAG', 'HC', 'AC',
  'Home', 'Away', 'HG', 'AG',
]);

const DEFAULT_USER_STATE = {
  bankroll: 1000,
  kellyFraction: 0.25,
  bets: [],
};

export function createDataManager(rootDir) {
  const dataDir = path.join(rootDir, 'data');
  const stateFile = path.join(dataDir, 'user_state.json');
  const engines = new Map();
  let lastLoadedAt = null;

  function loadLeagueFromDisk(meta) {
    const allRows = [];
    if (meta.newUrl) {
      const filePath = path.join(dataDir, `${meta.code}.csv`);
      if (fs.existsSync(filePath)) {
        const parsed = parseCsv(fs.readFileSync(filePath, 'utf8'), NEEDED_COLUMNS);
        for (const r of parsed) {
          const dateNum = parseMatchDateNum(r.Date);
          // Keep last 3 years (2024+) so model reflects current squads
          if (dateNum >= 20240101) {
            allRows.push({ ...r, dateNum });
          }
        }
      }
    } else {
      for (const s of meta.seasons) {
        const filePath = path.join(dataDir, `${meta.code}_${s}.csv`);
        if (!fs.existsSync(filePath)) continue;
        const parsed = parseCsv(fs.readFileSync(filePath, 'utf8'), NEEDED_COLUMNS);
        for (const r of parsed) {
          allRows.push({ ...r, dateNum: parseMatchDateNum(r.Date) });
        }
      }
    }

    allRows.sort((a, b) => a.dateNum - b.dateNum);
    engines.set(meta.code, buildLeagueEngine(meta, allRows));
  }

  function loadAll() {
    fs.mkdirSync(dataDir, { recursive: true });
    for (const meta of LEAGUES) {
      loadLeagueFromDisk(meta);
    }
    lastLoadedAt = new Date().toISOString();
    return engines;
  }

  async function refreshRemoteDatasets() {
    fs.mkdirSync(dataDir, { recursive: true });
    const updated = [];

    for (const meta of LEAGUES) {
      if (meta.newUrl) {
        try {
          const res = await fetch(meta.newUrl, { signal: AbortSignal.timeout(15000) });
          if (res.ok) {
            const text = await res.text();
            if (text.length > 200) {
              fs.writeFileSync(path.join(dataDir, `${meta.code}.csv`), text, 'utf8');
              updated.push(`${meta.code}.csv`);
            }
          }
        } catch {
          // Non-fatal if a single remote league fails temporarily
        }
      } else {
        for (const s of meta.seasons) {
          const url = `https://www.football-data.co.uk/mmz4281/${s}/${meta.code}.csv`;
          try {
            const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
            if (res.ok) {
              const text = await res.text();
              if (text.length > 200 && text.includes('HomeTeam')) {
                fs.writeFileSync(path.join(dataDir, `${meta.code}_${s}.csv`), text, 'utf8');
                updated.push(`${meta.code}_${s}.csv`);
              }
            }
          } catch {
            // Season might not exist yet or network timeout; skip cleanly
          }
        }
      }
    }

    loadAll();
    return { updatedCount: updated.length, lastLoadedAt };
  }

  async function ensureDatasets() {
    fs.mkdirSync(dataDir, { recursive: true });
    const hasAnyCsv = fs.readdirSync(dataDir).some((f) => f.endsWith('.csv'));
    if (!hasAnyCsv) {
      console.log('Descargando ligas mundiales de fútbol (primera vez)...');
      await refreshRemoteDatasets();
    } else {
      loadAll();
    }
    return engines;
  }

  function findTeamFuzzy(leagueCode, rawName) {
    const engine = engines.get(leagueCode);
    if (!engine || !rawName) return null;
    const norm = rawName.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    for (const t of engine.teams.values()) {
      const tNorm = t.name.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
      if (tNorm === norm || tNorm.includes(norm) || norm.includes(tNorm)) {
        return t;
      }
    }
    // Token overlap fallback (e.g. "Manchester United" vs "Man United")
    const tokens = norm.split(' ').filter((w) => w.length >= 3);
    for (const t of engine.teams.values()) {
      const tLower = t.name.toLowerCase();
      if (tokens.some((tok) => tLower.includes(tok))) return t;
    }
    return null;
  }

  async function fetchEspnMatches() {
    const out = [];
    const espnLeagues = LEAGUES.filter((l) => l.espn);

    for (const meta of espnLeagues) {
      try {
        const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${meta.espn}/scoreboard`;
        const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
        if (!res.ok) continue;
        const json = await res.json();
        const events = json.events || [];
        for (const ev of events) {
          const comp = ev.competitions?.[0];
          const competitors = comp?.competitors || [];
          const homeComp = competitors.find((c) => c.homeAway === 'home') || competitors[0];
          const awayComp = competitors.find((c) => c.homeAway === 'away') || competitors[1];
          if (!homeComp || !awayComp) continue;

          const rawHome = homeComp.team?.shortDisplayName || homeComp.team?.displayName || '';
          const rawAway = awayComp.team?.shortDisplayName || awayComp.team?.displayName || '';
          const matchedHome = findTeamFuzzy(meta.code, rawHome) || findTeamFuzzy(meta.code, homeComp.team?.displayName);
          const matchedAway = findTeamFuzzy(meta.code, rawAway) || findTeamFuzzy(meta.code, awayComp.team?.displayName);

          out.push({
            leagueCode: meta.code,
            leagueName: meta.name,
            date: ev.date,
            status: ev.status?.type?.shortDetail || 'Programado',
            rawHome,
            rawAway,
            matchedHome: matchedHome ? matchedHome.name : null,
            matchedAway: matchedAway ? matchedAway.name : null,
          });
        }
      } catch {
        // Ignore single league timeout
      }
    }
    return out;
  }

  function readUserState() {
    if (!fs.existsSync(stateFile)) return structuredClone(DEFAULT_USER_STATE);
    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      return {
        bankroll: Number(parsed.bankroll) > 0 ? Number(parsed.bankroll) : 1000,
        kellyFraction: Number(parsed.kellyFraction) > 0 ? Number(parsed.kellyFraction) : 0.25,
        bets: Array.isArray(parsed.bets) ? parsed.bets : [],
      };
    } catch {
      return structuredClone(DEFAULT_USER_STATE);
    }
  }

  function writeUserState(next) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  return {
    getEngines: () => engines,
    getLastLoadedAt: () => lastLoadedAt,
    loadAll,
    ensureDatasets,
    refreshRemoteDatasets,
    fetchEspnMatches,
    readUserState,
    writeUserState,
  };
}
