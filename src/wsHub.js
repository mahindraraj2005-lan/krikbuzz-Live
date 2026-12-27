import { URL } from 'node:url';
import { Redis } from 'ioredis';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyToken } from './auth.js';
import { config } from './config.js';
import { computeScoreboard } from './cricket.js';
import {
  getBallsForCycle,
  getBallsSince,
  getInningsSummaries,
  getMatchById,
  getRecentChatMessages,
} from './db.js';

class WsHub {
  constructor() {
    this.wss = null;
    this.rooms = new Map();
    this.heartbeatTimer = null;
    this.pubClient = null;
    this.subClient = null;
    this.redisReady = false;
  }

  async init(server) {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
      try {
        const reqUrl = new URL(request.url || '/', 'http://localhost');
        if (reqUrl.pathname !== '/ws') {
          socket.destroy();
          return;
        }
        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.wss.emit('connection', ws, request);
        });
      } catch {
        socket.destroy();
      }
    });

    this.wss.on('connection', (ws, request) => {
      const reqUrl = new URL(request.url || '/', 'http://localhost');
      const matchId = reqUrl.searchParams.get('matchId') || 'demo';
      const sinceParam = Number(reqUrl.searchParams.get('since') || '0');
      const sinceSeq = Number.isFinite(sinceParam) && sinceParam >= 0 ? Math.floor(sinceParam) : 0;
      const token = reqUrl.searchParams.get('token') || '';
      const tokenUser = token ? verifyToken(token) : null;

      void this.handleClientConnection(ws, matchId, sinceSeq, Boolean(tokenUser));
    });

    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const meta of clients) {
          if (!meta.isAlive) {
            meta.ws.terminate();
            clients.delete(meta);
            continue;
          }
          meta.isAlive = false;
          if (meta.ws.readyState === WebSocket.OPEN) {
            meta.ws.ping();
          }
        }
      }
    }, 25000);

    if (config.redisUrl) {
      await this.initRedis(config.redisUrl);
    }
  }

  async initRedis(redisUrl) {
    try {
      this.pubClient = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
      this.subClient = new Redis(redisUrl, { maxRetriesPerRequest: 2 });

      await this.subClient.psubscribe('krikbuzz:match:*');
      this.subClient.on('pmessage', (_pattern, _channel, raw) => {
        try {
          const envelope = JSON.parse(raw);
          if (envelope.originInstanceId === config.instanceId) return;
          this.deliverLocally(envelope.event);
        } catch {
          // Ignore malformed message
        }
      });
      this.redisReady = true;
    } catch (err) {
      console.warn('[wsHub] Redis unavailable, running single-instance mode:', err);
      this.redisReady = false;
    }
  }

  getRedisClient() {
    return this.redisReady ? this.pubClient : null;
  }

  isRedisConnected() {
    return this.redisReady;
  }

  getConnectionCount(matchId) {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const set of this.rooms.values()) total += set.size;
    return total;
  }

  async handleClientConnection(ws, matchId, sinceSeq, authenticated = false) {
    const match = await getMatchById(matchId);
    if (!match) {
      ws.send(JSON.stringify({ type: 'error', error: `Match '${matchId}' not found` }));
      ws.close(1008, 'Match not found');
      return;
    }

    const meta = {
      ws,
      matchId,
      authenticated,
      replaying: true,
      lastSentSeq: sinceSeq,
      pendingLiveEvents: [],
      isAlive: true,
    };

    if (!this.rooms.has(matchId)) {
      this.rooms.set(matchId, new Set());
    }
    this.rooms.get(matchId).add(meta);

    ws.on('pong', () => {
      meta.isAlive = true;
    });
    ws.on('close', () => {
      this.rooms.get(matchId)?.delete(meta);
    });
    ws.on('error', () => {
      this.rooms.get(matchId)?.delete(meta);
    });

    try {
      const missedBalls = await getBallsSince(matchId, sinceSeq);
      const cycleBalls = await getBallsForCycle(matchId, match.currentCycle);
      const currentScoreboard = computeScoreboard(match, cycleBalls);

      for (const ball of missedBalls) {
        if (meta.ws.readyState !== WebSocket.OPEN) break;
        if (ball.seq > meta.lastSentSeq) {
          meta.ws.send(
            JSON.stringify({
              type: 'ball',
              ...ball,
              scoreboard: currentScoreboard,
            })
          );
          meta.lastSentSeq = ball.seq;
        }
      }

      while (meta.pendingLiveEvents.length > 0 && meta.ws.readyState === WebSocket.OPEN) {
        const queued = meta.pendingLiveEvents.shift();
        if (queued.type === 'chat' && !meta.authenticated) continue;
        if (queued.type === 'ball') {
          if (queued.seq > meta.lastSentSeq) {
            meta.ws.send(JSON.stringify(queued));
            meta.lastSentSeq = queued.seq;
          }
        } else {
          meta.ws.send(JSON.stringify(queued));
        }
      }

      meta.replaying = false;

      if (meta.ws.readyState === WebSocket.OPEN) {
        const [summaries, chat] = await Promise.all([
          getInningsSummaries(matchId, match.currentCycle),
          meta.authenticated ? getRecentChatMessages(matchId, 40) : Promise.resolve([]),
        ]);
        meta.ws.send(
          JSON.stringify({
            type: 'snapshot',
            match,
            scoreboard: currentScoreboard,
            summaries,
            chat,
            replayedCount: missedBalls.length,
            instanceId: config.instanceId,
          })
        );
      }
    } catch (err) {
      meta.replaying = false;
      console.error('[wsHub] Replay error:', err);
    }
  }

  publish(event) {
    this.deliverLocally(event);

    if (this.redisReady && this.pubClient) {
      const channel = `krikbuzz:match:${event.matchId}`;
      void this.pubClient
        .publish(
          channel,
          JSON.stringify({
            originInstanceId: config.instanceId,
            event,
          })
        )
        .catch(() => {});
    }
  }

  deliverLocally(event) {
    const clients = this.rooms.get(event.matchId);
    if (!clients || clients.size === 0) return;

    const serialized = JSON.stringify(event);

    for (const meta of clients) {
      if (meta.ws.readyState !== WebSocket.OPEN) continue;

      if (meta.replaying) {
        meta.pendingLiveEvents.push(event);
        continue;
      }

      if (event.type === 'chat' && !meta.authenticated) continue;

      if (event.type === 'ball') {
        if (event.seq <= meta.lastSentSeq) continue;
        meta.lastSentSeq = event.seq;
      }

      meta.ws.send(serialized);
    }
  }

  async close() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const clients of this.rooms.values()) {
      for (const meta of clients) {
        meta.ws.terminate();
      }
    }
    this.rooms.clear();
    if (this.wss) {
      await new Promise((resolve) => this.wss.close(() => resolve()));
      this.wss = null;
    }
    if (this.subClient) {
      await this.subClient.quit().catch(() => {});
      this.subClient = null;
    }
    if (this.pubClient) {
      await this.pubClient.quit().catch(() => {});
      this.pubClient = null;
    }
    this.redisReady = false;
  }
}

export const wsHub = new WsHub();
