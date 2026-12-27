import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { WebSocket } from 'ws';

// Seed ephemeral in-memory admin credentials when running in CI without .env
process.env.ADMIN_NAME = process.env.ADMIN_NAME || 'Contract Admin';
process.env.ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'contract-admin@example.com';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ContractPass123';

const { config } = await import('../src/config.js');
const { closeDb, initDb } = await import('../src/db.js');
const { clearRateLimitState } = await import('../src/routes.js');
const { createApp } = await import('../src/server.js');
const { wsHub } = await import('../src/wsHub.js');

let server;
let baseUrl;
let wsBaseUrl;

async function jsonReq(path, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

function connectWs(matchId, since = 0) {
  return new Promise((resolve, reject) => {
    const balls = [];
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${matchId}&since=${since}`);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        balls.push(msg);
      }
    });
    ws.once('open', () => resolve({ ws, balls }));
    ws.once('error', reject);
  });
}

test.before(async () => {
  clearRateLimitState();
  await initDb(':memory:');
  const app = createApp();
  server = http.createServer(app);
  await wsHub.init(server);
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await wsHub.close();
  await new Promise((resolve) => server.close(() => resolve()));
  await closeDb();
});

test('Full API contract, RBAC, 50-client WS fan-out, reconnect replay, predictions, chat 422/429 & grounded AI', async () => {
  const health = await jsonReq('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  // Public match & balls routes stay accessible without auth
  const matchesRes = await jsonReq('/api/matches');
  assert.equal(matchesRes.status, 200);
  const publicBalls = await jsonReq('/api/matches/demo/balls?since=0');
  assert.equal(publicBalls.status, 200);

  // Guest (unauthenticated) access rejected with 401 on protected endpoints
  assert.equal((await jsonReq('/api/matches/demo/leaderboard')).status, 401);
  assert.equal((await jsonReq('/api/matches/demo/chat')).status, 401);
  assert.equal(
    (await jsonReq('/api/matches/demo/ask', { method: 'POST', body: { question: 'Top scorer?' } })).status,
    401
  );
  assert.equal(
    (await jsonReq('/api/matches/demo/predictions', { method: 'POST', body: { innings: 1, over: 1, bucket: '0-5' } })).status,
    401
  );
  assert.equal(
    (await jsonReq('/api/live-matches/ci-test/vote', { method: 'POST', body: { choice: 'teamA' } })).status,
    401
  );

  // Passwords shorter than 8 characters must be rejected on signup
  const shortSignup = await jsonReq('/api/auth/signup', {
    method: 'POST',
    body: { email: 'short@test.com', password: 'short7!', name: 'Short Pwd' },
  });
  assert.equal(shortSignup.status, 400);

  const signup = await jsonReq('/api/auth/signup', {
    method: 'POST',
    body: { email: 'newfan@test.com', password: 'SecretPass123', name: 'Test Fan', role: 'admin' },
  });
  assert.equal(signup.status, 201);
  assert.equal(signup.data.user.role, 'fan');
  const fanToken = signup.data.token;

  // Fan cannot authenticate through the admin-only form (403)
  const fanAsAdmin = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: { email: 'newfan@test.com', password: 'SecretPass123', name: 'Test Fan', adminOnly: true },
  });
  assert.equal(fanAsAdmin.status, 403);

  // Admin form rejects wrong name (401)
  const wrongAdminName = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: { email: config.adminEmail, password: config.adminPassword, name: 'Wrong Name', adminOnly: true },
  });
  assert.equal(wrongAdminName.status, 401);

  // Admin login works BOTH with email+password only AND with matching admin name
  const adminEmailOnlyLogin = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: { email: config.adminEmail, password: config.adminPassword },
  });
  assert.equal(adminEmailOnlyLogin.status, 200);
  assert.equal(adminEmailOnlyLogin.data.user.role, 'admin');

  const adminLogin = await jsonReq('/api/auth/login', {
    method: 'POST',
    body: {
      name: config.adminName,
      email: config.adminEmail,
      password: config.adminPassword,
      adminOnly: true,
    },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.role, 'admin');
  const adminToken = adminLogin.data.token;

  const unauthSim = await jsonReq('/api/matches/demo/simulate', { method: 'POST', body: {} });
  assert.equal(unauthSim.status, 401);

  const fanSim = await jsonReq('/api/matches/demo/simulate', {
    method: 'POST',
    token: fanToken,
    body: {},
  });
  assert.equal(fanSim.status, 403);

  const pred1 = await jsonReq('/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: 1, over: 1, bucket: '6-10' },
  });
  assert.equal(pred1.status, 201);

  const dupPred = await jsonReq('/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: 1, over: 1, bucket: '0-5' },
  });
  assert.equal(dupPred.status, 409);

  // 50-client WS fan-out under 1 second
  const clients = await Promise.all(Array.from({ length: 50 }, () => connectWs('demo', 0)));
  const startMs = Date.now();
  const sim1 = await jsonReq('/api/matches/demo/simulate', {
    method: 'POST',
    token: adminToken,
    body: { runsBat: 4 },
  });
  assert.equal(sim1.status, 200);
  const seq1 = sim1.data.ball.seq;

  await new Promise((resolve, reject) => {
    const check = () => {
      if (clients.every((c) => c.balls.some((b) => b.seq === seq1))) {
        resolve();
        return;
      }
      if (Date.now() - startMs > 950) {
        reject(new Error('50 clients did not receive ball within 1s'));
        return;
      }
      setTimeout(check, 15);
    };
    check();
  });
  assert.ok(Date.now() - startMs < 1000);

  await Promise.all(
    clients.map((c) => new Promise((r) => { c.ws.once('close', r); c.ws.close(); }))
  );

  // Locked over prediction rejected
  const lockedPred = await jsonReq('/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: 1, over: 1, bucket: '11+' },
  });
  assert.equal(lockedPred.status, 409);

  // Finish over 1 (5 more balls of 2 runs -> 14 total)
  for (let i = 0; i < 5; i++) {
    const step = await jsonReq('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runsBat: 2 },
    });
    assert.equal(step.status, 200);
  }

  const lb = await jsonReq('/api/matches/demo/leaderboard', { token: fanToken });
  assert.equal(lb.status, 200);
  assert.equal(lb.data.leaderboard[0].name, 'Test Fan');
  assert.equal(lb.data.leaderboard[0].points, 3);

  // Reconnect replay from seq1 -> gets balls 2..6 in order before live ball 7
  const reconnected = await connectWs('demo', seq1);
  await new Promise((r) => setTimeout(r, 80));
  const sim7 = await jsonReq('/api/matches/demo/simulate', {
    method: 'POST',
    token: adminToken,
    body: { runsBat: 1 },
  });
  assert.equal(sim7.status, 200);
  await new Promise((r) => setTimeout(r, 80));

  assert.deepEqual(
    reconnected.balls.map((b) => b.seq),
    [2, 3, 4, 5, 6, 7]
  );
  await new Promise((r) => {
    reconnected.ws.once('close', r);
    reconnected.ws.close();
  });

  const ballsSince = await jsonReq(`/api/matches/demo/balls?since=${seq1}`);
  assert.equal(ballsSince.status, 200);
  assert.deepEqual(
    ballsSince.data.balls.map((b) => b.seq),
    [2, 3, 4, 5, 6, 7]
  );

  // Chat moderation (422) & rate limit (429)
  const abused = await jsonReq('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'You are a fucking idiot' },
  });
  assert.equal(abused.status, 422);

  for (let i = 1; i <= 5; i++) {
    const okChat = await jsonReq('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: `Great batting shot #${i}!` },
    });
    assert.equal(okChat.status, 201);
  }
  const limitedChat = await jsonReq('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'Message 6 should be rate limited' },
  });
  assert.equal(limitedChat.status, 429);

  // Ask the match + Receipts (authenticated fan)
  const askTop = await jsonReq('/api/matches/demo/ask', {
    method: 'POST',
    token: fanToken,
    body: { question: 'Who is the top scorer?' },
  });
  assert.equal(askTop.status, 200);
  assert.equal(askTop.data.refused, false);
  assert.match(askTop.data.answer, /14/);
  assert.ok(Array.isArray(askTop.data.receipts) && askTop.data.receipts.length > 0);

  const askWeather = await jsonReq('/api/matches/demo/ask', {
    method: 'POST',
    token: fanToken,
    body: { question: 'What is the weather at the stadium?' },
  });
  assert.equal(askWeather.status, 200);
  assert.equal(askWeather.data.refused, true);
  assert.equal(askWeather.data.receipts.length, 0);
});
