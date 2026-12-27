import crypto from 'node:crypto';
import { Router } from 'express';
import { answerMatchQuestion, moderateChatMessage } from './ai.js';
import { hashPassword, requireAdmin, requireAuth, signToken, verifyPassword } from './auth.js';
import { computeMatchFacts, computeScoreboard } from './cricket.js';
import {
  createChatMessage,
  createPrediction,
  createUser,
  deletePushSubscription,
  getBallsForCycle,
  getBallsSince,
  getInningsSummaries,
  getLeaderboard,
  getMatchById,
  getRecentChatMessages,
  getUserByEmail,
  getUserById,
  getUserPredictions,
  listMatches,
  resetMatchCycle,
  savePushSubscription,
  setSimulatorActive,
} from './db.js';
import { getVapidPublicKey } from './push.js';
import { fetchRealLiveMatches, fetchRealMatchScorecard, recordLiveMatchVote } from './liveScores.js';
import { deliverNextBall } from './simulator.js';
import { wsHub } from './wsHub.js';

export const apiRouter = Router();

const CHAT_LIMIT_MAX = 5;
const CHAT_LIMIT_WINDOW_MS = 10_000;
const chatRateWindow = new Map();

async function checkRateLimit(userId) {
  const now = Date.now();
  const redis = wsHub.getRedisClient();
  if (redis) {
    try {
      const key = `krikbuzz:ratelimit:chat:${userId}`;
      const cutoff = now - CHAT_LIMIT_WINDOW_MS;
      await redis.zremrangebyscore(key, 0, cutoff);
      const count = await redis.zcard(key);
      if (count >= CHAT_LIMIT_MAX) {
        const oldest = await redis.zrange(key, 0, 0, 'WITHSCORES');
        const oldestTs = oldest.length >= 2 ? Number(oldest[1]) : now;
        return {
          allowed: false,
          retryAfterMs: Math.max(500, CHAT_LIMIT_WINDOW_MS - (now - oldestTs)),
        };
      }
      return { allowed: true, retryAfterMs: 0 };
    } catch {
      // Fall back to in-memory
    }
  }

  const timestamps = (chatRateWindow.get(userId) || []).filter(
    (ts) => now - ts < CHAT_LIMIT_WINDOW_MS
  );
  chatRateWindow.set(userId, timestamps);
  if (timestamps.length >= CHAT_LIMIT_MAX) {
    return {
      allowed: false,
      retryAfterMs: Math.max(500, CHAT_LIMIT_WINDOW_MS - (now - timestamps[0])),
    };
  }
  return { allowed: true, retryAfterMs: 0 };
}

async function recordRateLimitHit(userId) {
  const now = Date.now();
  const redis = wsHub.getRedisClient();
  if (redis) {
    try {
      const key = `krikbuzz:ratelimit:chat:${userId}`;
      await redis.zadd(key, now, `${now}:${crypto.randomUUID()}`);
      await redis.pexpire(key, CHAT_LIMIT_WINDOW_MS);
      return;
    } catch {
      // Fall back to in-memory
    }
  }
  const timestamps = (chatRateWindow.get(userId) || []).filter(
    (ts) => now - ts < CHAT_LIMIT_WINDOW_MS
  );
  timestamps.push(now);
  chatRateWindow.set(userId, timestamps);
}

export function clearRateLimitState() {
  chatRateWindow.clear();
}

// ---------- Auth Routes ----------

apiRouter.post('/auth/signup', async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid email is required' });
      return;
    }
    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Name must be at least 2 characters' });
      return;
    }
    if (!password || password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }

    if (await getUserByEmail(email)) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }

    const created = await createUser({
      email,
      name,
      passwordHash: hashPassword(password),
      role: 'fan',
    });

    const user = {
      id: created.id,
      email: created.email,
      name: created.name,
      role: created.role,
      createdAt: created.createdAt,
    };
    res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    console.error('[auth/signup] Error:', err);
    res.status(500).json({ error: 'Failed to create account' });
  }
});

apiRouter.post('/auth/login', async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const hasNameField = typeof req.body?.name === 'string';
    const providedName = hasNameField ? req.body.name.trim() : null;
    const adminOnly = Boolean(req.body?.adminOnly);

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }
    if (adminOnly && !providedName) {
      res.status(400).json({ error: 'Admin name, email, and password are required' });
      return;
    }

    const existing = await getUserByEmail(email);
    if (!existing || !verifyPassword(password, existing.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    if (adminOnly && existing.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required' });
      return;
    }

    if (hasNameField && providedName.toLowerCase() !== existing.name.trim().toLowerCase()) {
      res.status(401).json({ error: 'Invalid name, email, or password' });
      return;
    }

    const user = {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      role: existing.role,
      createdAt: existing.createdAt,
    };
    res.status(200).json({ token: signToken(user), user });
  } catch (err) {
    console.error('[auth/login] Error:', err);
    res.status(500).json({ error: 'Failed to log in' });
  }
});

apiRouter.get('/auth/me', requireAuth, async (req, res) => {
  const user = await getUserById(req.user.id);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      createdAt: user.createdAt,
    },
  });
});

// ---------- Live Real-World Cricket Scores (CricketData.org) ----------

apiRouter.get('/live-matches', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const result = await fetchRealLiveMatches({ force });
    res.json(result);
  } catch (err) {
    console.error('[live-matches] Error:', err);
    res.status(500).json({ error: 'Failed to load live real matches' });
  }
});

apiRouter.get('/live-matches/:id/scorecard', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const scorecard = await fetchRealMatchScorecard(req.params.id, { force });
    if (!scorecard) {
      res.status(404).json({ error: 'Live match not found' });
      return;
    }
    res.json(scorecard);
  } catch (err) {
    console.error('[live-matches/scorecard] Error:', err);
    res.status(500).json({ error: 'Failed to load live match scorecard' });
  }
});

apiRouter.post('/live-matches/:id/vote', requireAuth, (req, res) => {
  try {
    const choice = typeof req.body?.choice === 'string' ? req.body.choice : '';
    const poll = recordLiveMatchVote(req.params.id, choice);
    res.json({ matchId: req.params.id, poll });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Invalid vote choice' });
  }
});

// ---------- Match & Ball Feed Routes ----------

apiRouter.get('/matches', async (_req, res) => {
  try {
    const matches = await listMatches();
    const enriched = await Promise.all(
      matches.map(async (m) => {
        const balls = await getBallsForCycle(m.id, m.currentCycle);
        return { ...m, scoreboard: computeScoreboard(m, balls) };
      })
    );
    res.json({ matches: enriched });
  } catch (err) {
    console.error('[matches/list] Error:', err);
    res.status(500).json({ error: 'Failed to load matches' });
  }
});

apiRouter.get('/matches/:id', async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const [balls, summaries] = await Promise.all([
      getBallsForCycle(match.id, match.currentCycle),
      getInningsSummaries(match.id, match.currentCycle),
    ]);
    res.json({ match, scoreboard: computeScoreboard(match, balls), summaries });
  } catch (err) {
    console.error('[matches/get] Error:', err);
    res.status(500).json({ error: 'Failed to load match' });
  }
});

apiRouter.get('/matches/:id/balls', async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const rawSince = Number(req.query.since ?? 0);
    const since = Number.isFinite(rawSince) && rawSince >= 0 ? Math.floor(rawSince) : 0;
    const balls = await getBallsSince(match.id, since);
    res.json({ balls });
  } catch (err) {
    console.error('[matches/balls] Error:', err);
    res.status(500).json({ error: 'Failed to load balls' });
  }
});

// ---------- Predictions & Leaderboard ----------

apiRouter.get('/matches/:id/predictions', requireAuth, async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const predictions = await getUserPredictions(match.id, match.currentCycle, req.user.id);
    res.json({ predictions });
  } catch (err) {
    console.error('[matches/predictions/get] Error:', err);
    res.status(500).json({ error: 'Failed to load predictions' });
  }
});

apiRouter.post('/matches/:id/predictions', requireAuth, async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    if (match.status === 'completed') {
      res.status(400).json({ error: 'Match has already completed' });
      return;
    }

    const innings = Number(req.body?.innings);
    const over = Number(req.body?.over);
    const bucket = String(req.body?.bucket || '');

    if (![1, 2].includes(innings)) {
      res.status(400).json({ error: 'innings must be 1 or 2' });
      return;
    }
    if (!Number.isInteger(over) || over < 1 || over > match.oversPerInnings) {
      res.status(400).json({
        error: `over must be an integer between 1 and ${match.oversPerInnings}`,
      });
      return;
    }
    if (!['0-5', '6-10', '11+'].includes(bucket)) {
      res.status(400).json({ error: 'bucket must be one of: 0-5, 6-10, 11+' });
      return;
    }
    if (innings < match.currentInnings) {
      res.status(400).json({ error: 'Innings has already finished; predictions are locked' });
      return;
    }

    const cycleBalls = await getBallsForCycle(match.id, match.currentCycle);
    const sb = computeScoreboard(match, cycleBalls);

    if (innings === match.currentInnings && sb.lockedOversInCurrentInnings.includes(over)) {
      res.status(409).json({
        error: `Over ${over} has already started; predictions are locked`,
      });
      return;
    }

    const existing = await getUserPredictions(match.id, match.currentCycle, req.user.id);
    if (existing.some((p) => p.innings === innings && p.over === over)) {
      res.status(409).json({
        error: `You already submitted a prediction for Innings ${innings}, Over ${over}`,
      });
      return;
    }

    const prediction = await createPrediction({
      matchId: match.id,
      cycle: match.currentCycle,
      userId: req.user.id,
      userName: req.user.name,
      innings,
      over,
      bucket,
    });
    res.status(201).json({ prediction });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('unique') || msg.toLowerCase().includes('duplicate')) {
      res.status(409).json({ error: 'Duplicate prediction for this over is not allowed' });
      return;
    }
    console.error('[matches/predictions/post] Error:', err);
    res.status(500).json({ error: 'Failed to submit prediction' });
  }
});

apiRouter.get('/matches/:id/leaderboard', requireAuth, async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const leaderboard = await getLeaderboard(match.id);
    res.json({ leaderboard });
  } catch (err) {
    console.error('[matches/leaderboard] Error:', err);
    res.status(500).json({ error: 'Failed to load leaderboard' });
  }
});

// ---------- Fan Chat (Rate Limit + AI Moderation 422) ----------

apiRouter.get('/matches/:id/chat', requireAuth, async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const messages = await getRecentChatMessages(match.id, 50);
    res.json({ messages });
  } catch (err) {
    console.error('[matches/chat/get] Error:', err);
    res.status(500).json({ error: 'Failed to load chat' });
  }
});

apiRouter.post('/matches/:id/chat', requireAuth, async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Message text is required' });
      return;
    }
    if (text.length > 300) {
      res.status(400).json({ error: 'Message must be 300 characters or fewer' });
      return;
    }

    const rate = await checkRateLimit(req.user.id);
    if (!rate.allowed) {
      res.status(429).json({
        error: 'Rate limit exceeded: max 5 messages per 10 seconds',
        retryAfterMs: rate.retryAfterMs,
      });
      return;
    }

    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      res.status(422).json({
        error: moderation.reason || 'Message blocked by AI moderation',
        moderated: true,
      });
      return;
    }

    await recordRateLimitHit(req.user.id);

    const message = await createChatMessage({
      matchId: match.id,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text,
    });

    wsHub.publish({
      type: 'chat',
      matchId: match.id,
      message,
    });

    res.status(201).json({ message });
  } catch (err) {
    console.error('[matches/chat/post] Error:', err);
    res.status(500).json({ error: 'Failed to post chat message' });
  }
});

// ---------- Grounded Ask the Match ----------

apiRouter.post('/matches/:id/ask', requireAuth, async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      res.status(400).json({ error: 'question is required' });
      return;
    }

    const cycleBalls = await getBallsForCycle(match.id, match.currentCycle);
    const facts = computeMatchFacts(match, cycleBalls);
    const result = await answerMatchQuestion(question, facts, cycleBalls);

    res.json({
      answer: result.answer,
      grounded: result.grounded,
      refused: result.refused,
      receipts: result.receipts,
    });
  } catch (err) {
    console.error('[matches/ask] Error:', err);
    res.status(500).json({ error: 'Failed to answer question' });
  }
});

// ---------- Admin Simulator ----------

apiRouter.post('/matches/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const match = await getMatchById(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const action = typeof req.body?.action === 'string' ? req.body.action : 'ball';

    if (action === 'start') {
      const updated = await setSimulatorActive(match.id, true);
      res.json({ match: updated, simulatorActive: true });
      return;
    }

    if (action === 'stop') {
      const updated = await setSimulatorActive(match.id, false);
      res.json({ match: updated, simulatorActive: false });
      return;
    }

    if (action === 'reset') {
      const updated = await resetMatchCycle(match.id);
      const scoreboard = computeScoreboard(updated, []);
      wsHub.publish({
        type: 'match_reset',
        matchId: match.id,
        match: updated,
        scoreboard,
      });
      res.json({ match: updated, scoreboard });
      return;
    }

    if (action === 'over') {
      const delivered = [];
      let lastResult = null;
      let legalCount = 0;
      while (legalCount < 6) {
        const result = await deliverNextBall(match.id);
        delivered.push(result.ball);
        lastResult = result;
        if (result.ball.legal) legalCount += 1;
        if (result.match.status === 'completed' || delivered.length >= 12) break;
      }
      res.json({
        ball: delivered[delivered.length - 1],
        balls: delivered,
        match: lastResult?.match,
        scoreboard: lastResult?.scoreboard,
      });
      return;
    }

    const count = Math.min(12, Math.max(1, Number(req.body?.count || 1)));
    const custom =
      req.body &&
      (req.body.runsBat !== undefined ||
        req.body.extraType !== undefined ||
        req.body.isWicket !== undefined)
        ? {
            runsBat: req.body.runsBat !== undefined ? Number(req.body.runsBat) : undefined,
            extraType: req.body.extraType,
            extras: req.body.extras !== undefined ? Number(req.body.extras) : undefined,
            isWicket: req.body.isWicket !== undefined ? Boolean(req.body.isWicket) : undefined,
            wicketType: req.body.wicketType,
          }
        : undefined;

    const delivered = [];
    let lastResult = null;
    for (let i = 0; i < count; i++) {
      const result = await deliverNextBall(match.id, i === 0 ? custom : undefined);
      delivered.push(result.ball);
      lastResult = result;
    }

    res.json({
      ball: delivered[delivered.length - 1],
      balls: delivered,
      match: lastResult.match,
      scoreboard: lastResult.scoreboard,
    });
  } catch (err) {
    console.error('[matches/simulate] Error:', err);
    res.status(500).json({ error: 'Simulation step failed' });
  }
});

// ---------- Web Push Subscriptions ----------

apiRouter.get('/push/vapid-public-key', (_req, res) => {
  res.json({ publicKey: getVapidPublicKey() });
});

apiRouter.post('/push/subscribe', async (req, res) => {
  try {
    const endpoint = typeof req.body?.subscription?.endpoint === 'string'
      ? req.body.subscription.endpoint
      : '';
    const p256dh = typeof req.body?.subscription?.keys?.p256dh === 'string'
      ? req.body.subscription.keys.p256dh
      : '';
    const auth = typeof req.body?.subscription?.keys?.auth === 'string'
      ? req.body.subscription.keys.auth
      : '';
    const matchId = typeof req.body?.matchId === 'string' ? req.body.matchId : 'demo';

    if (!endpoint || !p256dh || !auth) {
      res.status(400).json({ error: 'Invalid push subscription payload' });
      return;
    }

    const saved = await savePushSubscription({ endpoint, p256dh, auth, matchId });
    res.status(201).json({ subscription: saved });
  } catch (err) {
    console.error('[push/subscribe] Error:', err);
    res.status(500).json({ error: 'Failed to save push subscription' });
  }
});

apiRouter.delete('/push/subscribe', async (req, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  if (!endpoint) {
    res.status(400).json({ error: 'endpoint is required' });
    return;
  }
  await deletePushSubscription(endpoint);
  res.json({ ok: true });
});
