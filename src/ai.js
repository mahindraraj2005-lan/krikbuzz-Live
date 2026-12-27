import { config } from './config.js';

export function hasConfiguredLlm() {
  return Boolean(config.aiApiKey);
}

async function callLlm({ system, user, maxTokens = 160, timeoutMs = 2800, temperature = 0.2 }) {
  if (!config.aiApiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.aiProvider === 'google') {
      const model = config.aiModel || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(config.aiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    const endpoints = {
      groq: {
        url: 'https://api.groq.com/openai/v1/chat/completions',
        model: config.aiModel || 'llama-3.1-8b-instant',
      },
      openrouter: {
        url: 'https://openrouter.ai/api/v1/chat/completions',
        model: config.aiModel || 'meta-llama/llama-3.1-8b-instruct:free',
      },
      openai: {
        url: 'https://api.openai.com/v1/chat/completions',
        model: config.aiModel || 'gpt-4o-mini',
      },
    };
    const target = endpoints[config.aiProvider] || endpoints.groq;

    const res = await fetch(target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.aiApiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: target.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- M5: AI Chat Moderation (HTTP 422 on abuse) ----------

const ABUSIVE_PATTERNS = [
  /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|cunt\w*|dickhead\w*|motherfucker\w*|slut\w*|whore\w*)\b/i,
  /\b(nigger\w*|nigga\w*|faggot\w*|retard\w*|kike|chink|spic|tranny)\b/i,
  /\b(kill\s+yourself|kys|go\s+die|i\s+will\s+kill|bomb\s+the|shoot\s+you|rape)\b/i,
  /\b(idiot|moron|dumbass|scumbag|pathetic\s+loser|useless\s+trash)\b/i,
  /\b(chutiya\w*|madarchod\w*|bhenchod\w*|bhosdike|harami|kamina|gandu|randi)\b/i,
];

export function deterministicAbuseCheck(text) {
  const normalized = text.replace(/[*_@!$0-9]/g, (ch) => {
    if (ch === '0') return 'o';
    if (ch === '1') return 'i';
    if (ch === '3') return 'e';
    if (ch === '4' || ch === '@') return 'a';
    if (ch === '5' || ch === '$') return 's';
    return '';
  });

  for (const rx of ABUSIVE_PATTERNS) {
    if (rx.test(text) || rx.test(normalized)) {
      return {
        allowed: false,
        reason: 'Abusive, hateful, or threatening language is not permitted in fan chat.',
      };
    }
  }
  return { allowed: true };
}

export async function moderateChatMessage(text) {
  const fastResult = deterministicAbuseCheck(text);
  if (!fastResult.allowed) return fastResult;

  if (!hasConfiguredLlm()) return { allowed: true };

  const raw = await callLlm({
    system:
      'You are a strict live cricket fan-chat moderator. Allow passionate cricket opinions, cheers, and banter. Block profanity, slurs, harassment, hate speech, personal attacks, or threats. Reply with ONLY JSON: {"allowed": boolean, "reason": string}.',
    user: `Message: ${JSON.stringify(text)}`,
    maxTokens: 70,
    timeoutMs: 2200,
    temperature: 0,
  });

  if (raw) {
    try {
      const start = raw.indexOf('{');
      const end = raw.lastIndexOf('}');
      if (start !== -1 && end > start) {
        const parsed = JSON.parse(raw.slice(start, end + 1));
        if (parsed.allowed === false) {
          return {
            allowed: false,
            reason: parsed.reason || 'Message flagged as abusive by AI moderator.',
          };
        }
      }
    } catch {
      // Fall back to deterministic check
    }
  }
  return { allowed: true };
}

// ---------- M6(a): Non-blocking 1-line Ball Commentary + Strict Number Guard ----------

export function extractNumbers(text) {
  const matches = text.match(/\d+(?:\.\d+)?/g);
  return matches || [];
}

export function verifyCommentaryNumbersGrounded(commentary, ball) {
  const allowed = new Set([
    String(ball.innings),
    String(ball.over),
    String(ball.ballInOver),
    String(ball.runs),
    String(ball.runsBat),
    String(ball.extras),
    String(ball.totalRuns),
    String(ball.totalWickets),
    String(ball.oversDisplay),
  ]);
  for (const part of String(ball.oversDisplay).split('.')) {
    allowed.add(part);
  }
  for (const num of extractNumbers(commentary)) {
    if (!allowed.has(num)) return false;
  }
  return true;
}

export function buildFallbackBallCommentary(ball) {
  const prefix = `${ball.oversDisplay}:`;
  if (ball.isWicket) {
    return `${prefix} WICKET! ${ball.bowler} gets ${ball.dismissedPlayer || ball.batsman} (${ball.wicketType || 'out'})! Score ${ball.totalRuns}/${ball.totalWickets}.`;
  }
  if (ball.extraType === 'wide') {
    return `${prefix} Wide ball from ${ball.bowler} to ${ball.batsman}, ${ball.extras} extra added (${ball.totalRuns}/${ball.totalWickets}).`;
  }
  if (ball.extraType === 'noball') {
    return `${prefix} No-ball by ${ball.bowler}! ${ball.batsman} picks up ${ball.runs} total runs (${ball.totalRuns}/${ball.totalWickets}).`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return `${prefix} ${ball.extras} ${ball.extraType} taken off ${ball.bowler}, moving score to ${ball.totalRuns}/${ball.totalWickets}.`;
  }
  if (ball.runsBat === 6) {
    return `${prefix} MAXIMUM! ${ball.batsman} launches ${ball.bowler} for a towering SIX! (${ball.totalRuns}/${ball.totalWickets})`;
  }
  if (ball.runsBat === 4) {
    return `${prefix} FOUR! Crisp boundary by ${ball.batsman} off ${ball.bowler} (${ball.totalRuns}/${ball.totalWickets}).`;
  }
  if (ball.runsBat === 0) {
    return `${prefix} Tight dot delivery from ${ball.bowler} to ${ball.batsman}, score stays ${ball.totalRuns}/${ball.totalWickets}.`;
  }
  return `${prefix} ${ball.batsman} works ${ball.bowler} for ${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'} (${ball.totalRuns}/${ball.totalWickets}).`;
}

export async function generateBallCommentary(ball) {
  const fallback = buildFallbackBallCommentary(ball);
  if (!hasConfiguredLlm()) return fallback;

  const ballDataOnly = {
    oversDisplay: ball.oversDisplay,
    innings: ball.innings,
    batsman: ball.batsman,
    bowler: ball.bowler,
    runsBat: ball.runsBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalBallRuns: ball.runs,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
    teamScoreAfterBall: `${ball.totalRuns}/${ball.totalWickets}`,
  };

  const text = await callLlm({
    system:
      'You are a live cricket commentator. Write EXACTLY ONE lively broadcast sentence (max 150 chars) describing ONLY the delivery JSON provided. Do not include any numbers not present in the delivery JSON.',
    user: JSON.stringify(ballDataOnly),
    maxTokens: 70,
    timeoutMs: 2200,
    temperature: 0.35,
  });

  if (!text) return fallback;
  const singleLine = text.replace(/\s+/g, ' ').trim().slice(0, 180);
  if (!singleLine || !verifyCommentaryNumbersGrounded(singleLine, ball)) {
    return fallback;
  }
  return singleLine;
}

// ---------- M6(b): Query-Selector + DB-Computed Ask the Match + Receipts ----------

const REFUSAL_MSG =
  'I cannot answer that from the stored match data. I can only answer questions about recorded scores, batters, bowlers, wickets, boundaries, extras, and run rates in this match.';

const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|forecast|temperature|humidity|wind|pitch\s+report|ground|stadium|city|venue)\b/i,
  /\b(career|odi|test\s+match|ipl|world\s+cup|2011|2019|2023|history|trophy|ranking|icc)\b/i,
  /\b(salary|net\s+worth|age|wife|married|girlfriend|born|height|jersey|coach|umpire|toss|captain)\b/i,
  /\b(will\s+win|predict\s+winner|who\s+is\s+going\s+to\s+win|next\s+match|schedule|fixtures)\b/i,
];

const SUPPORTED_QUERIES = new Set([
  'TOP_SCORER',
  'TOP_WICKET_TAKER',
  'PLAYER_STATS',
  'BOUNDARIES',
  'EXTRAS',
  'TARGET_CHASE',
  'SCORE_STATUS',
  'LAST_BALL',
  'UNSUPPORTED',
]);

export function buildAllowedNumbersSet(facts) {
  const rawNums = extractNumbers(JSON.stringify(facts));
  const allowed = new Set(['0', '1', '2']);
  for (const n of rawNums) {
    allowed.add(n);
    const parsed = Number(n);
    if (Number.isFinite(parsed)) {
      allowed.add(String(parsed));
      allowed.add(parsed.toFixed(1));
      allowed.add(parsed.toFixed(2));
    }
  }
  if (facts.match.target !== null && facts.innings[1]) {
    allowed.add(String(Math.max(0, facts.match.target - facts.innings[1].runs)));
  }
  return allowed;
}

export function verifyAnswerNumbersGrounded(answer, facts) {
  const allowed = buildAllowedNumbersSet(facts);
  for (const n of extractNumbers(answer)) {
    if (!allowed.has(n)) return false;
  }
  return true;
}

function classifyQueryDeterministic(question, facts) {
  const q = question.trim().toLowerCase();

  for (const rx of OUT_OF_SCOPE_PATTERNS) {
    if (rx.test(q)) return { query: 'UNSUPPORTED', player: null };
  }
  if (/top\s*scorer|highest\s*(run|score)|most\s*runs|leading\s*scorer/.test(q)) {
    return { query: 'TOP_SCORER', player: null };
  }
  if (/top\s*wicket|most\s*wickets|leading\s*wicket|best\s*bowler/.test(q)) {
    return { query: 'TOP_WICKET_TAKER', player: null };
  }

  const knownPlayers = new Set();
  for (const inn of facts.innings) {
    for (const b of inn.battingCard) knownPlayers.add(b.name);
    for (const bw of inn.bowlingCard) knownPlayers.add(bw.name);
  }
  for (const name of knownPlayers) {
    const tokens = name.toLowerCase().split(/[\s.]+/).filter((t) => t.length >= 3);
    if (tokens.some((t) => q.includes(t))) {
      return { query: 'PLAYER_STATS', player: name };
    }
  }

  if (/six|sixes|four|fours|boundar/.test(q)) return { query: 'BOUNDARIES', player: null };
  if (/extra|wide|noball|no-ball|bye/.test(q)) return { query: 'EXTRAS', player: null };
  if (/target|chase|need|required/.test(q)) return { query: 'TARGET_CHASE', player: null };
  if (/last\s*ball|latest\s*ball|previous\s*ball/.test(q)) return { query: 'LAST_BALL', player: null };
  if (/score|run\s*rate|wickets|overs|status|result|who\s*is\s*winning/.test(q)) {
    return { query: 'SCORE_STATUS', player: null };
  }

  return { query: 'UNSUPPORTED', player: null };
}

function makeReceipts(balls) {
  return balls.slice(-12).map((b) => ({
    seq: b.seq,
    oversDisplay: b.oversDisplay,
    label: b.isWicket
      ? `W (${b.batsman})`
      : b.extraType !== 'none'
        ? `${b.runs} ${b.extraType}`
        : `${b.runsBat} run${b.runsBat === 1 ? '' : 's'}`,
  }));
}

export function executeStructuredMatchQuery(intent, facts, cycleBalls = []) {
  if (intent.query === 'UNSUPPORTED') {
    return { answer: REFUSAL_MSG, refused: true, queryType: 'UNSUPPORTED', receipts: [] };
  }

  if (facts.match.totalBallsRecorded === 0) {
    return {
      answer: 'No balls have been recorded yet in this match cycle, so player and score stats are not available yet.',
      refused: false,
      queryType: intent.query,
      receipts: [],
    };
  }

  const latestInn = facts.innings[facts.innings.length - 1];

  if (intent.query === 'TOP_SCORER') {
    if (facts.leaders.topScorersTied.length === 0) {
      return { answer: 'No batting runs have been recorded yet in this match.', refused: false, queryType: intent.query, receipts: [] };
    }
    const leaderNames = new Set(facts.leaders.topScorersTied.map((t) => t.name));
    const relevantBalls = cycleBalls.filter(
      (b) => leaderNames.has(b.batsman) && b.runsBat > 0
    );
    const receipts = makeReceipts(relevantBalls.length > 0 ? relevantBalls : cycleBalls.filter((b) => leaderNames.has(b.batsman)));

    if (facts.leaders.topScorersTied.length === 1) {
      const top = facts.leaders.topScorersTied[0];
      return {
        answer: `The top scorer so far is ${top.name} with ${top.runs} runs off ${top.balls} balls (Innings ${top.innings}).`,
        refused: false,
        queryType: intent.query,
        receipts,
      };
    }
    const list = facts.leaders.topScorersTied
      .map((t) => `${t.name} (${t.runs} off ${t.balls} balls)`)
      .join(', ');
    return {
      answer: `Multiple batters are tied as top scorer with ${facts.leaders.topScorersTied[0].runs} runs: ${list}.`,
      refused: false,
      queryType: intent.query,
      receipts,
    };
  }

  if (intent.query === 'TOP_WICKET_TAKER') {
    if (facts.leaders.topWicketTakersTied.length === 0) {
      return {
        answer: 'No wickets have fallen yet in the recorded match data.',
        refused: false,
        queryType: intent.query,
        receipts: makeReceipts(cycleBalls.slice(-3)),
      };
    }
    const leaderNames = new Set(facts.leaders.topWicketTakersTied.map((t) => t.name));
    const wicketBalls = cycleBalls.filter((b) => b.isWicket && leaderNames.has(b.bowler));
    const receipts = makeReceipts(wicketBalls);

    if (facts.leaders.topWicketTakersTied.length === 1) {
      const top = facts.leaders.topWicketTakersTied[0];
      return {
        answer: `The top wicket-taker is ${top.name} with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runs} runs in ${top.overs} overs.`,
        refused: false,
        queryType: intent.query,
        receipts,
      };
    }
    const list = facts.leaders.topWicketTakersTied
      .map((t) => `${t.name} (${t.wickets}/${t.runs} in ${t.overs} ov)`)
      .join(', ');
    return {
      answer: `Bowlers tied for most wickets (${facts.leaders.topWicketTakersTied[0].wickets}): ${list}.`,
      refused: false,
      queryType: intent.query,
      receipts,
    };
  }

  if (intent.query === 'PLAYER_STATS' && intent.player) {
    const targetName = intent.player.toLowerCase();
    const allBatters = facts.innings.flatMap((inn) => inn.battingCard);
    const allBowlers = facts.innings.flatMap((inn) => inn.bowlingCard);

    const bat = allBatters.find((b) => b.name.toLowerCase() === targetName || b.name.toLowerCase().includes(targetName));
    const bowl = allBowlers.find((b) => b.name.toLowerCase() === targetName || b.name.toLowerCase().includes(targetName));
    const matchedName = bat?.name || bowl?.name;

    if (!matchedName) {
      return { answer: REFUSAL_MSG, refused: true, queryType: 'UNSUPPORTED', receipts: [] };
    }

    const playerBalls = cycleBalls.filter(
      (b) => b.batsman === matchedName || b.bowler === matchedName
    );
    const receipts = makeReceipts(playerBalls);

    if (bat) {
      const batText = `${bat.name} scored ${bat.runs} runs off ${bat.balls} balls (${bat.fours} fours, ${bat.sixes} sixes, SR ${bat.strikeRate})${bat.out && bat.dismissal ? ` — ${bat.dismissal}` : ' (not out)'}`;
      const bowlText = bowl
        ? `; bowling: ${bowl.wickets}/${bowl.runs} in ${bowl.overs} overs (Econ ${bowl.economy})`
        : '';
      return { answer: `${batText}${bowlText}.`, refused: false, queryType: intent.query, receipts };
    }
    return {
      answer: `${bowl.name} has bowled ${bowl.overs} overs, taking ${bowl.wickets} wicket${bowl.wickets === 1 ? '' : 's'} and conceding ${bowl.runs} runs (Economy ${bowl.economy}).`,
      refused: false,
      queryType: intent.query,
      receipts,
    };
  }

  if (intent.query === 'BOUNDARIES') {
    const totalFours = facts.innings.reduce((acc, i) => acc + i.fours, 0);
    const totalSixes = facts.innings.reduce((acc, i) => acc + i.sixes, 0);
    const boundaryBalls = cycleBalls.filter((b) => b.runsBat === 4 || b.runsBat === 6);
    const mostSixesText = facts.leaders.mostSixes
      ? ` Most sixes: ${facts.leaders.mostSixes.name} (${facts.leaders.mostSixes.sixes}).`
      : '';
    return {
      answer: `Across recorded innings: ${totalFours} fours and ${totalSixes} sixes.${mostSixesText}`,
      refused: false,
      queryType: intent.query,
      receipts: makeReceipts(boundaryBalls),
    };
  }

  if (intent.query === 'EXTRAS') {
    const totalExtras = facts.innings.reduce((acc, i) => acc + i.extrasTotal, 0);
    const extraBalls = cycleBalls.filter((b) => b.extras > 0);
    return {
      answer: `Total extras conceded in the match so far: ${totalExtras} across ${extraBalls.length} delivery(ies).`,
      refused: false,
      queryType: intent.query,
      receipts: makeReceipts(extraBalls),
    };
  }

  if (intent.query === 'TARGET_CHASE') {
    if (facts.match.target === null) {
      return {
        answer: `No target is set yet because Innings 1 is still underway (${latestInn.battingTeam}: ${latestInn.runs}/${latestInn.wickets} in ${latestInn.overs} overs).`,
        refused: false,
        queryType: intent.query,
        receipts: makeReceipts(cycleBalls.slice(-4)),
      };
    }
    const inn2 = facts.innings[1];
    const req = inn2 ? Math.max(0, facts.match.target - inn2.runs) : facts.match.target;
    return {
      answer: `The target is ${facts.match.target} runs. ${inn2 ? `${inn2.battingTeam} are ${inn2.runs}/${inn2.wickets} (${inn2.overs} ov) and need ${req} more runs.` : ''}`.trim(),
      refused: false,
      queryType: intent.query,
      receipts: makeReceipts(cycleBalls.slice(-5)),
    };
  }

  if (intent.query === 'LAST_BALL' && facts.lastBall) {
    const lb = facts.lastBall;
    const lastRecord = cycleBalls.filter((b) => b.seq === lb.seq);
    return {
      answer: `Last ball (#${lb.seq}, ${lb.oversDisplay} ov): ${lb.bowler} to ${lb.batsman} — ${lb.isWicket ? 'WICKET!' : `${lb.runs} run(s)`}.`,
      refused: false,
      queryType: intent.query,
      receipts: makeReceipts(lastRecord),
    };
  }

  if (intent.query === 'SCORE_STATUS') {
    const parts = facts.innings.map(
      (i) => `Innings ${i.innings} (${i.battingTeam}): ${i.runs}/${i.wickets} in ${i.overs} overs (RR ${i.runRate})`
    );
    const resPart = facts.match.resultText ? ` Result: ${facts.match.resultText}.` : '';
    return {
      answer: `${parts.join(' | ')}.${resPart}`,
      refused: false,
      queryType: intent.query,
      receipts: makeReceipts(cycleBalls.slice(-4)),
    };
  }

  return { answer: REFUSAL_MSG, refused: true, queryType: 'UNSUPPORTED', receipts: [] };
}

export async function answerMatchQuestion(question, facts, cycleBalls = []) {
  const qTrim = question.trim();
  if (!qTrim) {
    return { answer: 'Please ask a specific question about the current match.', grounded: true, refused: true, receipts: [] };
  }

  for (const rx of OUT_OF_SCOPE_PATTERNS) {
    if (rx.test(qTrim)) {
      return { answer: REFUSAL_MSG, grounded: true, refused: true, receipts: [] };
    }
  }

  let intent = classifyQueryDeterministic(qTrim, facts);

  // M6(b): When an LLM is configured, use it ONLY to select a supported structured query
  if (hasConfiguredLlm() && intent.query === 'UNSUPPORTED') {
    const knownPlayers = Array.from(
      new Set(
        facts.innings.flatMap((inn) => [
          ...inn.battingCard.map((b) => b.name),
          ...inn.bowlingCard.map((bw) => bw.name),
        ])
      )
    );
    const raw = await callLlm({
      system:
        'Classify the cricket match question into ONE JSON query selector without writing prose or numbers. Allowed query values: TOP_SCORER, TOP_WICKET_TAKER, PLAYER_STATS, BOUNDARIES, EXTRAS, TARGET_CHASE, SCORE_STATUS, LAST_BALL, UNSUPPORTED. Reply ONLY JSON: {"query":"...","player":string|null}. Use UNSUPPORTED if the question asks about weather, pitch, career stats, future winners, or anything not in stored match ball data.',
      user: `Known players: ${JSON.stringify(knownPlayers)}\nQuestion: ${qTrim}`,
      maxTokens: 60,
      timeoutMs: 2200,
      temperature: 0,
    });
    if (raw) {
      try {
        const start = raw.indexOf('{');
        const end = raw.lastIndexOf('}');
        if (start !== -1 && end > start) {
          const parsed = JSON.parse(raw.slice(start, end + 1));
          if (parsed.query && SUPPORTED_QUERIES.has(parsed.query)) {
            intent = { query: parsed.query, player: parsed.player || null };
          }
        }
      } catch {
        // Keep deterministic intent
      }
    }
  }

  const result = executeStructuredMatchQuery(intent, facts, cycleBalls);
  return {
    answer: result.answer,
    grounded: true,
    refused: result.refused,
    queryType: result.queryType,
    receipts: result.receipts,
  };
}

// ---------- G2: AI Innings Summary (3 Highlights) ----------

export async function generateInningsSummary(facts, inningsNumber) {
  const inn = facts.innings.find((i) => i.innings === inningsNumber) || facts.innings[0];
  if (!inn) {
    return {
      battingTeam: facts.match.teamA,
      scoreSummary: '0/0 (0.0 ov)',
      highlights: [
        'Innings concluded with no balls recorded.',
        'Bowlers conceded 0 runs.',
        'No boundaries recorded.',
      ],
    };
  }

  const scoreSummary = `${inn.runs}/${inn.wickets} (${inn.overs} ov, RR ${inn.runRate})`;
  const topBat = [...inn.battingCard].sort((a, b) => b.runs - a.runs)[0];
  const topBowl = [...inn.bowlingCard].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];

  const fallbackHighlights = [
    `${inn.battingTeam} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs at a run rate of ${inn.runRate} (${inn.fours} fours, ${inn.sixes} sixes).`,
    topBat
      ? `${topBat.name} led the batting with ${topBat.runs} off ${topBat.balls} balls (SR ${topBat.strikeRate}).`
      : 'No batters registered runs in this innings.',
    topBowl
      ? `${topBowl.name} spearheaded the bowling with ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs (Econ ${topBowl.economy}).`
      : `Bowling side conceded ${inn.extrasTotal} extras overall.`,
  ];

  if (!hasConfiguredLlm()) {
    return { battingTeam: inn.battingTeam, scoreSummary, highlights: fallbackHighlights };
  }

  const raw = await callLlm({
    system:
      'Summarize the completed cricket innings into EXACTLY 3 short factual bullet highlights (JSON array of 3 strings) using ONLY numbers in the JSON.',
    user: JSON.stringify(inn),
    maxTokens: 200,
    timeoutMs: 2800,
    temperature: 0.2,
  });

  if (raw) {
    try {
      const start = raw.indexOf('[');
      const end = raw.lastIndexOf(']');
      if (start !== -1 && end > start) {
        const clean = JSON.parse(raw.slice(start, end + 1)).map(String).filter(Boolean).slice(0, 3);
        if (clean.length === 3 && clean.every((h) => verifyAnswerNumbersGrounded(h, facts))) {
          return { battingTeam: inn.battingTeam, scoreSummary, highlights: clean };
        }
      }
    } catch {
      // Fall back to deterministic highlights
    }
  }

  return { battingTeam: inn.battingTeam, scoreSummary, highlights: fallbackHighlights };
}
