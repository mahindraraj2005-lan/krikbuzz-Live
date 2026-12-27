import { generateBallCommentary, generateInningsSummary } from './ai.js';
import { config } from './config.js';
import {
  computeMatchFacts,
  computeScoreboard,
  planNextDelivery,
  scorePrediction,
} from './cricket.js';
import {
  getBallsForCycle,
  getLeaderboard,
  getMatchById,
  getUnscoredPredictionsForOver,
  insertBallAndAdvanceMatch,
  markPredictionScored,
  resetMatchCycle,
  updateBallCommentary,
  upsertInningsSummary,
} from './db.js';
import { sendWicketPushNotifications } from './push.js';
import { wsHub } from './wsHub.js';

const matchLocks = new Map();
let demoTimer = null;
let demoResetPending = false;

async function withMatchMutex(matchId, fn) {
  const prev = matchLocks.get(matchId) || Promise.resolve();
  const next = prev.then(fn, fn);
  matchLocks.set(matchId, next);
  try {
    return await next;
  } finally {
    if (matchLocks.get(matchId) === next) {
      matchLocks.delete(matchId);
    }
  }
}

export async function deliverNextBall(matchId, custom) {
  return withMatchMutex(matchId, async () => {
    let match = await getMatchById(matchId);
    if (!match) {
      throw new Error(`Match '${matchId}' not found`);
    }

    if (match.status === 'completed') {
      match = await resetMatchCycle(matchId);
    }

    const cycleBallsBefore = await getBallsForCycle(matchId, match.currentCycle);
    const planned = planNextDelivery(match, cycleBallsBefore, custom);

    const { ball, match: updatedMatch } = await insertBallAndAdvanceMatch(matchId, planned, null);
    const allCycleBalls = [...cycleBallsBefore, ball];
    const scoreboard = computeScoreboard(updatedMatch, allCycleBalls);

    wsHub.publish({
      type: 'ball',
      ...ball,
      scoreboard,
    });

    void (async () => {
      try {
        const commentary = await generateBallCommentary(ball);
        await updateBallCommentary(matchId, ball.seq, commentary);
        wsHub.publish({
          type: 'commentary',
          matchId,
          seq: ball.seq,
          commentary,
        });
      } catch (err) {
        console.warn('[simulator] Commentary generation failed:', err);
      }
    })();

    if (planned.completedOverNumber !== null && planned.completedOverRuns !== null) {
      const unscored = await getUnscoredPredictionsForOver(
        matchId,
        updatedMatch.currentCycle,
        planned.innings,
        planned.completedOverNumber
      );

      if (unscored.length > 0) {
        for (const pred of unscored) {
          const { actualBucket, points } = scorePrediction(pred.bucket, planned.completedOverRuns);
          await markPredictionScored(pred.id, planned.completedOverRuns, actualBucket, points);
        }
        const leaderboard = await getLeaderboard(matchId);
        wsHub.publish({
          type: 'over_scored',
          matchId,
          innings: planned.innings,
          over: planned.completedOverNumber,
          actualRuns: planned.completedOverRuns,
          actualBucket: scorePrediction('0-5', planned.completedOverRuns).actualBucket,
          leaderboard,
        });
      }
    }

    if (planned.inningsEnded) {
      void (async () => {
        try {
          const facts = computeMatchFacts(updatedMatch, allCycleBalls);
          const generated = await generateInningsSummary(facts, planned.innings);
          const summary = await upsertInningsSummary({
            matchId,
            cycle: updatedMatch.currentCycle,
            innings: planned.innings,
            battingTeam: generated.battingTeam,
            scoreSummary: generated.scoreSummary,
            highlights: generated.highlights,
          });
          wsHub.publish({
            type: 'innings_summary',
            matchId,
            summary,
          });
        } catch (err) {
          console.warn('[simulator] Innings summary error:', err);
        }
      })();
    }

    if (ball.isWicket) {
      void sendWicketPushNotifications(updatedMatch, ball);
    }

    return { ball, match: updatedMatch, scoreboard };
  });
}

async function acquireDemoLeaderLock() {
  const redis = wsHub.getRedisClient();
  if (!redis) return true;
  try {
    const lockKey = 'krikbuzz:demo:leader';
    const current = await redis.get(lockKey);
    if (current === config.instanceId) {
      await redis.pexpire(lockKey, Math.max(5000, config.simulatorIntervalMs * 3));
      return true;
    }
    const acquired = await redis.set(
      lockKey,
      config.instanceId,
      'PX',
      Math.max(5000, config.simulatorIntervalMs * 3),
      'NX'
    );
    return acquired === 'OK';
  } catch {
    return true;
  }
}

async function tickDemoLoop() {
  try {
    const isLeader = await acquireDemoLeaderLock();
    if (!isLeader) return;

    const demoMatch = await getMatchById('demo');
    if (!demoMatch || !demoMatch.simulatorActive) return;

    if (demoMatch.status === 'completed') {
      if (!demoResetPending) {
        demoResetPending = true;
        setTimeout(() => {
          void (async () => {
            try {
              const reset = await resetMatchCycle('demo');
              if (reset) {
                const sb = computeScoreboard(reset, []);
                wsHub.publish({
                  type: 'match_reset',
                  matchId: 'demo',
                  match: reset,
                  scoreboard: sb,
                });
              }
            } finally {
              demoResetPending = false;
            }
          })();
        }, 4500);
      }
      return;
    }

    await deliverNextBall('demo');
  } catch (err) {
    console.error('[simulator] Demo tick error:', err);
  }
}

export function startDemoSimulator() {
  if (demoTimer) return;
  void (async () => {
    const demo = await getMatchById('demo');
    if (demo && demo.latestSeq === 0) {
      await deliverNextBall('demo');
    }
  })();

  demoTimer = setInterval(() => {
    void tickDemoLoop();
  }, config.simulatorIntervalMs);
}

export function stopDemoSimulator() {
  if (demoTimer) {
    clearInterval(demoTimer);
    demoTimer = null;
  }
}
