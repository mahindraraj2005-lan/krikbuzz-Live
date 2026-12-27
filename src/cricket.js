const MATCH_ROSTERS = {
  demo: {
    teamA: {
      teamName: 'India Mavericks',
      shortName: 'IND-M',
      batters: [
        'R. Sharma',
        'Y. Jaiswal',
        'V. Kohli',
        'S. Yadav',
        'R. Pant',
        'H. Pandya',
        'R. Jadeja',
        'A. Patel',
        'K. Yadav',
        'J. Bumrah',
        'M. Siraj',
      ],
      bowlers: ['J. Bumrah', 'M. Siraj', 'H. Pandya', 'K. Yadav', 'A. Patel'],
    },
    teamB: {
      teamName: 'Mumbai Thunder',
      shortName: 'MUM-T',
      batters: [
        'S. Gill',
        'I. Kishan',
        'T. Varma',
        'S. Samson',
        'R. Singh',
        'S. Dube',
        'W. Sundar',
        'R. Bishnoi',
        'A. Singh',
        'M. Shami',
        'P. Krishna',
      ],
      bowlers: ['M. Shami', 'A. Singh', 'P. Krishna', 'R. Bishnoi', 'W. Sundar'],
    },
  },
  'ind-vs-aus': {
    teamA: {
      teamName: 'India',
      shortName: 'IND',
      batters: [
        'R. Sharma',
        'S. Gill',
        'V. Kohli',
        'S. Yadav',
        'K. Rahul',
        'H. Pandya',
        'R. Jadeja',
        'K. Yadav',
        'J. Bumrah',
        'A. Singh',
        'M. Siraj',
      ],
      bowlers: ['J. Bumrah', 'A. Singh', 'M. Siraj', 'H. Pandya', 'K. Yadav'],
    },
    teamB: {
      teamName: 'Australia',
      shortName: 'AUS',
      batters: [
        'T. Head',
        'M. Marsh',
        'S. Smith',
        'G. Maxwell',
        'M. Stoinis',
        'T. David',
        'J. Inglis',
        'P. Cummins',
        'M. Starc',
        'A. Zampa',
        'J. Hazlewood',
      ],
      bowlers: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'],
    },
  },
};

export function getRostersForMatch(match) {
  if (MATCH_ROSTERS[match.id]) {
    return MATCH_ROSTERS[match.id];
  }
  return {
    teamA: {
      teamName: match.teamA,
      shortName: match.teamAShort,
      batters: Array.from({ length: 11 }, (_, i) => `${match.teamAShort} Batter ${i + 1}`),
      bowlers: Array.from({ length: 5 }, (_, i) => `${match.teamAShort} Bowler ${i + 1}`),
    },
    teamB: {
      teamName: match.teamB,
      shortName: match.teamBShort,
      batters: Array.from({ length: 11 }, (_, i) => `${match.teamBShort} Batter ${i + 1}`),
      bowlers: Array.from({ length: 5 }, (_, i) => `${match.teamBShort} Bowler ${i + 1}`),
    },
  };
}

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_INDEX = { '0-5': 0, '6-10': 1, '11+': 2 };

export function scorePrediction(predicted, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  const diff = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);
  const points = diff === 0 ? 10 : diff === 1 ? 3 : 0;
  return { actualBucket, points };
}

function buildInningsState(innings, battingRoster, bowlingRoster, inningsBalls) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let dotBalls = 0;
  const extrasBreakdown = { total: 0, wides: 0, noballs: 0, byes: 0, legbyes: 0 };

  const batMap = new Map();
  const bowlMap = new Map();

  const ensureBatter = (name) => {
    let existing = batMap.get(name);
    if (!existing) {
      existing = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: null,
      };
      batMap.set(name, existing);
    }
    return existing;
  };

  const ensureBowler = (name) => {
    let existing = bowlMap.get(name);
    if (!existing) {
      existing = { name, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noballs: 0 };
      bowlMap.set(name, existing);
    }
    return existing;
  };

  let striker = battingRoster.batters[0];
  let nonStriker = battingRoster.batters[1];
  let nextBatterIdx = 2;
  let currentBowler = bowlingRoster.bowlers[0];

  ensureBatter(striker);
  ensureBatter(nonStriker);

  const startedOverSet = new Set();

  for (const b of inningsBalls) {
    startedOverSet.add(b.over);
    runs += b.runs;
    extrasBreakdown.total += b.extras;

    if (b.extraType === 'wide') extrasBreakdown.wides += b.extras;
    else if (b.extraType === 'noball') extrasBreakdown.noballs += b.extras;
    else if (b.extraType === 'bye') extrasBreakdown.byes += b.extras;
    else if (b.extraType === 'legbye') extrasBreakdown.legbyes += b.extras;

    if (b.legal) legalBalls += 1;
    if (b.runsBat === 4) fours += 1;
    if (b.runsBat === 6) sixes += 1;
    if (b.legal && b.runs === 0 && !b.isWicket) dotBalls += 1;

    const batter = ensureBatter(b.batsman);
    ensureBatter(b.nonStriker);
    if (b.extraType !== 'wide') {
      batter.balls += 1;
      batter.runs += b.runsBat;
      if (b.runsBat === 4) batter.fours += 1;
      if (b.runsBat === 6) batter.sixes += 1;
      batter.strikeRate = batter.balls > 0 ? Number(((batter.runs / batter.balls) * 100).toFixed(1)) : 0;
    }

    const bowler = ensureBowler(b.bowler);
    if (b.legal) bowler.legalBalls += 1;
    if (b.extraType === 'wide') bowler.wides += 1;
    if (b.extraType === 'noball') bowler.noballs += 1;
    const bowlerConceded = b.extraType === 'bye' || b.extraType === 'legbye' ? 0 : b.runs;
    bowler.runs += bowlerConceded;

    striker = b.batsman;
    nonStriker = b.nonStriker;
    currentBowler = b.bowler;

    if (b.isWicket) {
      wickets += 1;
      if (b.wicketType !== 'runout') {
        bowler.wickets += 1;
      }
      const outName = b.dismissedPlayer || b.batsman;
      const outBatter = ensureBatter(outName);
      outBatter.out = true;
      outBatter.dismissal = b.wicketType
        ? `${b.wicketType} b ${b.bowler}`
        : `out b ${b.bowler}`;

      if (wickets < 10 && nextBatterIdx < battingRoster.batters.length) {
        const incoming = battingRoster.batters[nextBatterIdx++];
        ensureBatter(incoming);
        if (outName === nonStriker) {
          nonStriker = incoming;
        } else {
          striker = incoming;
        }
      }
    }

    const runningRuns =
      b.extraType === 'wide'
        ? Math.max(0, b.extras - 1)
        : b.extraType === 'noball'
          ? b.runsBat
          : b.runs;
    if (runningRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    if (b.legal && legalBalls % 6 === 0) {
      [striker, nonStriker] = [nonStriker, striker];
      const nextOverIdx = Math.floor(legalBalls / 6);
      currentBowler = bowlingRoster.bowlers[nextOverIdx % bowlingRoster.bowlers.length];
    }
  }

  const battingCard = Array.from(batMap.values()).map((bat) => ({
    ...bat,
    onStrike: !bat.out && bat.name === striker,
  }));

  const bowlingCard = Array.from(bowlMap.values()).map((bw) => ({
    name: bw.name,
    overs: formatOvers(bw.legalBalls),
    legalBalls: bw.legalBalls,
    runs: bw.runs,
    wickets: bw.wickets,
    economy: bw.legalBalls > 0 ? Number(((bw.runs * 6) / bw.legalBalls).toFixed(2)) : 0,
    wides: bw.wides,
    noballs: bw.noballs,
  }));

  const runRate = legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0;

  return {
    scoreboard: {
      innings,
      battingTeam: battingRoster.teamName,
      bowlingTeam: bowlingRoster.teamName,
      runs,
      wickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate,
      extras: extrasBreakdown,
      fours,
      sixes,
      dotBalls,
      striker,
      nonStriker,
      currentBowler,
      battingCard,
      bowlingCard,
      recentBalls: inningsBalls.slice(-12),
    },
    startedOvers: Array.from(startedOverSet).sort((a, b) => a - b),
  };
}

export function computeScoreboard(match, cycleBalls) {
  const rosters = getRostersForMatch(match);
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const inn1 = buildInningsState(1, rosters.teamA, rosters.teamB, inn1Balls);
  const hasInn2 = match.currentInnings === 2 || inn2Balls.length > 0;
  const inn2 = hasInn2 ? buildInningsState(2, rosters.teamB, rosters.teamA, inn2Balls) : null;

  const active = match.currentInnings === 2 && inn2 ? inn2 : inn1;
  const latestSeq =
    cycleBalls.length > 0 ? cycleBalls[cycleBalls.length - 1].seq : match.latestSeq;

  const highestStartedOver =
    active.startedOvers.length > 0 ? active.startedOvers[active.startedOvers.length - 1] : 0;

  const currentOver =
    highestStartedOver > 0 ? highestStartedOver : Math.floor(active.scoreboard.legalBalls / 6);

  const nextPredictableOver =
    highestStartedOver === 0
      ? 1
      : Math.min(match.oversPerInnings + 1, highestStartedOver + 1);

  const target =
    match.target ?? (match.currentInnings === 2 ? inn1.scoreboard.runs + 1 : null);

  let requiredRuns = null;
  let requiredRunRate = null;

  if (target !== null && match.currentInnings === 2 && inn2) {
    requiredRuns = Math.max(0, target - inn2.scoreboard.runs);
    const remainingBalls = Math.max(0, match.oversPerInnings * 6 - inn2.scoreboard.legalBalls);
    requiredRunRate =
      remainingBalls > 0 ? Number(((requiredRuns * 6) / remainingBalls).toFixed(2)) : 0;
  }

  return {
    matchId: match.id,
    cycle: match.currentCycle,
    status: match.status,
    currentInnings: match.currentInnings,
    oversPerInnings: match.oversPerInnings,
    target,
    requiredRuns,
    requiredRunRate,
    resultText: match.resultText,
    latestSeq,
    currentOver,
    nextPredictableOver,
    lockedOversInCurrentInnings: active.startedOvers,
    innings1: inn1.scoreboard,
    innings2: inn2 ? inn2.scoreboard : null,
    activeInnings: active.scoreboard,
  };
}

function pickRandomOutcome() {
  const roll = Math.random();
  if (roll < 0.28) return { runsBat: 0, extraType: 'none', extras: 0, isWicket: false, wicketType: null };
  if (roll < 0.57) return { runsBat: 1, extraType: 'none', extras: 0, isWicket: false, wicketType: null };
  if (roll < 0.70) return { runsBat: 2, extraType: 'none', extras: 0, isWicket: false, wicketType: null };
  if (roll < 0.73) return { runsBat: 3, extraType: 'none', extras: 0, isWicket: false, wicketType: null };
  if (roll < 0.85) return { runsBat: 4, extraType: 'none', extras: 0, isWicket: false, wicketType: null };
  if (roll < 0.92) return { runsBat: 6, extraType: 'none', extras: 0, isWicket: false, wicketType: null };
  if (roll < 0.95) return { runsBat: 0, extraType: 'wide', extras: 1, isWicket: false, wicketType: null };
  if (roll < 0.965) return { runsBat: 1, extraType: 'noball', extras: 1, isWicket: false, wicketType: null };
  const wicketTypes = ['caught', 'bowled', 'lbw', 'runout'];
  return {
    runsBat: 0,
    extraType: 'none',
    extras: 0,
    isWicket: true,
    wicketType: wicketTypes[Math.floor(Math.random() * wicketTypes.length)],
  };
}

export function planNextDelivery(match, cycleBalls, custom) {
  const sb = computeScoreboard(match, cycleBalls);
  const active = sb.activeInnings;
  const innings = match.currentInnings;
  const prevLegalBalls = active.legalBalls;
  const over = Math.floor(prevLegalBalls / 6) + 1;

  const outcome =
    custom &&
    (custom.runsBat !== undefined || custom.extraType !== undefined || custom.isWicket !== undefined)
      ? {
          runsBat: Math.max(0, Math.min(6, Number(custom.runsBat ?? 0))),
          extraType: custom.extraType || 'none',
          extras:
            custom.extraType === 'wide' ||
            custom.extraType === 'noball' ||
            custom.extraType === 'bye' ||
            custom.extraType === 'legbye'
              ? Math.max(1, Number(custom.extras ?? 1))
              : 0,
          isWicket: Boolean(custom.isWicket),
          wicketType: custom.isWicket ? custom.wicketType || 'caught' : null,
        }
      : pickRandomOutcome();

  const legal = outcome.extraType !== 'wide' && outcome.extraType !== 'noball';
  const runsBat =
    outcome.extraType === 'wide' || outcome.extraType === 'bye' || outcome.extraType === 'legbye'
      ? 0
      : outcome.runsBat;
  const extras = outcome.extras;
  const runs = runsBat + extras;
  const isWicket =
    outcome.extraType === 'wide' || outcome.extraType === 'noball' ? false : outcome.isWicket;
  const wicketType = isWicket ? outcome.wicketType || 'caught' : null;

  const newLegalBalls = legal ? prevLegalBalls + 1 : prevLegalBalls;
  const ballInOver = legal ? ((newLegalBalls - 1) % 6) + 1 : (prevLegalBalls % 6) + 1;
  const totalRuns = active.runs + runs;
  const totalWickets = active.wickets + (isWicket ? 1 : 0);
  const oversDisplay = formatOvers(newLegalBalls);

  const overCompleted = legal && newLegalBalls > 0 && newLegalBalls % 6 === 0;
  const maxLegalBalls = match.oversPerInnings * 6;
  const chasedTarget = innings === 2 && sb.target !== null && totalRuns >= sb.target;
  const inningsEnded = totalWickets >= 10 || newLegalBalls >= maxLegalBalls || chasedTarget;

  let completedOverNumber = null;
  let completedOverRuns = null;
  if (overCompleted || inningsEnded) {
    completedOverNumber = over;
    const priorRunsInOver = cycleBalls
      .filter((b) => b.innings === innings && b.over === over)
      .reduce((acc, b) => acc + b.runs, 0);
    completedOverRuns = priorRunsInOver + runs;
  }

  let nextStatus = 'live';
  let nextInnings = innings;
  let nextTarget = match.target;
  let resultText = match.resultText;
  let matchEnded = false;

  if (inningsEnded && innings === 1) {
    nextInnings = 2;
    nextTarget = totalRuns + 1;
    nextStatus = 'live';
  } else if (inningsEnded && innings === 2) {
    matchEnded = true;
    nextStatus = 'completed';
    const targetVal = sb.target ?? sb.innings1.runs + 1;
    const rosters = getRostersForMatch(match);
    if (totalRuns >= targetVal) {
      const wicketsLeft = Math.max(1, 10 - totalWickets);
      resultText = `${rosters.teamB.teamName} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (totalRuns === targetVal - 1) {
      resultText = 'Match Tied';
    } else {
      const margin = targetVal - 1 - totalRuns;
      resultText = `${rosters.teamA.teamName} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  }

  return {
    innings,
    over,
    ballInOver,
    legal,
    batsman: active.striker,
    nonStriker: active.nonStriker,
    bowler: active.currentBowler,
    runs,
    runsBat,
    extras,
    extraType: outcome.extraType,
    isWicket,
    wicketType,
    dismissedPlayer: isWicket ? active.striker : null,
    totalRuns,
    totalWickets,
    oversDisplay,
    overCompleted,
    completedOverNumber,
    completedOverRuns,
    inningsEnded,
    matchEnded,
    nextStatus,
    nextInnings,
    nextTarget,
    resultText,
  };
}

export function computeMatchFacts(match, cycleBalls) {
  const sb = computeScoreboard(match, cycleBalls);
  const inningsList = [sb.innings1];
  if (sb.innings2 && (sb.innings2.legalBalls > 0 || sb.innings2.recentBalls.length > 0)) {
    inningsList.push(sb.innings2);
  }

  const allBatters = [];
  const allBowlers = [];

  for (const inn of inningsList) {
    for (const bat of inn.battingCard) {
      if (bat.balls > 0 || bat.runs > 0 || bat.out) {
        allBatters.push({ ...bat, innings: inn.innings });
      }
    }
    for (const bowl of inn.bowlingCard) {
      if (bowl.legalBalls > 0 || bowl.wides > 0 || bowl.noballs > 0) {
        allBowlers.push({ ...bowl, innings: inn.innings });
      }
    }
  }

  const maxRuns = allBatters.length > 0 ? Math.max(...allBatters.map((b) => b.runs)) : -1;
  const topScorersTied =
    maxRuns >= 0
      ? allBatters
          .filter((b) => b.runs === maxRuns)
          .map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, innings: b.innings }))
      : [];

  const maxWickets = allBowlers.length > 0 ? Math.max(...allBowlers.map((b) => b.wickets)) : -1;
  const topWicketTakersTied =
    maxWickets > 0
      ? allBowlers
          .filter((b) => b.wickets === maxWickets)
          .map((b) => ({
            name: b.name,
            wickets: b.wickets,
            runs: b.runs,
            overs: b.overs,
            innings: b.innings,
          }))
      : [];

  const maxSixes = allBatters.length > 0 ? Math.max(...allBatters.map((b) => b.sixes)) : 0;
  const mostSixesBatter =
    maxSixes > 0 ? allBatters.find((b) => b.sixes === maxSixes) || null : null;

  const eligibleEconBowlers = allBowlers.filter((b) => b.legalBalls >= 3);
  const bestEconBowler =
    eligibleEconBowlers.length > 0
      ? [...eligibleEconBowlers].sort((a, b) => a.economy - b.economy)[0]
      : null;

  const last = cycleBalls.length > 0 ? cycleBalls[cycleBalls.length - 1] : null;

  return {
    match: {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: match.status,
      currentInnings: match.currentInnings,
      oversPerInnings: match.oversPerInnings,
      target: sb.target,
      resultText: match.resultText,
      totalBallsRecorded: cycleBalls.length,
    },
    innings: inningsList.map((inn) => ({
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      extrasTotal: inn.extras.total,
      fours: inn.fours,
      sixes: inn.sixes,
      battingCard: inn.battingCard,
      bowlingCard: inn.bowlingCard,
    })),
    leaders: {
      topScorer: topScorersTied[0] ?? null,
      topScorersTied,
      topWicketTaker: topWicketTakersTied[0] ?? null,
      topWicketTakersTied,
      mostSixes: mostSixesBatter ? { name: mostSixesBatter.name, sixes: mostSixesBatter.sixes } : null,
      bestEconomy: bestEconBowler
        ? { name: bestEconBowler.name, economy: bestEconBowler.economy, overs: bestEconBowler.overs }
        : null,
    },
    lastBall: last
      ? {
          seq: last.seq,
          oversDisplay: last.oversDisplay,
          batsman: last.batsman,
          bowler: last.bowler,
          runs: last.runs,
          isWicket: last.isWicket,
          extraType: last.extraType,
        }
      : null,
  };
}
