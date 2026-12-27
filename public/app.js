const TOKEN_KEY = 'krikbuzz_token';
const THEME_KEY = 'krikbuzz_sunset_theme';
const OFFLINE_CACHE_PREFIX = 'krikbuzz_offline_match_';

const state = {
  matches: [],
  matchId: 'demo',
  activeMatch: null,
  scoreboard: null,
  balls: [],
  summaries: [],
  predictions: [],
  leaderboard: [],
  chatMessages: [],
  user: null,
  selectedBucket: '6-10',
  selectedInningsTab: 1,
  authMode: 'login',
  pendingFeature: null,
  lastSeq: 0,
  speakAnswer: true,
  pushEnabled: false,
  ws: null,
  reconnectAttempt: 0,
  reconnectTimer: null,
  // Time Machine
  rewindIndex: null,
  // Proof Mode
  deliveryDelayMs: 0,
  reconnectCount: 0,
  lastReplayedCount: 0,
  simulatedDrop: false,
  dropTimer: null,
  proofLogs: [],
  replayedSeqs: [],
  highlightedSeq: null,
  // Real World Cricket Scores
  realMatches: [],
  realCachedAt: null,
  realError: null,
  realNote: null,
  realProvider: null,
  realFilter: 'all',
  realConfigured: true,
  selectedWorldMatchId: null,
  selectedWorldInningsIdx: 0,
  worldScorecardData: null,
  worldScorecardLoading: false,
  votedWorldMatches: {},
};

const el = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveTeamLogoUrl(teamName, shortCode = '') {
  const n = String(teamName || '').trim().toLowerCase();
  const s = String(shortCode || '').trim().toLowerCase();
  if (n.includes('mavericks') || s === 'ind-m') return '/teams/india-mavericks.jpg';
  if (n.includes('thunder') || s === 'mum-t') return '/teams/mumbai-thunder.jpg';
  if ((n === 'india' || n.startsWith('india ')) && !n.includes('mavericks')) return '/teams/india.jpg';
  if (s === 'ind') return '/teams/india.jpg';
  if (n === 'australia' || n.startsWith('australia ') || s === 'aus') return '/teams/australia.jpg';
  return null;
}

function buildTeamEmblemMarkup(teamName, shortCode = '', small = false) {
  const imgUrl = resolveTeamLogoUrl(teamName, shortCode);
  const cls = small ? 'team-emblem-wrap sm' : 'team-emblem-wrap';
  if (imgUrl) {
    return `<span class="${cls}"><img class="team-emblem-img" src="${imgUrl}" alt="${escapeHtml(teamName)} emblem" loading="lazy" /></span>`;
  }
  const raw = String(teamName || shortCode || 'CRK').trim();
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
  const palettes = [
    ['#1E3A8A', '#60A5FA', '#F59E0B'],
    ['#14532D', '#34D399', '#FBBF24'],
    ['#312E81', '#818CF8', '#38BDF8'],
    ['#7F1D1D', '#F87171', '#FDE047'],
    ['#0F172A', '#38BDF8', '#94A3B8'],
  ];
  const [bg, accent, trim] = palettes[hash % palettes.length];
  const code = escapeHtml((shortCode || raw.replace(/[^A-Za-z]/g, '').slice(0, 3) || 'XI').toUpperCase().slice(0, 4));
  const motifIdx = hash % 3;
  const crestMotif =
    motifIdx === 0
      ? `<path d="M16 7L22 10L19 16.5L16 14L13 16.5L10 10L16 7Z" fill="${trim}" opacity="0.92"/>`
      : motifIdx === 1
        ? `<path d="M17.5 6.5L11.5 14.5H15.5L14.2 21L20.5 12.8H16.5L17.5 6.5Z" fill="${trim}" opacity="0.92"/>`
        : `<polygon points="16,6 18,10.8 22.8,11.3 19.2,14.5 20.3,19.2 16,16.8 11.7,19.2 12.8,14.5 9.2,11.3 14,10.8" fill="${trim}" opacity="0.9"/>`;
  return `<span class="${cls}" style="background:${bg};border-color:${accent}"><svg viewBox="0 0 32 32" width="100%" height="100%" aria-hidden="true"><path d="M16 3L27 7V15.5C27 22.8 22.2 27.6 16 29.8C9.8 27.6 5 22.8 5 15.5V7L16 3Z" fill="${bg}" stroke="${accent}" stroke-width="1.6"/>${crestMotif}<text x="16" y="25.5" text-anchor="middle" fill="#F8FAFC" font-family="Inter,sans-serif" font-size="6.4" font-weight="800">${code}</text></svg></span>`;
}

function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'sunset';
  document.documentElement.dataset.theme = next === 'light' ? 'light' : '';
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Ignore storage error
  }
  const moon = el('theme-icon-moon');
  const sun = el('theme-icon-sun');
  if (moon && sun) {
    moon.toggleAttribute('hidden', next !== 'light');
    sun.toggleAttribute('hidden', next === 'light');
  }
}

function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage error
  }
}

function saveOfflineCache() {
  if (!state.activeMatch || !state.scoreboard) return;
  try {
    localStorage.setItem(
      `${OFFLINE_CACHE_PREFIX}${state.matchId}`,
      JSON.stringify({
        match: state.activeMatch,
        scoreboard: state.scoreboard,
        balls: state.balls,
        summaries: state.summaries,
        cachedAt: new Date().toISOString(),
      })
    );
  } catch {
    // Ignore storage error
  }
}

function loadOfflineCache(matchId) {
  try {
    const raw = localStorage.getItem(`${OFFLINE_CACHE_PREFIX}${matchId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(path, { cache: 'no-store', ...options, headers });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------- Client-Side Scoreboard Computation (Time Machine) ----------

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function buildClientInnings(inningsNum, battingTeam, bowlingTeam, innBalls) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { total: 0, wides: 0, noballs: 0, byes: 0, legbyes: 0 };
  const batMap = new Map();
  const bowlMap = new Map();

  let striker = innBalls[0]?.batsman || '-';
  let nonStriker = innBalls[0]?.nonStriker || '-';
  let currentBowler = innBalls[0]?.bowler || '-';

  const ensureBatter = (name) => {
    if (!batMap.has(name)) {
      batMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: null,
      });
    }
    return batMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!bowlMap.has(name)) {
      bowlMap.set(name, { name, legalBalls: 0, runs: 0, wickets: 0 });
    }
    return bowlMap.get(name);
  };

  for (const b of innBalls) {
    runs += b.runs;
    extras.total += b.extras;
    if (b.extraType === 'wide') extras.wides += b.extras;
    else if (b.extraType === 'noball') extras.noballs += b.extras;
    else if (b.extraType === 'bye') extras.byes += b.extras;
    else if (b.extraType === 'legbye') extras.legbyes += b.extras;

    if (b.legal) legalBalls += 1;

    const bat = ensureBatter(b.batsman);
    ensureBatter(b.nonStriker);
    if (b.extraType !== 'wide') {
      bat.balls += 1;
      bat.runs += b.runsBat;
      if (b.runsBat === 4) bat.fours += 1;
      if (b.runsBat === 6) bat.sixes += 1;
      bat.strikeRate = bat.balls > 0 ? Number(((bat.runs / bat.balls) * 100).toFixed(1)) : 0;
    }

    const bowl = ensureBowler(b.bowler);
    if (b.legal) bowl.legalBalls += 1;
    if (b.extraType !== 'bye' && b.extraType !== 'legbye') bowl.runs += b.runs;

    striker = b.batsman;
    nonStriker = b.nonStriker;
    currentBowler = b.bowler;

    if (b.isWicket) {
      wickets += 1;
      if (b.wicketType !== 'runout') bowl.wickets += 1;
      const outName = b.dismissedPlayer || b.batsman;
      const outBat = ensureBatter(outName);
      outBat.out = true;
      outBat.dismissal = b.wicketType ? `${b.wicketType} b ${b.bowler}` : `out b ${b.bowler}`;
    }
  }

  return {
    innings: inningsNum,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0,
    extras,
    striker,
    nonStriker,
    currentBowler,
    battingCard: Array.from(batMap.values()).map((bat) => ({
      ...bat,
      onStrike: !bat.out && bat.name === striker,
    })),
    bowlingCard: Array.from(bowlMap.values()).map((bw) => ({
      name: bw.name,
      overs: formatOvers(bw.legalBalls),
      runs: bw.runs,
      wickets: bw.wickets,
      economy: bw.legalBalls > 0 ? Number(((bw.runs * 6) / bw.legalBalls).toFixed(2)) : 0,
    })),
    recentBalls: innBalls.slice(-12),
  };
}

function computeSnapshotAtBalls(match, slicedBalls) {
  const inn1Balls = slicedBalls.filter((b) => b.innings === 1);
  const inn2Balls = slicedBalls.filter((b) => b.innings === 2);

  const inn1 = buildClientInnings(1, match.teamA, match.teamB, inn1Balls);
  const inn2 = inn2Balls.length > 0 ? buildClientInnings(2, match.teamB, match.teamA, inn2Balls) : null;
  const active = inn2 || inn1;
  const target = inn2 ? inn1.runs + 1 : null;
  const requiredRuns = target !== null && inn2 ? Math.max(0, target - inn2.runs) : null;
  const remBalls = inn2 ? Math.max(0, match.oversPerInnings * 6 - inn2.legalBalls) : 0;
  const requiredRunRate =
    requiredRuns !== null && remBalls > 0 ? Number(((requiredRuns * 6) / remBalls).toFixed(2)) : null;

  return {
    matchId: match.id,
    cycle: match.currentCycle,
    status: 'live',
    currentInnings: inn2 ? 2 : 1,
    oversPerInnings: match.oversPerInnings,
    target,
    requiredRuns,
    requiredRunRate,
    resultText: null,
    latestSeq: slicedBalls.length > 0 ? slicedBalls[slicedBalls.length - 1].seq : 0,
    innings1: inn1,
    innings2: inn2,
    activeInnings: active,
  };
}

function getDisplayedScoreboard() {
  if (state.rewindIndex === null || !state.activeMatch || state.balls.length === 0) {
    return state.scoreboard;
  }
  const idx = Math.max(0, Math.min(state.balls.length - 1, state.rewindIndex));
  return computeSnapshotAtBalls(state.activeMatch, state.balls.slice(0, idx + 1));
}

// ---------- Tabs Navigation ----------

function syncSidebarActive(navKey) {
  document.querySelectorAll('.sidebar-link[data-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === navKey);
  });
}

function switchLeftTab(tabName) {
  document.querySelectorAll('[data-lefttab]').forEach((b) => {
    const active = b.dataset.lefttab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('[data-leftpane]').forEach((p) => {
    p.classList.toggle('active', p.dataset.leftpane === tabName);
  });
  syncSidebarActive(`left:${tabName}`);
  if (tabName === 'real' && state.realMatches.length === 0 && !state.realError) {
    void loadRealMatches(false);
  }
}

function switchRightTab(tabName) {
  document.querySelectorAll('[data-righttab]').forEach((b) => {
    const active = b.dataset.righttab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('[data-rightpane]').forEach((p) => {
    p.classList.toggle('active', p.dataset.rightpane === tabName);
  });
  syncSidebarActive(`right:${tabName}`);
}

function switchMobileTab(tabName) {
  document.querySelectorAll('.mobile-tab-btn').forEach((b) => {
    const active = b.dataset.mtab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  const leftCol = document.querySelector('.col-left');
  const rightCol = document.querySelector('.col-right');

  if (tabName === 'match') {
    leftCol.classList.add('active');
    rightCol.classList.remove('mobile-visible');
  } else {
    leftCol.classList.remove('active');
    rightCol.classList.add('mobile-visible');
    switchRightTab(tabName);
  }
}

function jumpToBall(seq) {
  switchMobileTab('match');
  switchLeftTab('feed');
  state.highlightedSeq = seq;
  renderBallFeed();
  const target = document.querySelector(`[data-ball-seq="${seq}"]`);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  setTimeout(() => {
    if (state.highlightedSeq === seq) {
      state.highlightedSeq = null;
      renderBallFeed();
    }
  }, 2400);
}

// ---------- Proof Mode Logging ----------

function pushProofLog(text) {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  state.proofLogs = [{ time, text }, ...state.proofLogs].slice(0, 20);
  renderProofMode();
}

function renderProofMode() {
  el('proof-last-seq').textContent = `#${state.lastSeq}`;
  el('proof-delay').textContent = `${state.deliveryDelayMs} ms`;
  el('proof-reconnects').textContent = String(state.reconnectCount);
  el('proof-replayed').textContent = `${state.lastReplayedCount} balls`;

  el('drop-network-btn').disabled = !state.user || state.simulatedDrop;
  el('reconnect-now-btn').hidden = !state.simulatedDrop;
  el('proof-status-text').textContent = !state.user
    ? 'Sign in required to simulate network drop & replay.'
    : state.simulatedDrop
      ? `Simulated offline at seq #${state.lastSeq} — server continues bowling...`
      : 'Connected to live WebSocket stream.';

  if (state.proofLogs.length > 0) {
    el('proof-log').innerHTML = state.proofLogs
      .map(
        (item) =>
          `<div class="proof-log-entry"><strong class="mono">${escapeHtml(item.time)}</strong> · ${escapeHtml(
            item.text
          )}</div>`
      )
      .join('');
  }
}

function formatRealScoreText(s) {
  if (s.rawScore) {
    return `${escapeHtml(s.rawScore)}${s.batting ? ' *' : ''}`;
  }
  const wk = s.wickets !== null && s.wickets !== undefined ? `/${s.wickets}` : '';
  const ov = s.overs ? ` (${escapeHtml(s.overs)} ov)` : '';
  return `${s.runs ?? 0}${wk}${ov}${s.batting ? ' *' : ''}`;
}

function renderLiveStrip() {
  const cardsEl = el('live-world-cards');
  const metaEl = el('live-strip-meta');
  if (!cardsEl || !metaEl) return;

  const liveMatches = state.realMatches.filter((m) => m.matchStarted && !m.matchEnded);
  const upcomingCount = state.realMatches.filter((m) => !m.matchStarted).length;
  const filtered = state.realMatches.filter((m) => {
    if (state.realFilter === 'live') return m.matchStarted && !m.matchEnded;
    if (state.realFilter === 'upcoming') return !m.matchStarted;
    return true;
  });
  const featured = filtered.slice(0, 20);

  if (state.realCachedAt) {
    const timeStr = new Date(state.realCachedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    metaEl.textContent = `${liveMatches.length} live · ${upcomingCount} upcoming · Checked ${timeStr} (15s auto)`;
  }

  if (featured.length === 0) {
    cardsEl.innerHTML = `<span class="muted small">${
      state.realError ? escapeHtml(state.realError) : 'No matches match this filter right now.'
    }</span>`;
    return;
  }

  cardsEl.innerHTML = featured
    .map((m) => {
      const isLive = m.matchStarted && !m.matchEnded;
      const isSelected = m.id === state.selectedWorldMatchId;
      const badge = isLive
        ? '<span class="status-pill status-live">LIVE</span>'
        : m.matchEnded
          ? '<span class="badge-emerald">RESULT</span>'
          : '<span class="badge-amber">UPCOMING</span>';

      const scoresHtml =
        m.score && m.score.length > 0
          ? m.score
              .map(
                (s) =>
                  `<div class="live-strip-score-row"><span class="team-head-flex">${buildTeamEmblemMarkup(
                    s.inning,
                    '',
                    true
                  )}<span>${escapeHtml(s.inning)}</span></span><strong class="mono">${formatRealScoreText(
                    s
                  )}</strong></div>`
              )
              .join('')
          : `<div class="live-strip-score-row"><span>${escapeHtml(m.name)}</span></div>`;

      return `
        <article class="live-strip-card clickable-card ${isSelected ? 'selected-world-card' : ''}" data-open-world-id="${escapeHtml(m.id)}" tabindex="0" role="button" aria-label="View Batting and Bowling scorecard for ${escapeHtml(m.name)}">
          <div class="live-strip-card-top">
            ${badge}
            <span class="strip-open-chip">${isSelected ? 'Viewing' : 'Scorecard →'}</span>
          </div>
          <div class="live-strip-scores">${scoresHtml}</div>
          <p class="live-strip-status">${escapeHtml(m.status)}</p>
        </article>`;
    })
    .join('');
}

function buildWicketDots(wickets) {
  if (wickets === null || wickets === undefined || !Number.isFinite(wickets)) return '';
  const fallen = Math.min(10, Math.max(0, Number(wickets)));
  const remaining = 10 - fallen;
  const dots = Array.from({ length: 10 }, (_, idx) =>
    `<span class="wkt-dot ${idx < fallen ? 'fallen' : 'left'}" title="${
      idx < fallen ? 'Wicket fallen' : 'Wicket in hand'
    }"></span>`
  ).join('');
  return `<div class="wkt-dots-row">${dots}<span class="muted small mono" style="margin-left:6px">${remaining} wkts left</span></div>`;
}

function renderSelectedWorldCentre() {
  const centre = el('selected-world-centre');
  if (!centre) return;
  if (!state.selectedWorldMatchId) {
    centre.hidden = true;
    return;
  }

  const fallbackMatch = state.realMatches.find((m) => m.id === state.selectedWorldMatchId);
  const scData = state.worldScorecardData;
  const match = scData?.match || fallbackMatch;
  if (!match) {
    centre.hidden = true;
    return;
  }

  centre.hidden = false;
  const isLive = match.matchStarted && !match.matchEnded;
  const pill = el('world-centre-status-pill');
  pill.className = isLive
    ? 'status-pill status-live'
    : match.matchEnded
      ? 'badge-emerald'
      : 'badge-amber';
  pill.textContent = isLive ? 'LIVE' : match.matchEnded ? 'RESULT' : 'UPCOMING';

  el('world-centre-title').textContent = match.name;
  const updatedStr = state.realCachedAt
    ? new Date(state.realCachedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : 'Just now';
  const feedTime = match.date ? ` · Feed ${match.date.replace(/\s*\+0000$/, ' UTC')}` : '';
  el('world-centre-meta').textContent = `${match.venue || 'Live Wire'} · Checked ${updatedStr}${feedTime} · Auto-checks every 15s (feed updates ~60s)`;

  const teams = match.teams && match.teams.length >= 2 ? match.teams : ['Team A', 'Team B'];
  const scoreA = match.score?.find((s) => s.inning === teams[0]) || null;
  const scoreB = match.score?.find((s) => s.inning === teams[1]) || null;
  let situation = match.status;
  if (!match.matchStarted) {
    situation = 'Upcoming match — live scores and scorecard update automatically every 60 seconds once play begins.';
  } else if (scoreA && scoreB && Number.isFinite(scoreA.runs) && Number.isFinite(scoreB.runs)) {
    const diff = Math.abs(scoreA.runs - scoreB.runs);
    if (scoreA.runs === scoreB.runs) {
      situation = `Scores level at ${scoreA.runs} runs (${match.status}).`;
    } else {
      const leader = scoreA.runs > scoreB.runs ? teams[0] : teams[1];
      const trailer = scoreA.runs > scoreB.runs ? teams[1] : teams[0];
      situation = `${leader} ahead of ${trailer} by ${diff} run${diff === 1 ? '' : 's'} · ${match.status}`;
    }
  }
  el('world-centre-situation').textContent = situation;

  const noteEl = el('world-centre-note');
  if (scData && !scData.detailedAvailable && scData.note) {
    noteEl.hidden = false;
    noteEl.textContent = scData.note;
  } else {
    noteEl.hidden = true;
  }

  const inningsCards = scData?.inningsCards || [];
  const innSwitch = el('world-innings-switch');
  if (inningsCards.length > 1) {
    innSwitch.hidden = false;
    innSwitch.innerHTML = inningsCards
      .map(
        (inn, idx) =>
          `<button type="button" class="seg-btn ${idx === state.selectedWorldInningsIdx ? 'active' : ''}" data-world-inn="${idx}">${escapeHtml(
            inn.battingTeam
          )}</button>`
      )
      .join('');
  } else {
    innSwitch.hidden = true;
  }

  const splitGrid = el('world-split-grid');
  if (state.worldScorecardLoading && !scData) {
    splitGrid.innerHTML = '<div class="world-section-card"><p class="muted small">Loading Batting &amp; Bowling sections...</p></div>';
    return;
  }

  const safeIdx = Math.min(state.selectedWorldInningsIdx, Math.max(0, inningsCards.length - 1));
  const inn = inningsCards[safeIdx] || {
    battingTeam: teams[0],
    bowlingTeam: teams[1],
    totalRuns: scoreA?.runs ?? 0,
    totalWickets: scoreA?.wickets ?? null,
    oversDisplay: scoreA?.overs ?? null,
    runRate: null,
    rawScore: scoreA ? formatRealScoreText(scoreA) : null,
    batting: Boolean(scoreA?.batting),
    battingCard: [],
    bowlingCard: [],
  };

  const crrLabel = inn.runRate !== null && inn.runRate !== undefined
    ? `CRR ${inn.runRate.toFixed(2)}`
    : inn.oversDisplay
      ? `${inn.oversDisplay} ov`
      : 'Summary Feed';
  const totalScoreLabel =
    inn.rawScore ||
    `${inn.totalRuns}${inn.totalWickets !== null && inn.totalWickets !== undefined ? `/${inn.totalWickets}` : ''}${
      inn.batting ? ' *' : ''
    }`;

  const hasBatters = Array.isArray(inn.battingCard) && inn.battingCard.length > 0;
  const hasBowlers = Array.isArray(inn.bowlingCard) && inn.bowlingCard.length > 0;
  const wktsFallen =
    inn.totalWickets !== null && inn.totalWickets !== undefined ? inn.totalWickets : null;
  const wktsLeft = wktsFallen !== null ? Math.max(0, 10 - wktsFallen) : null;

  const battingContentHtml = hasBatters
    ? `<div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Batter</th>
              <th class="num" title="Runs">R</th>
              <th class="num" title="Balls faced">B</th>
              <th class="num" title="Fours">4s</th>
              <th class="num" title="Sixes">6s</th>
              <th class="num" title="Strike Rate">SR</th>
            </tr>
          </thead>
          <tbody>
            ${inn.battingCard
              .map(
                (bat) => `
              <tr>
                <td>
                  <strong>${escapeHtml(bat.name)}${bat.onStrike ? '<span class="text-emerald">*</span>' : ''}</strong>
                  <div class="muted" style="font-size:0.7rem">${escapeHtml(bat.dismissal)}</div>
                </td>
                <td class="num"><strong>${bat.runs}</strong></td>
                <td class="num">${bat.balls}</td>
                <td class="num">${bat.fours}</td>
                <td class="num">${bat.sixes}</td>
                <td class="num">${Number(bat.strikeRate || 0).toFixed(1)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : `<div class="world-stats-mini">
        <div class="mini-stat-tile">
          <span class="stat-label">Runs Scored</span>
          <strong class="mono">${match.matchStarted ? inn.totalRuns : 'Scheduled'}</strong>
        </div>
        <div class="mini-stat-tile">
          <span class="stat-label">Wickets Lost</span>
          <strong class="mono">${wktsFallen !== null ? wktsFallen : '—'}</strong>
        </div>
        <div class="mini-stat-tile">
          <span class="stat-label">Wickets Left</span>
          <strong class="mono text-emerald">${wktsLeft !== null ? wktsLeft : '—'}</strong>
        </div>
        <div class="mini-stat-tile">
          <span class="stat-label">Innings Status</span>
          <strong>${inn.batting ? 'Batting Now' : match.matchStarted ? 'Recorded' : 'Upcoming'}</strong>
        </div>
      </div>
      <p class="muted" style="font-size:0.74rem;margin-top:10px">
        Individual batter names, balls faced (B), 4s, 6s &amp; Strike Rate (SR) are not published in ESPNCricinfo's public RSS summary — connect Roanuz or CricketData key to populate them live.
      </p>`;

  const bowlingContentHtml = hasBowlers
    ? `<div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Bowler</th>
              <th class="num" title="Overs">O</th>
              <th class="num" title="Maidens">M</th>
              <th class="num" title="Runs conceded">R</th>
              <th class="num" title="Wickets">W</th>
              <th class="num" title="Economy Rate">Econ</th>
            </tr>
          </thead>
          <tbody>
            ${inn.bowlingCard
              .map(
                (bw) => `
              <tr>
                <td><strong>${escapeHtml(bw.name)}</strong></td>
                <td class="num">${escapeHtml(bw.overs)}</td>
                <td class="num">${bw.maidens}</td>
                <td class="num">${bw.runs}</td>
                <td class="num text-emerald"><strong>${bw.wickets}</strong></td>
                <td class="num">${Number(bw.economy || 0).toFixed(2)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : `<div class="world-stats-mini">
        <div class="mini-stat-tile">
          <span class="stat-label">Wickets Taken</span>
          <strong class="mono text-emerald">${wktsFallen !== null ? `${wktsFallen} / 10` : '—'}</strong>
        </div>
        <div class="mini-stat-tile">
          <span class="stat-label">Runs Conceded</span>
          <strong class="mono">${match.matchStarted ? inn.totalRuns : '—'}</strong>
        </div>
      </div>
      ${buildWicketDots(inn.totalWickets)}
      <p class="muted" style="font-size:0.74rem;margin-top:10px">
        Bowler names, overs (O), maidens (M), economy (Econ) &amp; over-by-over splits unlock automatically when a commercial scorecard key is configured.
      </p>`;

  splitGrid.innerHTML = `
    <section class="world-section-card" aria-label="Batting Section">
      <div class="world-section-head">
        <div>
          <span class="badge-emerald">BATTING SECTION</span>
          <div class="team-head-flex" style="margin-top:6px">
            ${buildTeamEmblemMarkup(inn.battingTeam, '', true)}
            <h3>${escapeHtml(inn.battingTeam)}</h3>
          </div>
        </div>
        <div class="world-section-score">
          <strong class="mono">${escapeHtml(totalScoreLabel)}</strong>
          <span class="mono muted small">${escapeHtml(crrLabel)}</span>
        </div>
      </div>
      ${battingContentHtml}
      ${
        inn.extras
          ? `<p class="muted small extras-line">Extras: ${inn.extras.total ?? 0} (wd ${inn.extras.wides ?? 0}, nb ${inn.extras.noBalls ?? 0}, b ${inn.extras.byes ?? 0}, lb ${inn.extras.legByes ?? 0})</p>`
          : ''
      }
    </section>

    <section class="world-section-card" aria-label="Bowling Section">
      <div class="world-section-head">
        <div>
          <span class="badge-amber">BOWLING SECTION</span>
          <div class="team-head-flex" style="margin-top:6px">
            ${buildTeamEmblemMarkup(inn.bowlingTeam, '', true)}
            <h3>${escapeHtml(inn.bowlingTeam)}</h3>
          </div>
        </div>
        <div class="world-section-score">
          <strong class="mono text-emerald">${
            wktsFallen !== null ? `${wktsFallen}/10 wkts` : 'Bowling'
          }</strong>
          <span class="mono muted small">${match.matchStarted ? `${inn.totalRuns} runs conceded` : 'Upcoming'}</span>
        </div>
      </div>
      ${bowlingContentHtml}
    </section>`;

  const runsA = scoreA && Number.isFinite(scoreA.runs) ? scoreA.runs : 0;
  const runsB = scoreB && Number.isFinite(scoreB.runs) ? scoreB.runs : 0;
  const maxRuns = Math.max(1, runsA, runsB);
  const updates =
    Array.isArray(match.history) && match.history.length > 0
      ? match.history
      : [{ at: state.realCachedAt || new Date().toISOString(), summary: match.headline || match.name, status: match.status }];

  const poll = match.poll || { teamA: 0, teamB: 0, draw: 0 };
  const totalVotes = poll.teamA + poll.teamB + poll.draw;
  const pct = (n) => (totalVotes > 0 ? Math.round((n / totalVotes) * 100) : 0);
  const myChoice = state.votedWorldMatches[match.id];

  el('world-centre-extras').innerHTML = `
    <div class="world-section-card">
      <div class="card-head">
        <h3>Runs Comparison &amp; Updates</h3>
        <span class="muted small">Live feed log</span>
      </div>
      ${
        scoreA || scoreB
          ? `<div style="margin-bottom:12px">
              <div class="compare-row">
                <span class="small">${escapeHtml(teams[0])}</span>
                <div class="compare-track"><div class="compare-fill" style="width:${Math.round((runsA / maxRuns) * 100)}%"></div></div>
                <strong class="mono small">${runsA}</strong>
              </div>
              <div class="compare-row">
                <span class="small">${escapeHtml(teams[1])}</span>
                <div class="compare-track"><div class="compare-fill compare-fill-alt" style="width:${Math.round((runsB / maxRuns) * 100)}%"></div></div>
                <strong class="mono small">${runsB}</strong>
              </div>
            </div>`
          : ''
      }
      <div class="world-updates-list">
        ${updates
          .slice(0, 6)
          .map(
            (u) => `
          <div class="world-update-item">
            <span class="mono muted small">${escapeHtml(
              new Date(u.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            )}</span>
            <div>
              <strong style="font-size:0.81rem">${escapeHtml(u.summary)}</strong>
              <p class="text-emerald small">${escapeHtml(u.status || '')}</p>
            </div>
          </div>`
          )
          .join('')}
      </div>
    </div>

    <div class="world-section-card">
      <div class="card-head">
        <h3>Fan Poll · Who Wins?</h3>
        <span class="muted small mono">${totalVotes} vote${totalVotes === 1 ? '' : 's'}</span>
      </div>
      ${
        !state.user
          ? '<p class="muted small" style="margin-bottom:8px">Guest Preview: Sign in as a Fan to cast a vote.</p>'
          : ''
      }
      <div class="poll-options">
        ${[
          { key: 'teamA', label: teams[0], votes: poll.teamA },
          { key: 'teamB', label: teams[1], votes: poll.teamB },
          { key: 'draw', label: 'Draw / Tie', votes: poll.draw },
        ]
          .map(
            (opt) => `
          <button type="button" class="poll-vote-btn ${myChoice === opt.key ? 'voted' : ''} ${
              !state.user ? 'poll-locked' : ''
            }" data-poll-choice="${opt.key}">
            <div class="poll-btn-top">
              <strong>${escapeHtml(opt.label)}</strong>
              <span class="mono small">${pct(opt.votes)}% (${opt.votes})</span>
            </div>
            <div class="compare-track"><div class="compare-fill" style="width:${pct(opt.votes)}%"></div></div>
          </button>`
          )
          .join('')}
      </div>
    </div>`;
}

async function openWorldScorecard(matchId, scrollIntoView = true) {
  state.selectedWorldMatchId = matchId;
  state.worldScorecardLoading = true;
  const targetMatch = state.realMatches.find((m) => m.id === matchId);
  const activeIdx = targetMatch?.score?.findIndex((s) => s.batting);
  state.selectedWorldInningsIdx = activeIdx >= 0 ? activeIdx : 0;

  renderLiveStrip();
  renderRealMatches();
  renderSelectedWorldCentre();

  if (scrollIntoView) {
    el('selected-world-centre')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  try {
    const res = await apiFetch(`/api/live-matches/${encodeURIComponent(matchId)}/scorecard`);
    if (state.selectedWorldMatchId === matchId) {
      state.worldScorecardData = res;
      const batIdx = res.inningsCards?.findIndex((c) => c.batting);
      if (batIdx >= 0) state.selectedWorldInningsIdx = batIdx;
    }
  } catch {
    if (state.selectedWorldMatchId === matchId) {
      state.worldScorecardData = null;
    }
  } finally {
    if (state.selectedWorldMatchId === matchId) {
      state.worldScorecardLoading = false;
      renderSelectedWorldCentre();
    }
  }
}

function closeWorldScorecard() {
  state.selectedWorldMatchId = null;
  state.worldScorecardData = null;
  renderLiveStrip();
  renderRealMatches();
  renderSelectedWorldCentre();
}

function renderRealMatches() {
  renderLiveStrip();

  const pill = el('real-count-pill');
  const liveCount = state.realMatches.filter((m) => m.matchStarted && !m.matchEnded).length;
  pill.hidden = state.realMatches.length === 0;
  pill.textContent = String(liveCount > 0 ? liveCount : state.realMatches.length);

  if (state.realCachedAt) {
    const timeStr = new Date(state.realCachedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const sourceLabel =
      state.realProvider === 'roanuz'
        ? 'Roanuz Cricket API'
        : state.realProvider === 'cricketdata'
          ? 'CricketData API'
          : 'ESPNCricinfo Live RSS';
    el('real-cache-info').textContent = `${sourceLabel} · Synced at ${timeStr} · Auto-checks every 15s`;
  }

  const noteEl = el('real-note');
  if (noteEl) {
    if (state.realNote) {
      noteEl.hidden = false;
      noteEl.textContent = state.realNote;
    } else {
      noteEl.hidden = true;
    }
  }

  const errEl = el('real-error');
  if (state.realError) {
    errEl.hidden = false;
    errEl.textContent = state.realError;
  } else {
    errEl.hidden = true;
  }

  const filtered = state.realMatches.filter((m) => {
    if (state.realFilter === 'live') return m.matchStarted && !m.matchEnded;
    if (state.realFilter === 'upcoming') return !m.matchStarted;
    return true;
  });

  const container = el('real-matches-list');
  if (filtered.length === 0) {
    container.innerHTML = `<p class="muted small" style="text-align:center;padding:24px">${
      state.realFilter === 'live'
        ? 'No matches currently in live play.'
        : state.realFilter === 'upcoming'
          ? 'No upcoming fixtures listed.'
          : 'No live matches returned right now.'
    }</p>`;
    return;
  }

  container.innerHTML = filtered
    .slice(0, 40)
    .map((m) => {
      const isLive = m.matchStarted && !m.matchEnded;
      const badge = isLive
        ? '<span class="status-pill status-live">LIVE</span>'
        : m.matchEnded
          ? '<span class="badge-emerald">RESULT</span>'
          : '<span class="badge-amber">UPCOMING</span>';

      const scoreLines =
        m.score && m.score.length > 0
          ? m.score
              .map(
                (s) => `
              <div class="real-score-line">
                <span>${escapeHtml(s.inning)}</span>
                <strong class="mono">${formatRealScoreText(s)}</strong>
              </div>`
              )
              .join('')
          : `<div class="muted small">${escapeHtml(m.teams.join(' vs '))}</div>`;

      return `
        <article class="real-match-card clickable-card ${m.id === state.selectedWorldMatchId ? 'selected-world-card' : ''}" data-open-world-id="${escapeHtml(m.id)}" tabindex="0" role="button" aria-label="View Batting and Bowling scorecard for ${escapeHtml(m.name)}">
          <div class="real-match-top">
            <strong style="font-size:0.84rem">${escapeHtml(m.name)}</strong>
            ${badge}
          </div>
          <div class="real-score-rows">${scoreLines}</div>
          <div class="real-match-foot">
            <p class="text-emerald small" style="font-weight:600">${escapeHtml(m.status)}</p>
            <span class="strip-open-chip">Scorecard ↓</span>
          </div>
          <p class="muted" style="font-size:0.72rem;margin-top:4px">${escapeHtml(m.matchType)} · ${escapeHtml(m.venue)}</p>
        </article>`;
    })
    .join('');
}

async function loadRealMatches(force = false) {
  try {
    const res = await apiFetch(`/api/live-matches${force ? '?refresh=1' : ''}`);
    state.realConfigured = Boolean(res.configured);
    state.realProvider = res.provider || null;
    state.realMatches = Array.isArray(res.matches) ? res.matches : [];
    state.realCachedAt = res.cachedAt || null;
    state.realError = res.error || null;
    state.realNote = res.note || null;
    renderRealMatches();
    if (state.selectedWorldMatchId) {
      await openWorldScorecard(state.selectedWorldMatchId, false);
    } else {
      renderSelectedWorldCentre();
    }
  } catch (err) {
    state.realError = err.message || 'Unable to load real matches';
    renderRealMatches();
  }
}

// ---------- Rendering ----------

function setWsStatus(status) {
  const badge = el('ws-badge');
  badge.className = 'status-pill';
  if (status === 'live') {
    badge.classList.add('status-live');
    badge.textContent = 'LIVE';
  } else if (status === 'catching_up') {
    badge.classList.add('status-connecting');
    badge.textContent = 'CATCHING UP';
  } else if (status === 'offline' || status === 'dropped') {
    badge.classList.add('status-offline');
    badge.textContent = status === 'dropped' ? 'DROPPED' : 'OFFLINE';
  } else {
    badge.classList.add('status-connecting');
    badge.textContent = 'RECONNECTING';
  }
  el('offline-banner').hidden = navigator.onLine && !state.simulatedDrop;
}

function renderAuthHeader() {
  const userBadge = el('user-badge');
  const openBtn = el('open-auth-btn');
  const adminPanel = el('admin-panel');
  const chatInput = el('chat-input');
  const brandPill = el('brand-user-pill');
  const guestBanner = el('guest-preview-banner');
  const predictLock = el('predict-guest-lock');
  const askLock = el('ask-lock-banner');
  const chatLock = el('chat-lock-banner');
  const isAuthed = Boolean(state.user);

  if (isAuthed) {
    userBadge.hidden = false;
    openBtn.hidden = true;
    el('user-name').textContent = state.user.name;
    el('user-role').textContent = state.user.role;
    if (brandPill) {
      brandPill.textContent = `Welcome, ${state.user.name} (${state.user.role.toUpperCase()})`;
      brandPill.classList.add('authed');
    }
    if (guestBanner) guestBanner.hidden = true;
    adminPanel.hidden = state.user.role !== 'admin';
    chatInput.disabled = false;
    chatInput.placeholder = 'Say something about the match...';
    el('chat-send-btn').textContent = 'Send';
  } else {
    userBadge.hidden = true;
    openBtn.hidden = false;
    if (brandPill) {
      brandPill.textContent = 'Guest Preview';
      brandPill.classList.remove('authed');
    }
    if (guestBanner) guestBanner.hidden = false;
    adminPanel.hidden = true;
    chatInput.disabled = true;
    chatInput.placeholder = 'Log in to join Live Fan Chat...';
    el('chat-send-btn').textContent = 'Log in';
  }

  document.querySelectorAll('[data-lock-badge]').forEach((badge) => {
    badge.hidden = isAuthed;
  });

  if (predictLock) predictLock.hidden = isAuthed;
  if (el('leaders-lock-banner')) el('leaders-lock-banner').hidden = isAuthed;
  if (askLock) askLock.hidden = isAuthed;
  if (chatLock) chatLock.hidden = isAuthed;

  el('ask-input').disabled = !isAuthed;
  el('ask-input').placeholder = isAuthed
    ? 'Ask: Who is the top scorer?'
    : 'Log in to ask AI Match Analyst...';
  el('ask-submit-btn').textContent = isAuthed ? 'Ask' : 'Log in';
  el('voice-mic-btn').disabled = !isAuthed;
  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.disabled = !isAuthed;
  });
  document.querySelectorAll('.bucket-btn').forEach((btn) => {
    btn.disabled = !isAuthed;
  });
  el('time-slider').disabled = !isAuthed;
  el('drop-network-btn').disabled = !isAuthed;
  if (!isAuthed && el('proof-status-text')) {
    el('proof-status-text').textContent = 'Log in required to simulate network drop & replay.';
  } else if (isAuthed && !state.simulatedDrop && el('proof-status-text')) {
    el('proof-status-text').textContent = 'Connected to live WebSocket stream.';
  }
}

function renderMatchSelector() {
  const select = el('match-select');
  select.innerHTML = state.matches
    .map((m) => {
      const tag = m.id === 'demo' ? 'Auto Live Studio · 2s/ball' : 'Manual Match Room';
      return `<option value="${escapeHtml(m.id)}" ${m.id === state.matchId ? 'selected' : ''}>${escapeHtml(
        m.teamAShort
      )} vs ${escapeHtml(m.teamBShort)} (${escapeHtml(m.format)} · ${tag})</option>`;
    })
    .join('');
}

function ballClass(b) {
  if (b.isWicket) return 'wicket';
  if (b.runsBat === 6) return 'six';
  if (b.runsBat === 4) return 'four';
  if (b.extraType !== 'none') return 'extra';
  return '';
}

function ballShort(b) {
  if (b.isWicket) return 'W';
  if (b.extraType === 'wide') return b.extras > 1 ? `${b.extras}Wd` : 'Wd';
  if (b.extraType === 'noball') return b.runsBat > 0 ? `${b.runsBat}Nb` : 'Nb';
  if (b.extraType === 'bye') return `${b.extras}B`;
  if (b.extraType === 'legbye') return `${b.extras}Lb`;
  return String(b.runsBat);
}

function renderTimeMachine() {
  const slider = el('time-slider');
  const liveBtn = el('tm-live-btn');
  const statusEl = el('tm-status');
  const maxIdx = Math.max(0, state.balls.length - 1);

  slider.max = String(maxIdx);
  if (state.rewindIndex === null) {
    slider.value = String(maxIdx);
    liveBtn.hidden = true;
    statusEl.textContent = state.balls.length > 0 ? `Live (Ball ${state.balls[maxIdx].seq})` : 'Live';
  } else {
    const idx = Math.max(0, Math.min(maxIdx, state.rewindIndex));
    slider.value = String(idx);
    liveBtn.hidden = false;
    const b = state.balls[idx];
    statusEl.textContent = b ? `Viewing Ball ${b.seq} (${b.oversDisplay} ov)` : 'Replaying';
  }
}

function buildOverProgression(innBalls) {
  const ordered = [...innBalls].sort((a, b) => a.seq - b.seq);
  const byOver = new Map();
  let legalSeen = 0;
  let cumRuns = 0;
  let cumWickets = 0;

  for (const b of ordered) {
    const overNum = Math.floor(legalSeen / 6) + 1;
    if (!byOver.has(overNum)) {
      byOver.set(overNum, {
        over: overNum,
        runs: 0,
        wickets: 0,
        cumRuns,
        cumWickets,
      });
    }
    const entry = byOver.get(overNum);
    entry.runs += b.runs;
    cumRuns += b.runs;
    entry.cumRuns = cumRuns;
    if (b.isWicket) {
      entry.wickets += 1;
      cumWickets += 1;
    }
    entry.cumWickets = cumWickets;
    if (b.legal) legalSeen += 1;
  }

  return Array.from(byOver.values());
}

function buildSmoothCurvePath(pts) {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function renderAnalyticsVisuals(match, sb, active) {
  const projTilesEl = el('projection-tiles');
  const projPillEl = el('proj-overs-pill');
  const projFootEl = el('proj-foot-note');
  const chartEl = el('match-analytics-chart');
  const legendEl = el('chart-legend');
  if (!projTilesEl || !chartEl) return;

  const displayedBalls =
    state.rewindIndex === null ? state.balls : state.balls.slice(0, state.rewindIndex + 1);
  const activeBalls = displayedBalls.filter((b) => b.innings === sb.currentInnings);
  const inn1Balls = displayedBalls.filter((b) => b.innings === 1);
  const inn2Balls = displayedBalls.filter((b) => b.innings === 2);

  if (projPillEl) {
    projPillEl.textContent = `${sb.oversPerInnings} OV · ${match.format}`;
  }

  const maxBalls = sb.oversPerInnings * 6;
  const remBalls = Math.max(0, maxBalls - active.legalBalls);
  const crr = Number(active.runRate || 0);
  const projAtCrr = active.legalBalls > 0 ? Math.round(active.runs + crr * (remBalls / 6)) : active.runs;
  const projAccel =
    active.legalBalls > 0 ? Math.round(active.runs + (crr + 1.5) * (remBalls / 6)) : active.runs;

  const boundaryHits = activeBalls.filter((b) => b.runsBat === 4 || b.runsBat === 6).length;
  const boundaryRuns = activeBalls.reduce(
    (sum, b) => sum + (b.runsBat === 4 || b.runsBat === 6 ? b.runsBat : 0),
    0
  );
  const boundaryPct = active.runs > 0 ? Math.round((boundaryRuns / active.runs) * 100) : 0;
  const dotBalls = activeBalls.filter((b) => b.runs === 0 && b.extraType === 'none' && !b.isWicket).length;

  const secondTile =
    sb.currentInnings === 2 && sb.requiredRunRate !== null && sb.status !== 'completed'
      ? `<div class="proj-tile">
          <span class="stat-label">Required RR</span>
          <strong class="mono text-amber">${sb.requiredRunRate.toFixed(2)}</strong>
          <span class="muted" style="font-size:0.7rem">Target ${sb.target}</span>
        </div>`
      : remBalls > 0 && active.legalBalls > 0
        ? `<div class="proj-tile">
            <span class="stat-label">+1.5 RPO Surge</span>
            <strong class="mono text-amber">${projAccel}</strong>
            <span class="muted" style="font-size:0.7rem">@ ${(crr + 1.5).toFixed(2)} RPO</span>
          </div>`
        : `<div class="proj-tile">
            <span class="stat-label">Dot Balls</span>
            <strong class="mono">${dotBalls}</strong>
            <span class="muted" style="font-size:0.7rem">Innings ${sb.currentInnings}</span>
          </div>`;

  projTilesEl.innerHTML = `
    <div class="proj-tile proj-highlight">
      <span class="stat-label">${remBalls === 0 ? 'Innings Total' : 'Proj. @ CRR'}</span>
      <strong class="mono">${projAtCrr}</strong>
      <span class="muted" style="font-size:0.7rem">${crr.toFixed(2)} RPO</span>
    </div>
    ${secondTile}
    <div class="proj-tile">
      <span class="stat-label">Boundary Share</span>
      <strong class="mono text-purple">${boundaryPct}%</strong>
      <span class="muted" style="font-size:0.7rem">${boundaryHits} hits · ${boundaryRuns}r</span>
    </div>
  `;

  if (projFootEl) {
    projFootEl.textContent = `${active.battingTeam}: ${activeBalls.length} deliveries recorded (${active.legalBalls}/${maxBalls} legal balls) · Extras ${active.extras.total}.`;
  }

  const seriesPrimary = buildOverProgression(sb.currentInnings === 2 ? inn2Balls : inn1Balls);
  const seriesCompare = sb.currentInnings === 2 ? buildOverProgression(inn1Balls) : [];

  if (legendEl) {
    legendEl.textContent =
      sb.currentInnings === 2
        ? `${match.teamBShort} (Solid) vs ${match.teamAShort} (Dashed)`
        : `${active.battingTeam} Over-by-Over Cumulative`;
  }

  if (seriesPrimary.length === 0) {
    chartEl.innerHTML =
      '<span class="muted small">Waiting for delivery telemetry — live progression curve populates on the opening ball.</span>';
    return;
  }

  const width = 520;
  const height = 165;
  const padL = 34;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxOvers = Math.max(sb.oversPerInnings, seriesPrimary.length, seriesCompare.length, 2);
  const allCum = [...seriesPrimary, ...seriesCompare].map((d) => d.cumRuns);
  const maxRuns = Math.max(24, Math.ceil((Math.max(...allCum, 10) + 4) / 10) * 10);

  const toX = (over) => padL + (over / maxOvers) * plotW;
  const toY = (runsVal) => padT + plotH - (runsVal / maxRuns) * plotH;

  const ptsPrimary = [{ x: toX(0), y: toY(0), over: 0, runs: 0, cumRuns: 0, wickets: 0 }].concat(
    seriesPrimary.map((d) => ({ ...d, x: toX(d.over), y: toY(d.cumRuns) }))
  );
  const linePath = buildSmoothCurvePath(ptsPrimary);
  const lastPt = ptsPrimary[ptsPrimary.length - 1];
  const areaPath = `${linePath} L ${lastPt.x.toFixed(1)} ${toY(0).toFixed(1)} L ${ptsPrimary[0].x.toFixed(1)} ${toY(0).toFixed(1)} Z`;

  let compareSvg = '';
  if (seriesCompare.length > 0) {
    const ptsCompare = [{ x: toX(0), y: toY(0) }].concat(
      seriesCompare.map((d) => ({ x: toX(d.over), y: toY(d.cumRuns) }))
    );
    compareSvg = `<path d="${buildSmoothCurvePath(ptsCompare)}" fill="none" stroke="rgba(184, 179, 209, 0.45)" stroke-width="1.8" stroke-dasharray="5 4" />`;
  }

  const yTicks = [0, 0.5, 1].map((frac) => {
    const val = Math.round(maxRuns * frac);
    const y = toY(val);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${(width - padR).toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(184, 179, 209, 0.14)" stroke-width="1" />
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#9D96BD" font-size="10" font-family="Inter, sans-serif">${val}</text>`;
  });

  const barW = Math.max(8, Math.min(20, (plotW / maxOvers) * 0.42));
  const overBars = seriesPrimary
    .map((d) => {
      const barH = Math.max(2, (d.runs / maxRuns) * plotH);
      const bx = toX(d.over) - barW / 2;
      const by = toY(0) - barH;
      return `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="rgba(139, 92, 246, 0.22)"><title>Over ${d.over}: ${d.runs} run(s) · Cumulative ${d.cumRuns}/${d.cumWickets}</title></rect>`;
    })
    .join('');

  const xLabels = Array.from({ length: maxOvers }, (_, idx) => idx + 1)
    .filter((ov) => maxOvers <= 8 || ov === 1 || ov === maxOvers || ov % 4 === 0)
    .map(
      (ov) =>
        `<text x="${toX(ov).toFixed(1)}" y="${height - 6}" text-anchor="middle" fill="#9D96BD" font-size="10" font-family="Inter, sans-serif">Ov ${ov}</text>`
    )
    .join('');

  const dots = ptsPrimary
    .slice(1)
    .map((p) => {
      const fill = p.wickets > 0 ? '#EF4444' : '#818CF8';
      const stroke = p.wickets > 0 ? '#FFFFFF' : '#0B0F1A';
      return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.wickets > 0 ? 4.5 : 3.4}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"><title>Over ${p.over}: +${p.runs}r · Total ${p.cumRuns}/${p.cumWickets}${p.wickets > 0 ? ` · ${p.wickets}W` : ''}</title></circle>`;
    })
    .join('');

  chartEl.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Over-by-over cumulative score trajectory">
      <defs>
        <linearGradient id="corpLineGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#4F46E5" />
          <stop offset="100%" stop-color="#818CF8" />
        </linearGradient>
        <linearGradient id="corpAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#6366F1" stop-opacity="0.18" />
          <stop offset="100%" stop-color="#4F46E5" stop-opacity="0.0" />
        </linearGradient>
      </defs>
      ${yTicks.join('')}
      ${overBars}
      ${compareSvg}
      <path d="${areaPath}" fill="url(#corpAreaGrad)" />
      <path d="${linePath}" fill="none" stroke="url(#corpLineGrad)" stroke-width="2.5" stroke-linecap="round" />
      ${dots}
      ${xLabels}
    </svg>`;
}

function renderScoreboard() {
  const match = state.activeMatch;
  const sb = getDisplayedScoreboard();
  if (!match || !sb) return;

  const active = sb.activeInnings;

  const pausedNotice = el('paused-match-notice');
  if (pausedNotice) {
    pausedNotice.hidden = match.id === 'demo' || match.simulatorActive || state.balls.length > 0;
  }

  el('match-format-pill').textContent = `${match.format} · INNINGS ${sb.currentInnings}`;
  el('match-seq-label').textContent = `Live Ball ${sb.latestSeq} · Round ${sb.cycle}`;
  el('match-title-label').textContent = match.title;
  const teamAName = match.teamA || match.teamAShort;
  const teamBName = match.teamB || match.teamBShort;
  const crestAEl = el('crest-a-visual');
  const crestBEl = el('crest-b-visual');
  if (crestAEl && crestAEl.dataset.team !== teamAName) {
    crestAEl.dataset.team = teamAName;
    crestAEl.innerHTML = buildTeamEmblemMarkup(teamAName, match.teamAShort, false);
  }
  if (crestBEl && crestBEl.dataset.team !== teamBName) {
    crestBEl.dataset.team = teamBName;
    crestBEl.innerHTML = buildTeamEmblemMarkup(teamBName, match.teamBShort, false);
  }
  if (el('crest-a-name')) el('crest-a-name').textContent = teamAName;
  if (el('crest-b-name')) el('crest-b-name').textContent = teamBName;
  const batSlot = el('batting-crest-slot');
  if (batSlot && batSlot.dataset.team !== active.battingTeam) {
    batSlot.dataset.team = active.battingTeam;
    const activeShort = sb.currentInnings === 2 ? match.teamBShort : match.teamAShort;
    batSlot.innerHTML = buildTeamEmblemMarkup(active.battingTeam, activeShort, true);
  }
  el('batting-team-label').textContent = active.battingTeam;
  el('main-score').textContent = `${active.runs}/${active.wickets}`;
  el('main-overs').textContent = `${active.overs} / ${sb.oversPerInnings} ov`;
  el('crr-val').textContent = active.runRate.toFixed(2);

  el('sticky-score-text').textContent = `${active.battingTeam} ${active.runs}/${active.wickets} (${active.overs} ov)`;
  el('sticky-crr-text').textContent = `CRR ${active.runRate.toFixed(2)}${sb.target ? ` · Target ${sb.target}` : ''}`;

  if (sb.innings2 && sb.currentInnings === 2) {
    el('first-inn-subline').hidden = false;
    el('first-inn-subline').textContent = `${sb.innings1.battingTeam}: ${sb.innings1.runs}/${sb.innings1.wickets} (${sb.innings1.overs} ov)`;
  } else {
    el('first-inn-subline').hidden = true;
  }

  el('target-box').hidden = sb.target === null;
  if (sb.target !== null) el('target-val').textContent = String(sb.target);

  const showRrr = sb.requiredRunRate !== null && sb.status !== 'completed';
  el('rrr-box').hidden = !showRrr;
  if (showRrr) el('rrr-val').textContent = sb.requiredRunRate.toFixed(2);

  const resBanner = el('result-banner');
  if (sb.resultText) {
    resBanner.hidden = false;
    resBanner.textContent = sb.resultText;
  } else if (sb.requiredRuns !== null && sb.currentInnings === 2) {
    const remBalls = Math.max(0, sb.oversPerInnings * 6 - active.legalBalls);
    resBanner.hidden = false;
    resBanner.textContent = `${active.battingTeam} need ${sb.requiredRuns} run${
      sb.requiredRuns === 1 ? '' : 's'
    } from ${remBalls} ball${remBalls === 1 ? '' : 's'} remaining${
      showRrr ? ` · RRR ${sb.requiredRunRate.toFixed(2)}` : ''
    }`;
  } else {
    resBanner.hidden = true;
  }

  el('crease-batters').textContent = `${active.striker}* & ${active.nonStriker}`;
  el('crease-bowler').textContent = active.currentBowler;

  const recent12 = active.recentBalls.slice(-12);
  const pulseRuns = recent12.reduce((sum, b) => sum + b.runs, 0);
  const pulseWkts = recent12.reduce((sum, b) => sum + (b.isWicket ? 1 : 0), 0);
  el('momentum-summary').textContent = `Last ${recent12.length}: ${pulseRuns}r · ${pulseWkts}w`;

  el('recent-balls').innerHTML =
    recent12.length === 0
      ? '<span class="muted small">Waiting for first ball...</span>'
      : recent12
          .map(
            (b) =>
              `<span class="ball-pill mono ${ballClass(b)}" title="Seq #${b.seq} · Over ${escapeHtml(
                b.oversDisplay
              )}">${escapeHtml(ballShort(b))}</span>`
          )
          .join('');

  renderTimeMachine();
  renderAnalyticsVisuals(match, sb, active);

  el('admin-sim-status').textContent = match.simulatorActive ? 'RUNNING' : 'PAUSED';
  if (el('toggle-loop-label')) {
    el('toggle-loop-label').textContent = match.simulatorActive ? 'Pause Loop' : 'Start Loop';
  } else {
    el('toggle-loop-btn').textContent = match.simulatorActive ? 'Pause Loop' : 'Start Loop';
  }

  const innSwitch = el('innings-switch');
  innSwitch.hidden = !sb.innings2;
  if (sb.innings2) {
    const btns = innSwitch.querySelectorAll('.seg-btn');
    btns[0].textContent = `${match.teamAShort} (1st)`;
    btns[1].textContent = `${match.teamBShort} (2nd)`;
    btns.forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.inn) === state.selectedInningsTab)
    );
  }

  const shown =
    state.selectedInningsTab === 2 && sb.innings2 ? sb.innings2 : sb.innings1;

  el('batting-tbody').innerHTML = shown.battingCard
    .map(
      (bat) => `
      <tr>
        <td>
          <strong>${escapeHtml(bat.name)}${bat.onStrike ? '<span class="text-emerald">*</span>' : ''}</strong>
          <div class="muted" style="font-size:0.7rem">${
            bat.out ? escapeHtml(bat.dismissal) : 'not out'
          }</div>
        </td>
        <td class="num"><strong>${bat.runs}</strong></td>
        <td class="num">${bat.balls}</td>
        <td class="num">${bat.fours}</td>
        <td class="num">${bat.sixes}</td>
        <td class="num">${bat.strikeRate.toFixed(1)}</td>
      </tr>`
    )
    .join('');

  el('extras-line').textContent = `Extras: ${shown.extras.total} (wd ${shown.extras.wides}, nb ${shown.extras.noballs}, b ${shown.extras.byes}, lb ${shown.extras.legbyes})`;

  el('bowling-tbody').innerHTML =
    shown.bowlingCard.length === 0
      ? '<tr><td colspan="5" class="muted" style="text-align:center;padding:12px">No overs bowled yet</td></tr>'
      : shown.bowlingCard
          .map(
            (bw) => `
            <tr>
              <td><strong>${escapeHtml(bw.name)}</strong></td>
              <td class="num">${escapeHtml(bw.overs)}</td>
              <td class="num">${bw.runs}</td>
              <td class="num text-emerald"><strong>${bw.wickets}</strong></td>
              <td class="num">${bw.economy.toFixed(2)}</td>
            </tr>`
          )
          .join('');

  const summaryPill = el('summary-count-pill');
  summaryPill.hidden = state.summaries.length === 0;
  summaryPill.textContent = String(state.summaries.length);

  el('summaries-container').innerHTML =
    state.summaries.length === 0
      ? '<p class="muted small" style="text-align:center;padding:24px">AI innings summary will appear automatically with 3 highlights when an innings finishes.</p>'
      : state.summaries
          .map(
            (s) => `
            <div class="summary-card">
              <div class="card-head">
                <strong class="text-emerald">Innings ${s.innings} AI Summary · ${escapeHtml(s.battingTeam)}</strong>
                <span class="mono muted">${escapeHtml(s.scoreSummary)}</span>
              </div>
              <ul>${s.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
            </div>`
          )
          .join('');
}

function renderBallFeed() {
  const ordered = [...state.balls].sort((a, b) => b.seq - a.seq);
  el('ball-count-pill').textContent = String(state.balls.length);
  if (ordered.length === 0) {
    el('ball-feed').innerHTML =
      '<div class="muted small" style="text-align:center;padding:24px">Waiting for the opening delivery...</div>';
    return;
  }

  el('ball-feed').innerHTML = ordered
    .slice(0, 60)
    .map((b) => {
      const itemCls = [
        b.isWicket ? 'wicket' : b.runsBat >= 4 ? 'boundary' : '',
        state.highlightedSeq === b.seq ? 'highlighted' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `
        <article class="feed-item ${itemCls}" data-ball-seq="${b.seq}">
          <div class="feed-badge-col">
            <span class="ball-pill mono ${ballClass(b)}">${escapeHtml(ballShort(b))}</span>
            <span class="mono muted" style="font-size:0.7rem">${escapeHtml(b.oversDisplay)}</span>
          </div>
          <div class="feed-body">
            <div class="feed-meta">
              <span>${escapeHtml(b.bowler)} to ${escapeHtml(b.batsman)}</span>
              <span class="mono muted" style="font-size:0.7rem">Inn ${b.innings} · ${b.totalRuns}/${b.totalWickets} · #${b.seq}</span>
            </div>
            ${
              b.commentary
                ? `<p style="color:var(--text-secondary)">${escapeHtml(b.commentary)}</p>`
                : '<p class="commentary-pending">Generating AI commentary...</p>'
            }
          </div>
        </article>`;
    })
    .join('');
}

function renderPredictions() {
  const sb = state.scoreboard;
  if (!sb) return;
  const inn = sb.currentInnings;
  const over = sb.nextPredictableOver;
  const canPredict = sb.status !== 'completed' && over <= sb.oversPerInnings;
  const existing = state.predictions.find((p) => p.innings === inn && p.over === over);

  // Prediction countdown in legal balls until target over starts & locks
  const countdownEl = el('predict-countdown');
  const active = sb.activeInnings;
  const remInOver = active.legalBalls % 6 === 0 ? 0 : 6 - (active.legalBalls % 6);
  const ballsUntilLock =
    over === 1 && !sb.lockedOversInCurrentInnings.includes(1)
      ? 1
      : remInOver === 0
        ? 1
        : remInOver;

  if (!canPredict) {
    countdownEl.textContent = 'LOCKED';
  } else if (existing) {
    countdownEl.textContent = `LOCKED · ${ballsUntilLock} ball${ballsUntilLock === 1 ? '' : 's'} to start`;
  } else {
    countdownEl.textContent =
      ballsUntilLock === 1
        ? `Locks on next ball (Over ${over})`
        : `Locks in ${ballsUntilLock} balls`;
  }

  const controls = el('predict-controls');
  const lockedBox = el('predict-locked-box');

  if (!canPredict) {
    controls.hidden = true;
    lockedBox.hidden = false;
    lockedBox.innerHTML = `<strong>LOCKED:</strong> All overs in Innings ${inn} have started or completed.`;
  } else if (existing) {
    controls.hidden = true;
    lockedBox.hidden = false;
    lockedBox.innerHTML = `<strong>LOCKED</strong> · Inn ${inn}, Over ${over}: <strong class="mono">${escapeHtml(
      existing.bucket
    )} runs</strong> (${ballsUntilLock} ball${ballsUntilLock === 1 ? '' : 's'} until over begins)`;
  } else {
    controls.hidden = false;
    lockedBox.hidden = true;
    el('submit-predict-btn').textContent = state.user
      ? `Lock Prediction for Inn ${inn} · Over ${over}`
      : 'Sign in to Unlock Predictions';
  }

  const myWrap = el('my-predictions-wrap');
  if (state.predictions.length > 0) {
    myWrap.hidden = false;
    el('my-predictions-list').innerHTML = [...state.predictions]
      .reverse()
      .map(
        (p) => `
        <div class="stack-row">
          <span>Inn ${p.innings} · Ov ${p.over}: <strong class="mono">${escapeHtml(p.bucket)}</strong></span>
          <span class="mono ${p.scored ? 'text-emerald' : 'muted'}">${
            p.scored ? `Actual ${p.actualRuns} (${p.actualBucket}) · +${p.points} pts` : 'Pending'
          }</span>
        </div>`
      )
      .join('');
  } else {
    myWrap.hidden = true;
  }

  el('leaderboard-list').innerHTML = !state.user
    ? '<p class="muted small">Log in to view live standings and prediction scores.</p>'
    : state.leaderboard.length === 0
      ? '<p class="muted small">No predictions scored yet — predict an over to join!</p>'
      : state.leaderboard
          .slice(0, 10)
          .map(
            (e) => `
            <div class="stack-row">
              <span><strong class="mono text-amber">#${e.rank}</strong> ${escapeHtml(e.name)} <span class="muted">(${e.exactHits} exact)</span></span>
              <strong class="mono text-emerald">${e.points} pts</strong>
            </div>`
          )
          .join('');
}

function renderChat() {
  const box = el('chat-messages');
  if (!state.user) {
    box.innerHTML = '<div class="muted small" style="margin:auto">Log in as a Fan to view and join live fan chat.</div>';
    return;
  }
  if (state.chatMessages.length === 0) {
    box.innerHTML = '<div class="muted small" style="margin:auto">No messages yet — cheer for your team!</div>';
    return;
  }
  box.innerHTML = state.chatMessages
    .map((m) => {
      const time = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `
        <div class="chat-msg">
          <div class="chat-msg-head">
            <strong class="text-emerald">${escapeHtml(m.userName)}${
              m.userRole === 'admin' ? ' <span class="badge-amber">Referee</span>' : ''
            }</strong>
            <span class="muted">${escapeHtml(time)}</span>
          </div>
          <p>${escapeHtml(m.text)}</p>
        </div>`;
    })
    .join('');
  box.scrollTop = box.scrollHeight;
}

// ---------- Data & WebSocket ----------

async function loadMatchData(matchId) {
  el('loading-skeleton').hidden = false;
  el('app-content').hidden = true;
  el('global-error').hidden = true;

  try {
    const [matchesRes, detailRes, ballsRes] = await Promise.all([
      apiFetch('/api/matches'),
      apiFetch(`/api/matches/${encodeURIComponent(matchId)}`),
      apiFetch(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0`),
    ]);

    state.matches = matchesRes.matches;
    state.activeMatch = detailRes.match;
    state.scoreboard = detailRes.scoreboard;
    state.selectedInningsTab = detailRes.scoreboard.currentInnings === 2 ? 2 : 1;
    state.balls = ballsRes.balls.filter((b) => b.cycle === detailRes.match.currentCycle);
    state.summaries = detailRes.summaries || [];
    state.lastSeq = detailRes.scoreboard.latestSeq || 0;
    state.rewindIndex = null;

    if (state.user) {
      const [lbRes, chatRes, predRes] = await Promise.all([
        apiFetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
        apiFetch(`/api/matches/${encodeURIComponent(matchId)}/chat`),
        apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`),
      ]);
      state.leaderboard = lbRes.leaderboard || [];
      state.chatMessages = chatRes.messages || [];
      state.predictions = predRes.predictions || [];
    } else {
      state.leaderboard = [];
      state.chatMessages = [];
      state.predictions = [];
    }

    saveOfflineCache();
    renderMatchSelector();
    renderScoreboard();
    renderBallFeed();
    renderPredictions();
    renderChat();
    renderProofMode();

    el('loading-skeleton').hidden = true;
    el('app-content').hidden = false;
  } catch (err) {
    const cached = loadOfflineCache(matchId);
    if (cached) {
      state.activeMatch = cached.match;
      state.scoreboard = cached.scoreboard;
      state.balls = cached.balls || [];
      state.summaries = cached.summaries || [];
      if (state.matches.length === 0) state.matches = [cached.match];
      renderMatchSelector();
      renderScoreboard();
      renderBallFeed();
      renderPredictions();
      renderProofMode();
      el('loading-skeleton').hidden = true;
      el('app-content').hidden = false;
    } else {
      el('loading-skeleton').hidden = true;
      el('global-error').hidden = false;
      el('global-error-text').textContent = err.message || 'Failed to load match';
    }
  }
}

async function notifyWicketIfEnabled(ball) {
  if (!state.pushEnabled || !ball.isWicket) return;
  try {
    if ('serviceWorker' in navigator && Notification.permission === 'granted') {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(
        `WICKET! ${state.activeMatch?.teamAShort || ''} vs ${state.activeMatch?.teamBShort || ''}`,
        {
          body: `${ball.dismissedPlayer || ball.batsman} is OUT (${ball.wicketType || 'wicket'})! Score ${ball.totalRuns}/${ball.totalWickets} (${ball.oversDisplay} ov)`,
          icon: '/icon.svg',
          tag: `wicket-${ball.seq}`,
        }
      );
    }
  } catch {
    // Ignore notification error
  }
}

function connectWebSocket(isReconnect = false) {
  if (state.ws) {
    state.ws.onclose = null;
    state.ws.close();
  }
  if (state.simulatedDrop) {
    setWsStatus('dropped');
    return;
  }
  if (!navigator.onLine) {
    setWsStatus('offline');
    return;
  }

  setWsStatus('reconnecting');
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = getToken();
  const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
  const url = `${proto}//${location.host}/ws?matchId=${encodeURIComponent(state.matchId)}&since=${state.lastSeq}${tokenParam}`;
  const ws = new WebSocket(url);
  state.ws = ws;
  const reconnectingSince = state.lastSeq;
  state.replayedSeqs = [];

  ws.onopen = () => {
    state.reconnectAttempt = 0;
    if (isReconnect) {
      state.reconnectCount += 1;
      setWsStatus('catching_up');
      pushProofLog(`Reconnected from since=${reconnectingSince} — catching up...`);
    } else {
      setWsStatus('live');
    }
    renderProofMode();
  };

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(String(event.data));
      if (data.type === 'ball') {
        if (typeof data.seq === 'number' && data.seq > state.lastSeq) state.lastSeq = data.seq;
        if (data.createdAt) {
          state.deliveryDelayMs = Math.max(0, Date.now() - Date.parse(data.createdAt));
        }
        const prevInn = state.scoreboard?.currentInnings;
        state.scoreboard = data.scoreboard;
        if (prevInn !== data.scoreboard.currentInnings && state.rewindIndex === null) {
          state.selectedInningsTab = data.scoreboard.currentInnings === 2 ? 2 : 1;
        }
        if (!state.balls.some((b) => b.seq === data.seq)) {
          state.balls = [...state.balls.filter((b) => b.cycle === data.cycle), data];
        }
        if (isReconnect && state.replayedSeqs.length < 25) {
          state.replayedSeqs.push(data.seq);
        }
        saveOfflineCache();
        renderScoreboard();
        renderBallFeed();
        renderPredictions();
        renderProofMode();
        if (data.isWicket) void notifyWicketIfEnabled(data);
      } else if (data.type === 'commentary') {
        state.balls = state.balls.map((b) =>
          b.seq === data.seq ? { ...b, commentary: data.commentary } : b
        );
        renderBallFeed();
      } else if (data.type === 'snapshot') {
        setWsStatus('live');
        state.activeMatch = data.match;
        state.scoreboard = data.scoreboard;
        state.summaries = data.summaries || [];
        state.chatMessages = data.chat || [];
        if (typeof data.replayedCount === 'number' && data.replayedCount > 0) {
          state.lastReplayedCount = data.replayedCount;
          pushProofLog(
            `Replay complete: caught up ${data.replayedCount} missed ball(s) in order (${state.replayedSeqs
              .slice(0, data.replayedCount)
              .map((s) => `#${s}`)
              .join(', ')})`
          );
        }
        if (data.scoreboard?.latestSeq > state.lastSeq) {
          state.lastSeq = data.scoreboard.latestSeq;
        }
        saveOfflineCache();
        renderScoreboard();
        renderChat();
        renderProofMode();
      } else if (data.type === 'chat') {
        if (!state.chatMessages.some((m) => m.id === data.message.id)) {
          state.chatMessages = [...state.chatMessages, data.message].slice(-60);
          renderChat();
        }
      } else if (data.type === 'over_scored') {
        state.leaderboard = data.leaderboard || [];
        if (state.user) {
          apiFetch(`/api/matches/${encodeURIComponent(state.matchId)}/predictions`)
            .then((r) => {
              state.predictions = r.predictions || [];
              renderPredictions();
            })
            .catch(() => {});
        } else {
          renderPredictions();
        }
      } else if (data.type === 'innings_summary') {
        state.summaries = [
          ...state.summaries.filter(
            (s) => !(s.cycle === data.summary.cycle && s.innings === data.summary.innings)
          ),
          data.summary,
        ].sort((a, b) => a.innings - b.innings);
        renderScoreboard();
      } else if (data.type === 'match_reset') {
        state.activeMatch = data.match;
        state.scoreboard = data.scoreboard;
        state.balls = [];
        state.summaries = [];
        state.predictions = [];
        state.rewindIndex = null;
        state.selectedInningsTab = 1;
        renderScoreboard();
        renderBallFeed();
        renderPredictions();
      }
    } catch {
      // Ignore invalid frame
    }
  };

  ws.onclose = () => {
    if (state.simulatedDrop) {
      setWsStatus('dropped');
      return;
    }
    if (!navigator.onLine) {
      setWsStatus('offline');
      return;
    }
    setWsStatus('reconnecting');
    const delay = Math.min(5000, 600 * Math.pow(1.6, state.reconnectAttempt));
    state.reconnectAttempt += 1;
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = setTimeout(() => connectWebSocket(true), delay);
  };
}

function triggerSimulatedNetworkDrop() {
  if (state.simulatedDrop) return;
  state.simulatedDrop = true;
  if (state.ws) {
    state.ws.onclose = null;
    state.ws.close();
    state.ws = null;
  }
  setWsStatus('dropped');
  pushProofLog(`Dropped network manually at seq #${state.lastSeq}. Waiting 4.5s to accumulate missed balls...`);
  renderProofMode();

  clearTimeout(state.dropTimer);
  state.dropTimer = setTimeout(() => {
    restoreFromNetworkDrop();
  }, 4500);
}

function restoreFromNetworkDrop() {
  if (!state.simulatedDrop) return;
  clearTimeout(state.dropTimer);
  state.simulatedDrop = false;
  connectWebSocket(true);
  renderProofMode();
}

// ---------- UI Event Handlers ----------

const LOCK_MESSAGES = {
  predict: 'Unlock over-by-over run predictions and compete on the leaderboard.',
  leaders: 'Unlock live prediction standings and top fan rankings.',
  ask: 'Unlock AI Match Analyst Q&A with clickable ball-by-ball receipts.',
  chat: 'Unlock live AI-moderated fan chat for every delivery.',
  poll: 'Unlock live Fan Poll voting on world cricket matches.',
};

function openLockModal(feature = 'predict') {
  state.pendingFeature = feature;
  sessionStorage.setItem('krikbuzz_return_feature', feature);
  el('lock-modal-desc').textContent = LOCK_MESSAGES[feature] || 'Unlock all fan features on Krikbuzz Live.';
  el('lock-modal').hidden = false;
}

function closeLockModal() {
  el('lock-modal').hidden = true;
}

function returnToFeature(feature) {
  if (!feature) return;
  sessionStorage.removeItem('krikbuzz_return_feature');
  if (['predict', 'leaders', 'ask', 'chat'].includes(feature)) {
    switchMobileTab(feature);
    switchRightTab(feature);
    document.querySelector(`[data-rightpane="${feature}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } else if (feature === 'poll') {
    el('world-centre-extras')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function setAuthModalMode(nextMode, { clear = false } = {}) {
  state.authMode = nextMode === 'signup' || nextMode === 'admin' ? nextMode : 'login';
  const isSignup = state.authMode === 'signup';
  const isAdmin = state.authMode === 'admin';
  const showName = isSignup || isAdmin;

  if (clear) {
    el('auth-name').value = '';
    el('auth-email').value = '';
    el('auth-password').value = '';
  }

  el('tab-login').classList.toggle('active', state.authMode === 'login');
  el('tab-signup').classList.toggle('active', isSignup);
  el('auth-name-group').hidden = !showName;
  el('auth-name').required = showName;
  el('auth-name-label').textContent = isAdmin ? 'Admin Name' : 'Full Name';
  el('auth-name').placeholder = isAdmin ? 'Enter admin name' : 'Your full name';
  el('auth-password').minLength = isSignup ? 8 : 1;
  el('auth-password').placeholder = isSignup ? 'At least 8 characters' : 'Enter password';
  el('auth-pwd-hint').hidden = !isSignup;

  if (isAdmin) {
    el('auth-modal-title').textContent = 'Admin Sign In';
    el('auth-submit-btn').textContent = 'Sign in as Admin';
    el('modal-helper-link-wrap').hidden = false;
    el('modal-helper-link-btn').textContent = '← Back to Fan Log in';
    el('modal-helper-link-btn').dataset.targetMode = 'login';
  } else if (isSignup) {
    el('auth-modal-title').textContent = 'Create Fan Account';
    el('auth-submit-btn').textContent = 'Create account';
    el('modal-helper-link-wrap').hidden = false;
    el('modal-helper-link-btn').textContent = 'Already have an account? Log in →';
    el('modal-helper-link-btn').dataset.targetMode = 'login';
  } else {
    el('auth-modal-title').textContent = 'Log in to Krikbuzz Live';
    el('auth-submit-btn').textContent = 'Log in';
    el('modal-helper-link-wrap').hidden = true;
  }
  el('auth-error').hidden = true;
  if (el('modal-forgot-pwd-note')) el('modal-forgot-pwd-note').hidden = true;
}

function openAuthModal(nextMode = 'login') {
  setAuthModalMode(nextMode, { clear: nextMode === 'admin' });
  el('auth-modal').hidden = false;
}

function closeAuthModal() {
  el('auth-modal').hidden = true;
}

async function performAuth(email, password, name) {
  el('auth-error').hidden = true;
  if (state.authMode === 'signup' && password.length < 8) {
    el('auth-error').hidden = false;
    el('auth-error').textContent = 'Password must be at least 8 characters.';
    return;
  }
  if (state.authMode === 'admin' && !name) {
    el('auth-error').hidden = false;
    el('auth-error').textContent = 'Admin name, email, and password are required.';
    return;
  }
  try {
    const path = state.authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    const body =
      state.authMode === 'signup'
        ? { email, password, name }
        : state.authMode === 'admin'
          ? { name, email, password, adminOnly: true }
          : { email, password };
    const res = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
    setToken(res.token);
    sessionStorage.removeItem('krikbuzz_guest');
    state.user = res.user;
    renderAuthHeader();
    closeAuthModal();
    closeLockModal();
    await loadMatchData(state.matchId);
    connectWebSocket(false);
    renderSelectedWorldCentre();
    const targetFeature = state.pendingFeature || sessionStorage.getItem('krikbuzz_return_feature');
    state.pendingFeature = null;
    returnToFeature(targetFeature);
  } catch (err) {
    el('auth-error').hidden = false;
    const msg = err.message || 'Authentication failed';
    el('auth-error').textContent =
      state.authMode === 'login' && /invalid email or password/i.test(msg)
        ? `${msg}. New user? Click "Create account" above first.`
        : msg;
  }
}

async function askMatchQuestion(question) {
  if (!state.user) return openLockModal('ask');
  const q = question.trim();
  if (!q) return;
  el('ask-error').hidden = true;
  try {
    const res = await apiFetch(`/api/matches/${encodeURIComponent(state.matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: q }),
    });
    const list = el('ask-history');
    const item = document.createElement('div');
    item.className = `qa-item ${res.refused ? 'refused' : ''}`;

    const receipts = Array.isArray(res.receipts) ? res.receipts : [];
    const receiptsHtml =
      receipts.length > 0
        ? `<div class="receipt-row"><span class="receipt-label">Receipts:</span>${receipts
            .map(
              (r) =>
                `<button type="button" class="receipt-btn" data-jump-seq="${r.seq}" title="Jump to ball #${r.seq} (${escapeHtml(
                  r.label
                )})">#${r.seq} · ${escapeHtml(r.oversDisplay)}</button>`
            )
            .join('')}</div>`
        : '';

    item.innerHTML = `<strong>Q: ${escapeHtml(q)}</strong><p style="margin-top:4px;color:var(--text-secondary)">${escapeHtml(
      res.answer
    )}</p>${receiptsHtml}`;
    list.prepend(item);
    el('ask-input').value = '';

    if (state.speakAnswer && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.answer));
    }
  } catch (err) {
    el('ask-error').hidden = false;
    el('ask-error').textContent = err.message;
  }
}

function setupEventListeners() {
  el('theme-toggle-btn').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'sunset';
    applyTheme(current === 'light' ? 'sunset' : 'light');
  });

  document.querySelectorAll('.sidebar-link[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nav = btn.dataset.nav || '';
      if (nav === 'scoreboard') {
        syncSidebarActive('scoreboard');
        el('scoreboard-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      if (nav === 'analytics') {
        syncSidebarActive('analytics');
        el('analytics-visuals')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      if (nav.startsWith('left:')) {
        const leftTab = nav.slice(5);
        switchMobileTab('match');
        switchLeftTab(leftTab);
        document.querySelector('.workspace-grid')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      if (nav.startsWith('right:')) {
        const rightTab = nav.slice(6);
        if (!state.user) {
          openLockModal(rightTab);
          return;
        }
        switchMobileTab(rightTab);
        switchRightTab(rightTab);
        document.querySelector('.workspace-grid')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  });

  window.addEventListener('scroll', () => {
    const mini = el('sticky-mini-score');
    if (mini && !el('app-content').hidden) {
      mini.hidden = window.scrollY < 220;
    }
  });

  document.querySelectorAll('[data-lefttab]').forEach((btn) => {
    btn.addEventListener('click', () => switchLeftTab(btn.dataset.lefttab));
  });

  document.querySelectorAll('[data-righttab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.user) {
        openLockModal(btn.dataset.righttab);
        return;
      }
      switchRightTab(btn.dataset.righttab);
    });
  });

  document.querySelectorAll('.mobile-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mtab = btn.dataset.mtab;
      if (!state.user && mtab !== 'match') {
        openLockModal(mtab);
        return;
      }
      switchMobileTab(mtab);
    });
  });

  el('match-select').addEventListener('change', async (e) => {
    state.matchId = e.target.value;
    state.lastSeq = 0;
    state.rewindIndex = null;
    await loadMatchData(state.matchId);
    connectWebSocket(false);
  });

  el('retry-btn').addEventListener('click', () => void loadMatchData(state.matchId));

  el('innings-switch').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-inn]');
    if (!btn) return;
    state.selectedInningsTab = Number(btn.dataset.inn);
    renderScoreboard();
  });

  el('time-slider').addEventListener('input', (e) => {
    if (state.balls.length === 0) return;
    const val = Number(e.target.value);
    const maxIdx = state.balls.length - 1;
    state.rewindIndex = val >= maxIdx ? null : val;
    renderScoreboard();
  });

  el('tm-live-btn').addEventListener('click', () => {
    state.rewindIndex = null;
    renderScoreboard();
  });

  el('drop-network-btn').addEventListener('click', () => {
    if (!state.user) return openLockModal('predict');
    triggerSimulatedNetworkDrop();
  });
  el('banner-auth-btn')?.addEventListener('click', () => openAuthModal('login'));
  el('predict-unlock-btn')?.addEventListener('click', () => openLockModal('predict'));
  el('leaders-unlock-btn')?.addEventListener('click', () => openLockModal('leaders'));
  el('ask-unlock-btn')?.addEventListener('click', () => openLockModal('ask'));
  el('chat-unlock-btn')?.addEventListener('click', () => openLockModal('chat'));

  el('close-lock-modal-btn')?.addEventListener('click', closeLockModal);
  el('lock-notnow-btn')?.addEventListener('click', closeLockModal);
  el('lock-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'lock-modal') closeLockModal();
  });
  el('lock-login-btn')?.addEventListener('click', () => {
    const feature = state.pendingFeature || 'predict';
    sessionStorage.setItem('krikbuzz_return_feature', feature);
    window.location.href = `/login?mode=login&next=${encodeURIComponent(`/?feature=${feature}`)}`;
  });
  el('lock-signup-btn')?.addEventListener('click', () => {
    const feature = state.pendingFeature || 'predict';
    sessionStorage.setItem('krikbuzz_return_feature', feature);
    window.location.href = `/login?mode=signup&next=${encodeURIComponent(`/?feature=${feature}`)}`;
  });
  el('reconnect-now-btn').addEventListener('click', restoreFromNetworkDrop);
  el('refresh-real-btn').addEventListener('click', () => void loadRealMatches(true));
  el('strip-refresh-btn').addEventListener('click', () => void loadRealMatches(true));
  el('strip-view-all-btn').addEventListener('click', () => {
    switchMobileTab('match');
    switchLeftTab('real');
    document.querySelector('[data-lefttab="real"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  document.querySelectorAll('.real-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.realFilter = btn.dataset.rfilter || 'all';
      document.querySelectorAll('.real-filter-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderRealMatches();
    });
  });

  const handleCardOpen = (e) => {
    const card = e.target.closest('[data-open-world-id]');
    if (!card) return;
    void openWorldScorecard(card.dataset.openWorldId, true);
  };
  el('live-world-cards').addEventListener('click', handleCardOpen);
  el('real-matches-list').addEventListener('click', handleCardOpen);
  const handleCardKey = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('[data-open-world-id]');
    if (!card) return;
    e.preventDefault();
    void openWorldScorecard(card.dataset.openWorldId, true);
  };
  el('live-world-cards').addEventListener('keydown', handleCardKey);
  el('real-matches-list').addEventListener('keydown', handleCardKey);

  el('close-world-centre-btn')?.addEventListener('click', closeWorldScorecard);
  el('world-centre-refresh-btn')?.addEventListener('click', () => void loadRealMatches(true));
  el('world-innings-switch')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-world-inn]');
    if (!btn) return;
    state.selectedWorldInningsIdx = Number(btn.dataset.worldInn || 0);
    renderSelectedWorldCentre();
  });
  el('world-centre-extras')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-poll-choice]');
    if (!btn || !state.selectedWorldMatchId) return;
    if (!state.user) return openLockModal('poll');
    const choice = btn.dataset.pollChoice;
    try {
      const res = await apiFetch(
        `/api/live-matches/${encodeURIComponent(state.selectedWorldMatchId)}/vote`,
        {
          method: 'POST',
          body: JSON.stringify({ choice }),
        }
      );
      state.votedWorldMatches[state.selectedWorldMatchId] = choice;
      const target = state.realMatches.find((m) => m.id === state.selectedWorldMatchId);
      if (target && res.poll) target.poll = res.poll;
      if (state.worldScorecardData?.match && res.poll) state.worldScorecardData.match.poll = res.poll;
      renderSelectedWorldCentre();
    } catch {
      // Ignore vote error silently
    }
  });
  el('switch-auto-studio-btn')?.addEventListener('click', async () => {
    state.matchId = 'demo';
    el('match-select').value = 'demo';
    await loadMatchData('demo');
    connectWebSocket(true);
  });

  el('ask-history').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-jump-seq]');
    if (!btn) return;
    jumpToBall(Number(btn.dataset.jumpSeq));
  });

  document.querySelectorAll('.bucket-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedBucket = btn.dataset.bucket;
      document.querySelectorAll('.bucket-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  el('submit-predict-btn').addEventListener('click', async () => {
    if (!state.user) return openLockModal('predict');
    el('predict-error').hidden = true;
    try {
      const res = await apiFetch(
        `/api/matches/${encodeURIComponent(state.matchId)}/predictions`,
        {
          method: 'POST',
          body: JSON.stringify({
            innings: state.scoreboard.currentInnings,
            over: state.scoreboard.nextPredictableOver,
            bucket: state.selectedBucket,
          }),
        }
      );
      state.predictions = [...state.predictions, res.prediction];
      renderPredictions();
    } catch (err) {
      el('predict-error').hidden = false;
      el('predict-error').textContent = err.message;
    }
  });

  el('chat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return openLockModal('chat');
    const text = el('chat-input').value.trim();
    if (!text) return;
    el('chat-alert').hidden = true;
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(state.matchId)}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      el('chat-input').value = '';
    } catch (err) {
      el('chat-alert').hidden = false;
      el('chat-alert').textContent = err.message;
    }
  });

  el('ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state.user) return openLockModal('ask');
    void askMatchQuestion(el('ask-input').value);
  });

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => void askMatchQuestion(btn.textContent));
  });

  el('voice-tts-btn').addEventListener('click', () => {
    state.speakAnswer = !state.speakAnswer;
    el('voice-tts-btn').textContent = state.speakAnswer ? 'Voice On' : 'Voice Off';
  });

  const SpeechCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  el('voice-mic-btn').addEventListener('click', () => {
    if (!SpeechCtor) {
      el('ask-error').hidden = false;
      el('ask-error').textContent = 'Voice input is not supported in this browser.';
      return;
    }
    const rec = new SpeechCtor();
    rec.lang = 'en-IN';
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        el('ask-input').value = transcript;
        void askMatchQuestion(transcript);
      }
    };
    rec.onerror = () => {
      el('ask-error').hidden = false;
      el('ask-error').textContent = 'Voice capture failed or permission denied.';
    };
    rec.start();
  });

  el('admin-panel').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-sim]');
    if (!btn) return;
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(state.matchId)}/simulate`, {
        method: 'POST',
        body: btn.dataset.sim,
      });
      el('admin-feedback').hidden = false;
      el('admin-feedback').textContent = 'Triggered simulation step.';
    } catch (err) {
      el('admin-feedback').hidden = false;
      el('admin-feedback').textContent = err.message;
    }
  });

  el('toggle-loop-btn').addEventListener('click', async () => {
    const nextAction = state.activeMatch?.simulatorActive ? 'stop' : 'start';
    const res = await apiFetch(`/api/matches/${encodeURIComponent(state.matchId)}/simulate`, {
      method: 'POST',
      body: JSON.stringify({ action: nextAction }),
    });
    state.activeMatch = res.match;
    renderScoreboard();
  });

  el('close-auth-btn').addEventListener('click', closeAuthModal);
  el('logout-btn').addEventListener('click', () => {
    setToken(null);
    sessionStorage.removeItem('krikbuzz_guest');
    state.user = null;
    state.predictions = [];
    window.location.href = '/login';
  });

  el('tab-login').addEventListener('click', () => setAuthModalMode('login'));
  el('tab-signup').addEventListener('click', () => setAuthModalMode('signup'));
  el('modal-helper-link-btn')?.addEventListener('click', () => {
    setAuthModalMode(el('modal-helper-link-btn').dataset.targetMode || 'login', { clear: true });
  });

  el('auth-form').addEventListener('submit', (e) => {
    e.preventDefault();
    void performAuth(
      el('auth-email').value.trim(),
      el('auth-password').value,
      el('auth-name').value.trim()
    );
  });

  el('quick-fan-btn').addEventListener('click', () => {
    setAuthModalMode('signup', { clear: true });
    el('auth-name').focus();
  });

  el('quick-admin-btn').addEventListener('click', () => {
    setAuthModalMode('admin', { clear: true });
    el('auth-name').focus();
  });

  el('quick-analyst-btn')?.addEventListener('click', () => {
    setAuthModalMode('signup', { clear: true });
    el('auth-modal-title').textContent = 'Analyst & Fan Access';
    el('auth-name').focus();
  });

  el('quick-guest-btn')?.addEventListener('click', () => {
    closeAuthModal();
    sessionStorage.setItem('krikbuzz_guest', '1');
  });

  el('modal-forgot-pwd-btn')?.addEventListener('click', () => {
    const note = el('modal-forgot-pwd-note');
    if (note) note.hidden = !note.hidden;
  });

  el('toggle-modal-pwd-btn')?.addEventListener('click', () => {
    const input = el('auth-password');
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    el('toggle-modal-pwd-btn').textContent = hidden ? 'Hide' : 'Show';
    el('toggle-modal-pwd-btn').setAttribute('aria-label', hidden ? 'Hide password' : 'Show password');
  });

  if ('Notification' in window && 'serviceWorker' in navigator) {
    const pushBtn = el('push-btn');
    pushBtn.hidden = false;
    pushBtn.addEventListener('click', async () => {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return;
      state.pushEnabled = true;
      pushBtn.textContent = 'Wicket Alerts On';
      try {
        const reg = await navigator.serviceWorker.ready;
        const { publicKey } = await apiFetch('/api/push/vapid-public-key');
        if (publicKey && reg.pushManager) {
          const padding = '='.repeat((4 - (publicKey.length % 4)) % 4);
          const base64 = (publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
          const raw = atob(base64);
          const keyArr = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) keyArr[i] = raw.charCodeAt(i);
          const existing = await reg.pushManager.getSubscription();
          const sub =
            existing ||
            (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyArr }));
          await apiFetch('/api/push/subscribe', {
            method: 'POST',
            body: JSON.stringify({ matchId: state.matchId, subscription: sub.toJSON() }),
          });
        }
      } catch {
        // Local SW notifications still work while page is open
      }
    });
  }

  window.addEventListener('online', () => {
    state.reconnectAttempt = 0;
    el('offline-banner').hidden = true;
    connectWebSocket(true);
  });
  window.addEventListener('offline', () => {
    setWsStatus('offline');
    el('offline-banner').hidden = false;
  });
}

async function boot() {
  try {
    applyTheme(localStorage.getItem(THEME_KEY) || 'sunset');
  } catch {
    applyTheme('sunset');
  }

  const params = new URLSearchParams(window.location.search);
  if (params.has('guest')) {
    sessionStorage.setItem('krikbuzz_guest', '1');
  }
  const isGuest = sessionStorage.getItem('krikbuzz_guest') === '1';

  if (!getToken() && !isGuest) {
    window.location.replace('/login');
    return;
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  setupEventListeners();

  if (getToken()) {
    try {
      const res = await apiFetch('/api/auth/me');
      state.user = res.user;
    } catch {
      setToken(null);
      if (!isGuest) {
        window.location.replace('/login');
        return;
      }
    }
  }
  renderAuthHeader();

  await loadMatchData(state.matchId);
  const featureParam = params.get('feature');
  if (state.user && featureParam) {
    returnToFeature(featureParam);
    window.history.replaceState({}, '', '/');
  } else if (state.user && sessionStorage.getItem('krikbuzz_return_feature')) {
    returnToFeature(sessionStorage.getItem('krikbuzz_return_feature'));
  }
  void loadRealMatches(false);
  setInterval(() => {
    if (!document.hidden && navigator.onLine) {
      void loadRealMatches(false);
    }
  }, 15_000);
  connectWebSocket(false);
}

void boot();
