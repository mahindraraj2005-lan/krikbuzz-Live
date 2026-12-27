import { config } from './config.js';

const RSS_LIVESCORES_URL = 'https://static.cricinfo.com/rss/livescores.xml';
const RSS_CACHE_MS = 12_000;
const MIN_FORCE_REFRESH_MS = 2_000;

let cache = {
  fetchedAt: 0,
  provider: null,
  matches: [],
  error: null,
  note: null,
};

let roanuzToken = {
  value: null,
  expiresAt: 0,
};

const historyByMatchId = new Map();
const pollVotesByMatchId = new Map();

function recordObservedHistory(matches) {
  const seenAt = new Date().toISOString();
  for (const m of matches) {
    const summary = m.headline || m.status || '';
    const existing = historyByMatchId.get(m.id) || [];
    if (existing.length === 0 || existing[0].summary !== summary) {
      const next = [{ at: seenAt, summary, status: m.status }, ...existing].slice(0, 15);
      historyByMatchId.set(m.id, next);
    }
  }
}

function attachMatchExtras(matches) {
  return matches.map((m) => {
    const history = historyByMatchId.get(m.id) || [];
    const poll = pollVotesByMatchId.get(m.id) || { teamA: 0, teamB: 0, draw: 0 };
    return {
      ...m,
      history,
      poll: { ...poll },
    };
  });
}

export function getLiveMatchPoll(matchId) {
  const poll = pollVotesByMatchId.get(matchId) || { teamA: 0, teamB: 0, draw: 0 };
  return { ...poll };
}

export function computeCricketRunRate(runs, oversValue) {
  const r = Number(runs);
  if (!Number.isFinite(r) || r < 0) return null;
  if (oversValue === null || oversValue === undefined || oversValue === '') return null;
  const str = String(oversValue).trim();
  const match = str.match(/^(\d+)(?:\.([0-5]))?$/);
  if (!match) return null;
  const completedOvers = Number(match[1]);
  const remBalls = match[2] ? Number(match[2]) : 0;
  const legalBalls = completedOvers * 6 + remBalls;
  if (legalBalls <= 0) return null;
  return Number(((r * 6) / legalBalls).toFixed(2));
}

function normalizeCricketDataScorecard(rawData, fallbackMatch) {
  const rawScorecards = Array.isArray(rawData?.scorecard) ? rawData.scorecard : [];
  const teams = Array.isArray(rawData?.teams)
    ? rawData.teams.map(String)
    : fallbackMatch?.teams || [];

  const inningsCards = rawScorecards.map((inn, idx) => {
    const label = String(inn.inning || `Innings ${idx + 1}`);
    const battingTeam =
      teams.find((t) => label.toLowerCase().includes(t.toLowerCase())) ||
      teams[idx % Math.max(1, teams.length)] ||
      label;
    const bowlingTeam =
      teams.find((t) => t !== battingTeam) || (idx === 0 ? 'Bowling Team' : 'Fielding Team');

    const battingCard = (Array.isArray(inn.batting) ? inn.batting : []).map((bat) => {
      const name = String(bat.batsman?.name || bat.batsman || bat.name || bat.player || 'Batter');
      const dismissal = String(bat['dismissal-text'] || bat.dismissal || bat.out_by || 'not out');
      const notOut = /not out|batting/i.test(dismissal) || !bat.dismissal;
      return {
        name,
        runs: Number(bat.r ?? bat.runs ?? 0),
        balls: Number(bat.b ?? bat.balls ?? 0),
        fours: Number(bat['4s'] ?? bat.fours ?? 0),
        sixes: Number(bat['6s'] ?? bat.sixes ?? 0),
        strikeRate: Number(bat.sr ?? bat.strikeRate ?? 0),
        dismissal,
        onStrike: notOut,
      };
    });

    const bowlingCard = (Array.isArray(inn.bowling) ? inn.bowling : []).map((bw) => ({
      name: String(bw.bowler?.name || bw.bowler || bw.name || bw.player || 'Bowler'),
      overs: String(bw.o ?? bw.overs ?? '0'),
      maidens: Number(bw.m ?? bw.maidens ?? 0),
      runs: Number(bw.r ?? bw.runs ?? 0),
      wickets: Number(bw.w ?? bw.wickets ?? 0),
      economy: Number(bw.eco ?? bw.economy ?? 0),
    }));

    const totals = inn.totals || {};
    const totalRuns = Number(
      totals.runs ?? totals.r ?? battingCard.reduce((sum, b) => sum + b.runs, 0)
    );
    const totalWickets = Number(totals.wickets ?? totals.w ?? 0);
    const oversDisplay = totals.overs !== undefined ? String(totals.overs) : null;

    return {
      key: `cd-${idx + 1}`,
      inningLabel: label,
      battingTeam,
      bowlingTeam,
      totalRuns,
      totalWickets,
      oversDisplay,
      runRate: computeCricketRunRate(totalRuns, oversDisplay),
      extras: inn.extras || null,
      battingCard,
      bowlingCard,
    };
  });

  return {
    match: {
      ...fallbackMatch,
      venue: String(rawData?.venue || fallbackMatch?.venue || ''),
      status: String(rawData?.status || fallbackMatch?.status || ''),
      tossWinner: rawData?.tossWinner ? String(rawData.tossWinner) : null,
      tossChoice: rawData?.tossChoice ? String(rawData.tossChoice) : null,
    },
    detailedAvailable: inningsCards.some(
      (c) => c.battingCard.length > 0 || c.bowlingCard.length > 0
    ),
    provider: 'cricketdata',
    note: null,
    inningsCards,
  };
}

function normalizeRoanuzScorecard(rawData, fallbackMatch) {
  const playInnings = rawData?.play?.innings;
  const teamA = rawData?.teams?.a?.name || fallbackMatch?.teams?.[0] || 'Team A';
  const teamB = rawData?.teams?.b?.name || fallbackMatch?.teams?.[1] || 'Team B';

  const inningsCards = [];
  if (playInnings && typeof playInnings === 'object') {
    for (const [innKey, innData] of Object.entries(playInnings)) {
      if (!innData || typeof innData !== 'object') continue;
      const battingTeam = String(innData.name || innData.short_name || innKey);
      const bowlingTeam = battingTeam.toLowerCase().includes(teamA.toLowerCase()) ? teamB : teamA;

      const batOrder = Array.isArray(innData.batting?.order) ? innData.batting.order : [];
      const batMap = innData.batting?.scorecard || {};
      const strikerKey = innData.batting?.striker?.key;
      const nonStrikerKey = innData.batting?.non_striker?.key;
      const batKeys = batOrder.length > 0 ? batOrder : Object.keys(batMap);

      const battingCard = batKeys
        .map((k) => {
          const item = batMap[k];
          if (!item) return null;
          return {
            name: String(item.batsman?.name || k),
            runs: Number(item.runs ?? 0),
            balls: Number(item.balls ?? 0),
            fours: Number(item.fours ?? 0),
            sixes: Number(item.sixes ?? 0),
            strikeRate: Number(item.strike_rate ?? 0),
            dismissal: item.dismissal ? String(item.dismissal) : 'not out',
            onStrike: k === strikerKey || k === nonStrikerKey || !item.dismissal,
          };
        })
        .filter(Boolean);

      const bowlOrder = Array.isArray(innData.bowling?.order) ? innData.bowling.order : [];
      const bowlMap = innData.bowling?.scorecard || {};
      const bowlKeys = bowlOrder.length > 0 ? bowlOrder : Object.keys(bowlMap);

      const bowlingCard = bowlKeys
        .map((k) => {
          const item = bowlMap[k];
          if (!item) return null;
          return {
            name: String(item.bowler?.name || k),
            overs: String(item.overs ?? '0'),
            maidens: Number(item.maidens ?? 0),
            runs: Number(item.runs_conceded ?? item.runs ?? 0),
            wickets: Number(item.wickets ?? 0),
            economy: Number(item.economy ?? 0),
          };
        })
        .filter(Boolean);

      const totalRuns = Number(innData.runs ?? innData.score?.runs ?? 0);
      const totalWickets = Number(innData.wickets ?? innData.score?.wickets ?? 0);
      const oversDisplay = Array.isArray(innData.overs)
        ? `${innData.overs[0]}.${innData.overs[1] ?? 0}`
        : innData.overs !== undefined && innData.overs !== null
          ? String(innData.overs)
          : null;

      inningsCards.push({
        key: innKey,
        inningLabel: String(innData.name || innKey),
        battingTeam,
        bowlingTeam,
        totalRuns,
        totalWickets,
        oversDisplay,
        runRate: computeCricketRunRate(totalRuns, oversDisplay),
        extras: null,
        battingCard,
        bowlingCard,
      });
    }
  }

  return {
    match: {
      ...fallbackMatch,
      venue: [rawData?.venue?.name, rawData?.venue?.city].filter(Boolean).join(', ') || fallbackMatch?.venue,
      status: String(rawData?.status_str || rawData?.sub_title || fallbackMatch?.status || ''),
    },
    detailedAvailable: inningsCards.some(
      (c) => c.battingCard.length > 0 || c.bowlingCard.length > 0
    ),
    provider: 'roanuz',
    note: null,
    inningsCards,
  };
}

function buildSummaryScorecardFromMatch(match, provider, note = null) {
  const teams = Array.isArray(match.teams) && match.teams.length >= 2 ? match.teams : ['Team A', 'Team B'];
  const scores = Array.isArray(match.score) ? match.score : [];

  const inningsCards =
    scores.length > 0
      ? scores.map((s, idx) => {
          const battingTeam = String(s.inning || teams[idx] || `Team ${idx + 1}`);
          const bowlingTeam = teams.find((t) => t !== battingTeam) || (idx === 0 ? teams[1] : teams[0]);
          const oversDisplay = s.overs ? String(s.overs) : null;
          return {
            key: `sum-${idx + 1}`,
            inningLabel: `${battingTeam} Innings`,
            battingTeam,
            bowlingTeam,
            rawScore: s.rawScore || `${s.runs ?? 0}${s.wickets !== null && s.wickets !== undefined ? `/${s.wickets}` : ''}`,
            totalRuns: Number.isFinite(s.runs) ? s.runs : 0,
            totalWickets: s.wickets !== null && s.wickets !== undefined ? s.wickets : null,
            oversDisplay,
            runRate: computeCricketRunRate(s.runs, oversDisplay),
            batting: Boolean(s.batting),
            extras: null,
            battingCard: [],
            bowlingCard: [],
          };
        })
      : [
          {
            key: 'sum-upcoming',
            inningLabel: `${teams[0]} Innings`,
            battingTeam: teams[0],
            bowlingTeam: teams[1],
            rawScore: null,
            totalRuns: 0,
            totalWickets: null,
            oversDisplay: null,
            runRate: null,
            batting: false,
            extras: null,
            battingCard: [],
            bowlingCard: [],
          },
        ];

  return {
    match,
    detailedAvailable: false,
    provider,
    note,
    inningsCards,
  };
}

const scorecardCache = new Map();

export async function fetchRealMatchScorecard(matchId, { force = false } = {}) {
  const listRes = await fetchRealLiveMatches({ force: false });
  const match = listRes.matches.find((m) => m.id === matchId);
  if (!match) return null;

  const now = Date.now();
  const cached = scorecardCache.get(matchId);
  if (cached && now - cached.fetchedAt < (force ? MIN_FORCE_REFRESH_MS : 12_000)) {
    return {
      ...cached.payload,
      match,
    };
  }

  const hasCricketData = Boolean(config.cricketApiKey);
  const hasRoanuz = Boolean(config.roanuzApiKey && config.roanuzProjectKey);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let fallbackNote = null;

  try {
    if (hasCricketData && listRes.provider === 'cricketdata') {
      const url = `https://api.cricapi.com/v1/match_scorecard?apikey=${encodeURIComponent(
        config.cricketApiKey
      )}&id=${encodeURIComponent(matchId)}`;
      const res = await fetch(url, { signal: controller.signal });
      const data = await res.json();
      if (!res.ok || data.status === 'failure') {
        throw new Error(data.reason || `CricketData scorecard returned ${res.status}`);
      }
      const payload = normalizeCricketDataScorecard(data.data, match);
      scorecardCache.set(matchId, { fetchedAt: now, payload });
      return payload;
    }

    if (hasRoanuz && listRes.provider === 'roanuz') {
      const token = await getRoanuzToken(
        config.roanuzProjectKey,
        config.roanuzApiKey,
        controller.signal
      );
      const url = `https://api.sports.roanuz.com/v5/cricket/${encodeURIComponent(
        config.roanuzProjectKey
      )}/match/${encodeURIComponent(matchId)}/`;
      const res = await fetch(url, {
        headers: { 'rs-token': token },
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok || data?.error) {
        throw new Error(data?.error?.msg || `Roanuz scorecard returned ${res.status}`);
      }
      const payload = normalizeRoanuzScorecard(data.data, match);
      scorecardCache.set(matchId, { fetchedAt: now, payload });
      return payload;
    }
  } catch (err) {
    fallbackNote = err instanceof Error ? err.message : 'Detailed scorecard API unavailable';
  } finally {
    clearTimeout(timer);
  }

  const summaryNote =
    fallbackNote ||
    "Live totals come from ESPNCricinfo's public RSS feed. Individual batter stats, bowler overs & Current Run Rate appear automatically once your Roanuz plan or a CricketData.org key is enabled in .env.";

  return buildSummaryScorecardFromMatch(match, listRes.provider || 'cricinfo_rss', summaryNote);
}

export function recordLiveMatchVote(matchId, choice) {
  if (!matchId || typeof matchId !== 'string') {
    throw new Error('Match id is required');
  }
  if (choice !== 'teamA' && choice !== 'teamB' && choice !== 'draw') {
    throw new Error('Vote choice must be teamA, teamB, or draw');
  }
  const current = pollVotesByMatchId.get(matchId) || { teamA: 0, teamB: 0, draw: 0 };
  const updated = {
    teamA: current.teamA + (choice === 'teamA' ? 1 : 0),
    teamB: current.teamB + (choice === 'teamB' ? 1 : 0),
    draw: current.draw + (choice === 'draw' ? 1 : 0),
  };
  pollVotesByMatchId.set(matchId, updated);
  return { ...updated };
}

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

function sanitizeHttpUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function parseRssTeamSide(rawSide) {
  const cleaned = decodeXmlEntities(rawSide).replace(/\s+/g, ' ').trim();
  const match = cleaned.match(/^(.*?)\s+(\d+(?:\/\d+)?(?:\s*&\s*\d+(?:\/\d+)?)?)(\s*\*)?$/);
  if (!match) {
    return {
      team: cleaned,
      rawScore: null,
      runs: null,
      wickets: null,
      batting: false,
    };
  }

  const team = match[1].trim();
  const rawScore = match[2].replace(/\s+/g, ' ').trim();
  const batting = Boolean(match[3]);
  const latestInning = rawScore.split('&').pop().trim();
  const [runsStr, wkStr] = latestInning.split('/');
  const runs = Number(runsStr);
  const wickets = wkStr !== undefined ? Number(wkStr) : null;

  return {
    team,
    rawScore,
    runs: Number.isFinite(runs) ? runs : null,
    wickets: wickets !== null && Number.isFinite(wickets) ? wickets : null,
    batting,
  };
}

export function parseCricinfoRssXml(xmlText) {
  const xml = String(xmlText || '');
  const pubMatch = xml.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
  const feedDate = pubMatch ? decodeXmlEntities(pubMatch[1]).trim() : '';

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  const parsedItems = [];
  let itemMatch;
  let index = 0;

  while ((itemMatch = itemRegex.exec(xml)) !== null) {
    const block = itemMatch[1];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    if (!titleMatch) continue;

    const rawTitle = decodeXmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim();
    if (!rawTitle) continue;

    const guidMatch = block.match(/<guid>([\s\S]*?)<\/guid>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const rawLink = decodeXmlEntities((guidMatch?.[1] || linkMatch?.[1] || '')).trim();
    const idMatch = rawLink.match(/match\/(\d+)\.html/i);
    const numericId = idMatch ? idMatch[1] : null;
    const sourceUrl = numericId
      ? `https://www.espncricinfo.com/ci/engine/match/${numericId}.html`
      : sanitizeHttpUrl(rawLink);

    const sidesRaw = rawTitle.split(/\s+v\s+/i);
    const sides = (sidesRaw.length >= 2 ? sidesRaw.slice(0, 2) : [rawTitle]).map(parseRssTeamSide);

    const score = sides
      .filter((s) => s.rawScore !== null)
      .map((s) => ({
        inning: s.team,
        runs: s.runs,
        wickets: s.wickets,
        overs: null,
        rawScore: s.rawScore,
        batting: s.batting,
      }));

    const battingSide = sides.find((s) => s.batting);
    const isLive = Boolean(battingSide);
    const hasAnyScore = score.length > 0;
    const teams = sides.map((s) => s.team).filter(Boolean);
    const matchName = teams.length >= 2 ? `${teams[0]} vs ${teams[1]}` : rawTitle;

    let status = 'Scheduled today · Upcoming';
    if (battingSide) {
      status = `${battingSide.team} batting · Live`;
    } else if (hasAnyScore) {
      status = 'Innings break / Result';
    }

    parsedItems.push({
      _order: index++,
      id: numericId ? `ci-${numericId}` : `ci-${index}`,
      name: matchName,
      headline: rawTitle,
      matchType: 'CRICKET',
      status,
      venue: 'ESPNCricinfo Live Wire',
      date: feedDate,
      teams,
      score,
      matchStarted: isLive || hasAnyScore,
      matchEnded: !isLive && hasAnyScore,
      sourceUrl,
    });
  }

  parsedItems.sort((a, b) => {
    const rank = (m) => (m.matchStarted && !m.matchEnded ? 0 : m.matchStarted ? 1 : 2);
    const diff = rank(a) - rank(b);
    return diff !== 0 ? diff : a._order - b._order;
  });

  return parsedItems.map(({ _order, ...rest }) => rest);
}

function normalizeCricketDataMatch(raw) {
  const scores = Array.isArray(raw.score)
    ? raw.score.map((s) => ({
        inning: String(s.inning || ''),
        runs: Number(s.r ?? 0),
        wickets: Number(s.w ?? 0),
        overs: String(s.o ?? '0'),
      }))
    : [];

  return {
    id: String(raw.id || ''),
    name: String(raw.name || 'Live Match'),
    matchType: String(raw.matchType || 'cricket').toUpperCase(),
    status: String(raw.status || ''),
    venue: String(raw.venue || ''),
    date: String(raw.date || ''),
    teams: Array.isArray(raw.teams) ? raw.teams.map(String) : [],
    score: scores,
    matchStarted: Boolean(raw.matchStarted),
    matchEnded: Boolean(raw.matchEnded),
    sourceUrl: null,
  };
}

function normalizeRoanuzMatch(raw) {
  const teamA = raw.teams?.a || raw.teams?.teama || {};
  const teamB = raw.teams?.b || raw.teams?.teamb || {};
  const teamNames = [teamA.name || teamA.code, teamB.name || teamB.code].filter(Boolean);

  const scores = [];
  if (raw.play?.innings && typeof raw.play.innings === 'object') {
    for (const [innKey, innData] of Object.entries(raw.play.innings)) {
      if (!innData?.score) continue;
      scores.push({
        inning: `${innKey.replace(/_/g, ' ').toUpperCase()}`,
        runs: Number(innData.score.runs ?? 0),
        wickets: Number(innData.wickets ?? innData.score.wickets ?? 0),
        overs: Array.isArray(innData.overs)
          ? `${innData.overs[0]}.${innData.overs[1] ?? 0}`
          : String(innData.overs ?? '0'),
      });
    }
  } else if (raw.score && typeof raw.score === 'object') {
    for (const [sideKey, sideScores] of Object.entries(raw.score)) {
      const label =
        sideKey === 'teama' || sideKey === 'a'
          ? teamA.code || teamA.name || sideKey
          : teamB.code || teamB.name || sideKey;
      if (sideScores && typeof sideScores === 'object') {
        for (const [innKey, innVal] of Object.entries(sideScores)) {
          if (!innVal || typeof innVal !== 'object') continue;
          scores.push({
            inning: `${label} (${innKey})`,
            runs: Number(innVal.runs ?? 0),
            wickets: Number(innVal.wickets ?? 0),
            overs: String(innVal.overs ?? '0'),
          });
        }
      }
    }
  }

  const rawStatus = String(raw.status || '').toLowerCase();
  const matchStarted = rawStatus === 'started' || rawStatus === 'live' || rawStatus === 'completed';
  const matchEnded = rawStatus === 'completed';

  return {
    id: String(raw.key || ''),
    name: String(raw.name || raw.short_name || teamNames.join(' vs ') || 'Live Match'),
    matchType: String(raw.format || 'cricket').toUpperCase(),
    status: String(raw.status_str || raw.sub_title || raw.status || ''),
    venue: [raw.venue?.name, raw.venue?.city].filter(Boolean).join(', '),
    date: raw.start_at ? new Date(Number(raw.start_at) * 1000).toISOString().slice(0, 10) : '',
    teams: teamNames,
    score: scores,
    matchStarted,
    matchEnded,
    sourceUrl: null,
  };
}

async function getRoanuzToken(projectKey, apiKey, signal) {
  if (roanuzToken.value && Date.now() < roanuzToken.expiresAt - 60_000) {
    return roanuzToken.value;
  }

  const authUrl = `https://api.sports.roanuz.com/v5/core/${encodeURIComponent(projectKey)}/auth/`;
  const res = await fetch(authUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ api_key: apiKey }),
  });
  const data = await res.json();
  if (!res.ok || !data?.data?.token) {
    const msg = data?.error?.msg || data?.msg || `Roanuz auth failed (${res.status})`;
    throw new Error(msg);
  }

  roanuzToken = {
    value: data.data.token,
    expiresAt: data.data.expires ? Number(data.data.expires) * 1000 : Date.now() + 23 * 3600 * 1000,
  };
  return roanuzToken.value;
}

async function fetchCricinfoRssMatches(signal) {
  const res = await fetch(RSS_LIVESCORES_URL, {
    signal,
    cache: 'no-store',
    headers: {
      'User-Agent': 'KrikbuzzLive/1.0 (+rss)',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  if (!res.ok) {
    throw new Error(`ESPNCricinfo RSS returned status ${res.status}`);
  }
  const xml = await res.text();
  return parseCricinfoRssXml(xml);
}

export async function fetchRealLiveMatches({ force = false } = {}) {
  const hasCricketData = Boolean(config.cricketApiKey);
  const hasRoanuz = Boolean(config.roanuzApiKey && config.roanuzProjectKey);

  const now = Date.now();
  const age = now - cache.fetchedAt;
  const effectiveTtl =
    cache.provider === 'cricinfo_rss'
      ? Math.min(config.liveScoreCacheMs, RSS_CACHE_MS)
      : config.liveScoreCacheMs;
  const maxAge = force ? MIN_FORCE_REFRESH_MS : effectiveTtl;

  if (cache.fetchedAt > 0 && age < maxAge && !cache.error) {
    return {
      configured: true,
      provider: cache.provider,
      cachedAt: new Date(cache.fetchedAt).toISOString(),
      matches: attachMatchExtras(cache.matches),
      error: null,
      note: cache.note,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let fallbackNote = null;

  try {
    if (hasCricketData) {
      try {
        const url = `https://api.cricapi.com/v1/currentMatches?apikey=${encodeURIComponent(
          config.cricketApiKey
        )}&offset=0`;
        const res = await fetch(url, { signal: controller.signal });
        const data = await res.json();
        if (!res.ok || data.status === 'failure') {
          throw new Error(data.reason || `CricketData returned ${res.status}`);
        }
        const list = (Array.isArray(data.data) ? data.data : [])
          .map(normalizeCricketDataMatch)
          .sort((a, b) => Number(b.matchStarted && !b.matchEnded) - Number(a.matchStarted && !a.matchEnded));

        recordObservedHistory(list);
        cache = { fetchedAt: now, provider: 'cricketdata', matches: list, error: null, note: null };
        return {
          configured: true,
          provider: 'cricketdata',
          cachedAt: new Date(now).toISOString(),
          matches: attachMatchExtras(list),
          error: null,
          note: null,
        };
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'CricketData unavailable';
        fallbackNote = `CricketData unavailable (${reason}) — showing live ESPNCricinfo feed`;
      }
    } else if (hasRoanuz) {
      try {
        const token = await getRoanuzToken(
          config.roanuzProjectKey,
          config.roanuzApiKey,
          controller.signal
        );
        const url = `https://api.sports.roanuz.com/v5/cricket/${encodeURIComponent(
          config.roanuzProjectKey
        )}/featured-matches/`;
        const res = await fetch(url, {
          headers: { 'rs-token': token },
          signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok || data?.error) {
          throw new Error(data?.error?.msg || `Roanuz returned ${res.status}`);
        }
        const rawList = Array.isArray(data?.data?.matches) ? data.data.matches : [];
        const list = rawList
          .map(normalizeRoanuzMatch)
          .sort((a, b) => Number(b.matchStarted && !b.matchEnded) - Number(a.matchStarted && !a.matchEnded));

        recordObservedHistory(list);
        cache = { fetchedAt: now, provider: 'roanuz', matches: list, error: null, note: null };
        return {
          configured: true,
          provider: 'roanuz',
          cachedAt: new Date(now).toISOString(),
          matches: attachMatchExtras(list),
          error: null,
          note: null,
        };
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Roanuz unavailable';
        fallbackNote = `Using live public feed (Roanuz subscription inactive: ${reason})`;
      }
    }

    const rssList = await fetchCricinfoRssMatches(controller.signal);
    recordObservedHistory(rssList);
    cache = {
      fetchedAt: now,
      provider: 'cricinfo_rss',
      matches: rssList,
      error: null,
      note: fallbackNote,
    };
    return {
      configured: true,
      provider: 'cricinfo_rss',
      cachedAt: new Date(now).toISOString(),
      matches: attachMatchExtras(rssList),
      error: null,
      note: fallbackNote,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unable to reach live score feed';
    return {
      configured: true,
      provider: cache.provider || 'cricinfo_rss',
      cachedAt: cache.fetchedAt ? new Date(cache.fetchedAt).toISOString() : null,
      matches: attachMatchExtras(cache.matches),
      error: reason,
      note: fallbackNote,
    };
  } finally {
    clearTimeout(timer);
  }
}
