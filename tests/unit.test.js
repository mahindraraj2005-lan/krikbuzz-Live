import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answerMatchQuestion,
  buildFallbackBallCommentary,
  deterministicAbuseCheck,
  verifyAnswerNumbersGrounded,
  verifyCommentaryNumbersGrounded,
} from '../src/ai.js';
import {
  computeMatchFacts,
  computeScoreboard,
  formatOvers,
  getBucketForRuns,
  planNextDelivery,
  scorePrediction,
} from '../src/cricket.js';
import {
  computeCricketRunRate,
  parseCricinfoRssXml,
  recordLiveMatchVote,
} from '../src/liveScores.js';

function makeMatch(overrides = {}) {
  return {
    id: 'demo',
    title: 'India Mavericks vs Mumbai Thunder',
    format: 'T6',
    teamA: 'India Mavericks',
    teamB: 'Mumbai Thunder',
    teamAShort: 'IND-M',
    teamBShort: 'MUM-T',
    oversPerInnings: 6,
    status: 'live',
    currentInnings: 1,
    currentCycle: 1,
    target: null,
    resultText: null,
    simulatorActive: true,
    latestSeq: 0,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeBall(overrides) {
  return {
    id: `b-${overrides.seq}`,
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    legal: true,
    batsman: 'R. Sharma',
    nonStriker: 'Y. Jaiswal',
    bowler: 'M. Shami',
    runs: 1,
    runsBat: 1,
    extras: 0,
    extraType: 'none',
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    totalRuns: 1,
    totalWickets: 0,
    oversDisplay: '0.1',
    commentary: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

test('formatOvers converts legal ball counts accurately', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(7), '1.1');
  assert.equal(formatOvers(12), '2.0');
});

test('prediction buckets and scoring award 10 for exact, 3 for adjacent, 0 otherwise', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');

  assert.deepEqual(scorePrediction('0-5', 4), { actualBucket: '0-5', points: 10 });
  assert.deepEqual(scorePrediction('6-10', 4), { actualBucket: '0-5', points: 3 });
  assert.deepEqual(scorePrediction('11+', 4), { actualBucket: '0-5', points: 0 });
  assert.deepEqual(scorePrediction('0-5', 8), { actualBucket: '6-10', points: 3 });
  assert.deepEqual(scorePrediction('11+', 8), { actualBucket: '6-10', points: 3 });
});

test('wides and noballs do not advance legal ball count in overs or run rate denominator', () => {
  const match = makeMatch();
  const balls = [
    makeBall({ seq: 1, runs: 4, runsBat: 4, totalRuns: 4, oversDisplay: '0.1' }),
    makeBall({
      seq: 2,
      legal: false,
      extraType: 'wide',
      extras: 1,
      runs: 1,
      runsBat: 0,
      ballInOver: 2,
      totalRuns: 5,
      oversDisplay: '0.1',
    }),
    makeBall({
      seq: 3,
      legal: false,
      extraType: 'noball',
      extras: 1,
      runs: 7,
      runsBat: 6,
      ballInOver: 2,
      totalRuns: 12,
      oversDisplay: '0.1',
    }),
    makeBall({ seq: 4, runs: 0, runsBat: 0, ballInOver: 2, totalRuns: 12, oversDisplay: '0.2' }),
  ];

  const sb = computeScoreboard(match, balls);
  assert.equal(sb.activeInnings.runs, 12);
  assert.equal(sb.activeInnings.legalBalls, 2);
  assert.equal(sb.activeInnings.overs, '0.2');
  assert.equal(sb.activeInnings.runRate, 36);
  assert.equal(sb.activeInnings.extras.total, 2);
  assert.deepEqual(sb.lockedOversInCurrentInnings, [1]);
  assert.equal(sb.nextPredictableOver, 2);
});

test('over completion calculates completed over runs and innings transition sets target', () => {
  const match = makeMatch({ oversPerInnings: 1 });
  const balls = [];
  let runningMatch = match;

  for (let i = 0; i < 6; i++) {
    const planned = planNextDelivery(runningMatch, balls, { runsBat: 2 });
    const ball = makeBall({
      seq: i + 1,
      innings: planned.innings,
      over: planned.over,
      ballInOver: planned.ballInOver,
      legal: planned.legal,
      batsman: planned.batsman,
      nonStriker: planned.nonStriker,
      bowler: planned.bowler,
      runs: planned.runs,
      runsBat: planned.runsBat,
      totalRuns: planned.totalRuns,
      totalWickets: planned.totalWickets,
      oversDisplay: planned.oversDisplay,
    });
    balls.push(ball);
    runningMatch = {
      ...runningMatch,
      currentInnings: planned.nextInnings,
      target: planned.nextTarget,
      status: planned.nextStatus,
    };
    if (i === 5) {
      assert.equal(planned.overCompleted, true);
      assert.equal(planned.completedOverNumber, 1);
      assert.equal(planned.completedOverRuns, 12);
      assert.equal(planned.inningsEnded, true);
      assert.equal(planned.nextInnings, 2);
      assert.equal(planned.nextTarget, 13);
    }
  }

  const facts = computeMatchFacts(runningMatch, balls);
  assert.equal(facts.leaders.topScorer?.runs, 12);
  assert.equal(facts.match.target, 13);
});

test('moderation blocks abuse while allowing normal cricket chat', () => {
  assert.equal(deterministicAbuseCheck('What a six by Rohit!').allowed, true);
  assert.equal(deterministicAbuseCheck('Terrible shot, bad bowling line').allowed, true);
  assert.equal(deterministicAbuseCheck('You are a fucking idiot').allowed, false);
  assert.equal(deterministicAbuseCheck('go die loser').allowed, false);
});

test('ball commentary uses only ball fields and Ask the match returns receipts + refuses out-of-scope', async () => {
  const ball = makeBall({ seq: 5, runsBat: 6, runs: 6, totalRuns: 18, oversDisplay: '0.5' });
  const line = buildFallbackBallCommentary(ball);
  assert.match(line, /SIX/);
  assert.equal(verifyCommentaryNumbersGrounded(line, ball), true);
  assert.equal(
    verifyCommentaryNumbersGrounded('0.5: SIX! His 14th six of the tournament!', ball),
    false
  );

  const match = makeMatch();
  const facts = computeMatchFacts(match, [ball]);

  const top = await answerMatchQuestion('Who is the top scorer?', facts, [ball]);
  assert.equal(top.refused, false);
  assert.match(top.answer, /6/);
  assert.equal(top.receipts[0].seq, 5);

  const weather = await answerMatchQuestion('What is the weather at the stadium?', facts, [ball]);
  assert.equal(weather.refused, true);
  assert.equal(weather.receipts.length, 0);

  assert.equal(verifyAnswerNumbersGrounded('R. Sharma scored 6 runs off 1 balls.', facts), true);
  assert.equal(verifyAnswerNumbersGrounded('R. Sharma scored 99 runs off 40 balls.', facts), false);
});

test('parseCricinfoRssXml parses live scores, single-number scores, entities, and upcoming fixtures', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8" ?>
    <rss version="2.0"><channel><pubDate>Sun, 27 Dec 2026 07:13:03 +0000</pubDate>
      <item><title>India v Sri Lanka</title><guid>http://www.cricinfo.com/ci/engine/match/1529240.html</guid></item>
      <item><title>Australia 228/10  v New Zealand 109/3 *</title><guid>http://www.cricinfo.com/ci/engine/match/1528713.html</guid></item>
      <item><title>South Africa 247/10  v England 8 *</title><guid>http://www.cricinfo.com/ci/engine/match/1525672.html</guid></item>
      <item><title>Jammu &amp; Kashmir 287 * v Services</title><guid>http://www.cricinfo.com/ci/engine/match/1546902.html</guid></item>
    </channel></rss>`;

  const matches = parseCricinfoRssXml(sampleXml);
  assert.equal(matches.length, 4);
  assert.equal(matches[0].name, 'Australia vs New Zealand');
  assert.equal(matches[0].matchStarted, true);
  assert.equal(matches[0].matchEnded, false);
  assert.equal(matches[0].score[1].runs, 109);
  assert.equal(matches[0].score[1].wickets, 3);
  assert.equal(matches[0].score[1].batting, true);
  assert.equal(matches[1].score[1].rawScore, '8');
  assert.equal(matches[1].score[1].wickets, null);
  assert.equal(matches[2].name, 'Jammu & Kashmir vs Services');
  assert.equal(matches[3].name, 'India vs Sri Lanka');
  assert.equal(matches[3].matchStarted, false);
});

test('computeCricketRunRate calculates CRR using cricket overs accurately', () => {
  assert.equal(computeCricketRunRate(109, '20.0'), 5.45);
  assert.equal(computeCricketRunRate(95, '15.5'), 6.0);
  assert.equal(computeCricketRunRate(109, null), null);
});

test('recordLiveMatchVote tallies votes cleanly and rejects invalid choices', () => {
  const first = recordLiveMatchVote('ci-test-1528713', 'teamA');
  assert.deepEqual(first, { teamA: 1, teamB: 0, draw: 0 });
  const second = recordLiveMatchVote('ci-test-1528713', 'teamB');
  assert.deepEqual(second, { teamA: 1, teamB: 1, draw: 0 });
  assert.throws(() => recordLiveMatchVote('ci-test-1528713', 'invalid'));
});
