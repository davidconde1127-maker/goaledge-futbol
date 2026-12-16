/**
 * Manages 32 worldwide football leagues (football-data.co.uk) with gzip compression,
 * low-memory batch downloads, worldwide ESPN live/upcoming fixtures, and bet tracking.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseCsv, parseMatchDateNum } from './csv.js';
import { buildLeagueEngine } from './engine.js';

export const LEAGUES = [
  // Principales ligas europeas (con datos reales de goles + córners)
  { code: 'E0', name: 'Premier League (Inglaterra)', espn: 'eng.1', seasons: ['2526', '2627'] },
  { code: 'SP1', name: 'La Liga (España)', espn: 'esp.1', seasons: ['2526', '2627'] },
  { code: 'I1', name: 'Serie A (Italia)', espn: 'ita.1', seasons: ['2526', '2627'] },
  { code: 'D1', name: 'Bundesliga (Alemania)', espn: 'ger.1', seasons: ['2526', '2627'] },
  { code: 'F1', name: 'Ligue 1 (Francia)', espn: 'fra.1', seasons: ['2526', '2627'] },
  { code: 'N1', name: 'Eredivisie (Países Bajos)', espn: 'ned.1', seasons: ['2526', '2627'] },
  { code: 'P1', name: 'Liga Portugal', espn: 'por.1', seasons: ['2526', '2627'] },
  { code: 'B1', name: 'Pro League (Bélgica)', espn: 'bel.1', seasons: ['2526', '2627'] },
  { code: 'T1', name: 'Süper Lig (Turquía)', espn: 'tur.1', seasons: ['2526', '2627'] },
  { code: 'E1', name: 'Championship (Inglaterra 2ª)', espn: 'eng.2', seasons: ['2526', '2627'] },
  { code: 'SP2', name: 'La Liga 2 (España 2ª)', espn: 'esp.2', seasons: ['2526', '2627'] },
  { code: 'I2', name: 'Serie B (Italia 2ª)', espn: 'ita.2', seasons: ['2526', '2627'] },
  { code: 'D2', name: '2. Bundesliga (Alemania 2ª)', espn: 'ger.2', seasons: ['2526', '2627'] },
  { code: 'F2', name: 'Ligue 2 (Francia 2ª)', espn: 'fra.2', seasons: ['2526', '2627'] },
  { code: 'SC0', name: 'Premiership (Escocia)', espn: 'sco.1', seasons: ['2526', '2627'] },
  { code: 'G1', name: 'Super League (Grecia)', espn: 'gre.1', seasons: ['2526', '2627'] },
  // América, Asia y resto de Europa
  { code: 'BRA', name: 'Brasileirão Serie A (Brasil)', espn: 'bra.1', newUrl: 'https://www.football-data.co.uk/new/BRA.csv' },
  { code: 'ARG', name: 'Liga Profesional (Argentina)', espn: 'arg.1', newUrl: 'https://www.football-data.co.uk/new/ARG.csv' },
  { code: 'MEX', name: 'Liga MX (México)', espn: 'mex.1', newUrl: 'https://www.football-data.co.uk/new/MEX.csv' },
  { code: 'USA', name: 'MLS (Estados Unidos)', espn: 'usa.1', newUrl: 'https://www.football-data.co.uk/new/USA.csv' },
  { code: 'JPN', name: 'J1 League (Japón)', espn: 'jpn.1', newUrl: 'https://www.football-data.co.uk/new/JPN.csv' },
  { code: 'CHN', name: 'Super League (China)', espn: 'chn.1', newUrl: 'https://www.football-data.co.uk/new/CHN.csv' },
  { code: 'AUT', name: 'Bundesliga (Austria)', espn: 'aut.1', newUrl: 'https://www.football-data.co.uk/new/AUT.csv' },
  { code: 'DNK', name: 'Superliga (Dinamarca)', espn: 'den.1', newUrl: 'https://www.football-data.co.uk/new/DNK.csv' },
  { code: 'NOR', name: 'Eliteserien (Noruega)', espn: 'nor.1', newUrl: 'https://www.football-data.co.uk/new/NOR.csv' },
  { code: 'SWE', name: 'Allsvenskan (Suecia)', espn: 'swe.1', newUrl: 'https://www.football-data.co.uk/new/SWE.csv' },
  { code: 'SWZ', name: 'Super League (Suiza)', espn: 'sui.1', newUrl: 'https://www.football-data.co.uk/new/SWZ.csv' },
  { code: 'POL', name: 'Ekstraklasa (Polonia)', espn: 'pol.1', newUrl: 'https://www.football-data.co.uk/new/POL.csv' },
  { code: 'ROU', name: 'Liga 1 (Rumania)', espn: 'rou.1', newUrl: 'https://www.football-data.co.uk/new/ROU.csv' },
  { code: 'RUS', name: 'Premier League (Rusia)', espn: 'rus.1', newUrl: 'https://www.football-data.co.uk/new/RUS.csv' },
  { code: 'FIN', name: 'Veikkausliiga (Finlandia)', espn: 'fin.1', newUrl: 'https://www.football-data.co.uk/new/FIN.csv' },
  { code: 'IRL', name: 'Premier Division (Irlanda)', espn: 'irl.1', newUrl: 'https://www.football-data.co.uk/new/IRL.csv' },
  // Ligas y Copas cargadas directamente desde ESPN
  { code: 'UCL', name: 'UEFA Champions League', espn: 'uefa.champions', espnHistory: true },
  { code: 'UEL', name: 'UEFA Europa League', espn: 'uefa.europa', espnHistory: true },
  { code: 'COL', name: 'Liga BetPlay (Colombia)', espn: 'col.1', espnHistory: true },
  { code: 'LIB', name: 'Copa Libertadores', espn: 'conmebol.libertadores', espnHistory: true },
  { code: 'SUD', name: 'Copa Sudamericana', espn: 'conmebol.sudamericana', espnHistory: true },
  { code: 'CHI', name: 'Primera División (Chile)', espn: 'chi.1', espnHistory: true },
  { code: 'ECU', name: 'LigaPro (Ecuador)', espn: 'ecu.1', espnHistory: true },
  { code: 'PER', name: 'Liga 1 (Perú)', espn: 'per.1', espnHistory: true },
  { code: 'KSA', name: 'Saudi Pro League (Arabia)', espn: 'ksa.1', espnHistory: true },
];

const EXTRA_ESPN_CUPS = [
  { slug: 'uefa.champions', name: 'UEFA Champions League' },
  { slug: 'uefa.europa', name: 'UEFA Europa League' },
  { slug: 'uefa.europa.conf', name: 'UEFA Conference League' },
  { slug: 'conmebol.libertadores', name: 'Copa Libertadores' },
  { slug: 'conmebol.sudamericana', name: 'Copa Sudamericana' },
  { slug: 'col.1', name: 'Liga BetPlay (Colombia)' },
  { slug: 'chi.1', name: 'Primera División (Chile)' },
  { slug: 'per.1', name: 'Liga 1 (Perú)' },
  { slug: 'ecu.1', name: 'LigaPro (Ecuador)' },
  { slug: 'ksa.1', name: 'Saudi Pro League (Arabia)' },
  { slug: 'aus.1', name: 'A-League (Australia)' },
];

const NEEDED_COLUMNS = new Set([
  'Date', 'HomeTeam', 'AwayTeam', 'FTHG', 'FTAG', 'HC', 'AC',
  'Home', 'Away', 'HG', 'AG',
]);

const DEFAULT_USER_STATE = {
  bankroll: 1000,
  kellyFraction: 0.25,
  bets: [],
};

function readMaybeGz(filePath) {
  if (fs.existsSync(`${filePath}.gz`)) {
    return zlib.gunzipSync(fs.readFileSync(`${filePath}.gz`)).toString('utf8');
  }
  if (fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, 'utf8');
  }
  return null;
}

function writeGz(filePath, text) {
  const compressed = zlib.gzipSync(Buffer.from(text, 'utf8'));
  fs.writeFileSync(`${filePath}.gz`, compressed);
}

export function createDataManager(rootDir) {
  const dataDir = path.join(rootDir, 'data');
  const stateFile = path.join(dataDir, 'user_state.json');
  const engines = new Map();
  let lastLoadedAt = null;

  function loadLeagueFromDisk(meta) {
    const allRows = [];
    if (meta.espnHistory || meta.newUrl) {
      const content = readMaybeGz(path.join(dataDir, `${meta.code}.csv`));
      if (content) {
        const parsed = parseCsv(content, NEEDED_COLUMNS);
        for (const r of parsed) {
          const dateNum = parseMatchDateNum(r.Date);
          if (dateNum >= 20250101) {
            allRows.push({ ...r, dateNum });
          }
        }
      }
    } else {
      for (const s of meta.seasons) {
        const content = readMaybeGz(path.join(dataDir, `${meta.code}_${s}.csv`));
        if (!content) continue;
        const parsed = parseCsv(content, NEEDED_COLUMNS);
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

  async function downloadOne(url, targetPath, requiredMarker) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
      if (!res.ok) return false;
      const text = await res.text();
      if (text.length < 200) return false;
      if (requiredMarker && !text.includes(requiredMarker)) return false;
      writeGz(targetPath, text);
      return true;
    } catch {
      return false;
    }
  }

  async function downloadEspnLeagueHistory(meta, targetPath) {
    try {
      const now = Date.now();
      const fmt = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
      const seenIds = new Set();
      const lines = ['Date,HomeTeam,AwayTeam,FTHG,FTAG'];

      // Fetch in 30-day windows (last 120 days) so ESPN scoreboard API never rejects wide date ranges
      for (let w = 0; w < 4; w += 1) {
        const endMs = now - w * 30 * 86400000;
        const startMs = now - (w + 1) * 30 * 86400000;
        const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${meta.espn}/scoreboard?dates=${fmt(startMs)}-${fmt(endMs)}&limit=200`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) continue;
        const json = await res.json();
        for (const ev of json.events || []) {
          if (ev.id && seenIds.has(ev.id)) continue;
          const comp = ev.competitions?.[0];
          const statusType = comp?.status?.type || ev.status?.type;
          const isDone = Boolean(statusType?.completed) || statusType?.state === 'post';
          if (!isDone) continue;
          const comps = comp?.competitors || [];
          const h = comps.find((c) => c.homeAway === 'home');
          const a = comps.find((c) => c.homeAway === 'away');
          if (!h || !a) continue;
          const hName = (h.team?.displayName || h.team?.shortDisplayName || '').replaceAll(',', ' ');
          const aName = (a.team?.displayName || a.team?.shortDisplayName || '').replaceAll(',', ' ');
          const hg = Number(h.score);
          const ag = Number(a.score);
          if (!hName || !aName || !Number.isFinite(hg) || !Number.isFinite(ag)) continue;
          if (ev.id) seenIds.add(ev.id);
          const dateStr = (ev.date || '').slice(0, 10);
          lines.push(`${dateStr},${hName},${aName},${hg},${ag}`);
        }
      }

      if (lines.length <= 1) return false;
      writeGz(targetPath, lines.join('\n'));
      return true;
    } catch {
      return false;
    }
  }

  async function refreshRemoteDatasets() {
    fs.mkdirSync(dataDir, { recursive: true });
    const tasks = [];
    for (const meta of LEAGUES) {
      if (meta.espnHistory) {
        tasks.push({
          type: 'espn',
          meta,
          targetPath: path.join(dataDir, `${meta.code}.csv`),
        });
      } else if (meta.newUrl) {
        tasks.push({
          type: 'csv',
          url: meta.newUrl,
          targetPath: path.join(dataDir, `${meta.code}.csv`),
          marker: null,
        });
      } else {
        for (const s of meta.seasons) {
          tasks.push({
            type: 'csv',
            url: `https://www.football-data.co.uk/mmz4281/${s}/${meta.code}.csv`,
            targetPath: path.join(dataDir, `${meta.code}_${s}.csv`),
            marker: 'HomeTeam',
          });
        }
      }
    }

    let updatedCount = 0;
    // Process in small batches of 5 to keep startup fast and RAM under 150MB
    for (let i = 0; i < tasks.length; i += 5) {
      const batch = tasks.slice(i, i + 5);
      const results = await Promise.all(
        batch.map((t) =>
          t.type === 'espn'
            ? downloadEspnLeagueHistory(t.meta, t.targetPath)
            : downloadOne(t.url, t.targetPath, t.marker)
        )
      );
      updatedCount += results.filter(Boolean).length;
    }

    loadAll();
    return { updatedCount, lastLoadedAt };
  }

  async function ensureDatasets() {
    fs.mkdirSync(dataDir, { recursive: true });
    const hasAny = fs.readdirSync(dataDir).some((f) => f.endsWith('.csv') || f.endsWith('.csv.gz'));
    if (!hasAny) {
      console.log('Descargando y comprimiendo 32 ligas mundiales de fútbol...');
      await refreshRemoteDatasets();
    } else {
      loadAll();
    }
    return engines;
  }

  function findTeamAcrossLeagues(rawName, preferredLeagueCode = null) {
    if (!rawName) return null;
    const norm = rawName.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    const order = preferredLeagueCode
      ? [engines.get(preferredLeagueCode), ...engines.values()]
      : [...engines.values()];

    for (const eng of order) {
      if (!eng) continue;
      for (const t of eng.teams.values()) {
        const tNorm = t.name.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
        if (tNorm === norm || (norm.length >= 4 && (tNorm.includes(norm) || norm.includes(tNorm)))) {
          return { leagueCode: eng.meta.code, team: t };
        }
      }
    }

    const tokens = norm.split(' ').filter((w) => w.length >= 4);
    for (const eng of order) {
      if (!eng) continue;
      for (const t of eng.teams.values()) {
        const tLower = t.name.toLowerCase();
        if (tokens.some((tok) => tLower.includes(tok))) {
          return { leagueCode: eng.meta.code, team: t };
        }
      }
    }
    return null;
  }

  async function fetchEspnMatches() {
    const sources = [
      ...LEAGUES.filter((l) => l.espn).map((l) => ({ slug: l.espn, name: l.name, leagueCode: l.code })),
      ...EXTRA_ESPN_CUPS.map((c) => ({ slug: c.slug, name: c.name, leagueCode: null })),
    ];

    const out = [];
    for (let i = 0; i < sources.length; i += 6) {
      const batch = sources.slice(i, i + 6);
      const batchRes = await Promise.all(
        batch.map(async (src) => {
          try {
            const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${src.slug}/scoreboard`;
            const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
            if (!res.ok) return [];
            const json = await res.json();
            const items = [];
            for (const ev of json.events || []) {
              const comp = ev.competitions?.[0];
              const competitors = comp?.competitors || [];
              const homeComp = competitors.find((c) => c.homeAway === 'home') || competitors[0];
              const awayComp = competitors.find((c) => c.homeAway === 'away') || competitors[1];
              if (!homeComp || !awayComp) continue;

              const rawHome = homeComp.team?.shortDisplayName || homeComp.team?.displayName || '';
              const rawAway = awayComp.team?.shortDisplayName || awayComp.team?.displayName || '';
              const mHome =
                findTeamAcrossLeagues(rawHome, src.leagueCode) ||
                findTeamAcrossLeagues(homeComp.team?.displayName, src.leagueCode);
              const mAway =
                findTeamAcrossLeagues(rawAway, src.leagueCode) ||
                findTeamAcrossLeagues(awayComp.team?.displayName, src.leagueCode);

              items.push({
                leagueCode: src.leagueCode || mHome?.leagueCode || mAway?.leagueCode || 'WORLD',
                leagueName: src.name,
                date: ev.date,
                status: ev.status?.type?.shortDetail || 'Programado',
                rawHome,
                rawAway,
                matchedHome: mHome ? { name: mHome.team.name, leagueCode: mHome.leagueCode } : null,
                matchedAway: mAway ? { name: mAway.team.name, leagueCode: mAway.leagueCode } : null,
              });
            }
            return items;
          } catch {
            return [];
          }
        })
      );
      for (const arr of batchRes) out.push(...arr);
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
