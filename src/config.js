import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const envPath = path.join(rootDir, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export const config = {
  rootDir,
  publicDir: path.join(rootDir, 'public'),
  dataDir: path.join(rootDir, 'data'),
  port: Number(process.env.PORT || 4000),
  instanceId: process.env.INSTANCE_ID || crypto.randomUUID().slice(0, 8),
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-production',
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  sqlitePath: process.env.SQLITE_PATH || path.join(rootDir, 'data', 'krikbuzz.db'),
  redisUrl: (process.env.REDIS_URL || '').trim(),
  aiProvider: (process.env.AI_PROVIDER || 'groq').trim().toLowerCase(),
  aiApiKey: (
    process.env.AI_API_KEY ||
    process.env.GROQ_API_KEY ||
    process.env.OPENROUTER_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim(),
  aiModel: (process.env.AI_MODEL || '').trim(),
  simulatorIntervalMs: Math.min(3000, Math.max(400, Number(process.env.SIMULATOR_INTERVAL_MS || 2000))),
  demoOvers: Math.max(2, Number(process.env.DEMO_OVERS || 6)),
  roanuzProjectKey: (process.env.ROANUZ_PROJECT_KEY || '').trim(),
  roanuzApiKey: (
    process.env.ROANUZ_API_KEY ||
    (String(process.env.CRICKET_API_KEY || '').startsWith('RS5:') ? process.env.CRICKET_API_KEY : '')
  ).trim(),
  cricketApiKey: (
    String(process.env.CRICKET_API_KEY || '').startsWith('RS5:') ? '' : (process.env.CRICKET_API_KEY || '')
  ).trim(),
  liveScoreCacheMs: Math.max(30000, Number(process.env.LIVE_SCORE_CACHE_MS || 300000)),
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminName: (process.env.ADMIN_NAME || '').trim(),
  vapidPublicKey: (process.env.VAPID_PUBLIC_KEY || '').trim(),
  vapidPrivateKey: (process.env.VAPID_PRIVATE_KEY || '').trim(),
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:support@krikbuzz.live',
};
