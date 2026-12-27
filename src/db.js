import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { hashPassword } from './auth.js';
import { config } from './config.js';

const { Pool } = pg;

let pgPool = null;
let sqliteDb = null;
let dbMode = 'sqlite';

export function getDbMode() {
  return dbMode;
}

function mapMatchRow(row) {
  return {
    id: String(row.id),
    title: String(row.title),
    format: String(row.format),
    teamA: String(row.team_a),
    teamB: String(row.team_b),
    teamAShort: String(row.team_a_short),
    teamBShort: String(row.team_b_short),
    oversPerInnings: Number(row.overs_per_innings),
    status: String(row.status),
    currentInnings: Number(row.current_innings),
    currentCycle: Number(row.current_cycle),
    target: row.target !== null && row.target !== undefined ? Number(row.target) : null,
    resultText: row.result_text !== null && row.result_text !== undefined ? String(row.result_text) : null,
    simulatorActive: Number(row.simulator_active) === 1 || row.simulator_active === true,
    latestSeq: Number(row.latest_seq),
    createdAt: String(row.created_at),
  };
}

function mapBallRow(row) {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    seq: Number(row.seq),
    innings: Number(row.innings),
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    legal: Number(row.legal) === 1 || row.legal === true,
    batsman: String(row.batsman),
    nonStriker: String(row.non_striker),
    bowler: String(row.bowler),
    runs: Number(row.runs),
    runsBat: Number(row.runs_bat),
    extras: Number(row.extras),
    extraType: String(row.extra_type),
    isWicket: Number(row.is_wicket) === 1 || row.is_wicket === true,
    wicketType: row.wicket_type ? String(row.wicket_type) : null,
    dismissedPlayer: row.dismissed_player ? String(row.dismissed_player) : null,
    totalRuns: Number(row.total_runs),
    totalWickets: Number(row.total_wickets),
    oversDisplay: String(row.overs_display),
    commentary: row.commentary !== null && row.commentary !== undefined ? String(row.commentary) : null,
    createdAt: String(row.created_at),
  };
}

function mapPredictionRow(row) {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    userId: String(row.user_id),
    userName: String(row.user_name),
    innings: Number(row.innings),
    over: Number(row.over_num),
    bucket: String(row.bucket),
    actualRuns: row.actual_runs !== null && row.actual_runs !== undefined ? Number(row.actual_runs) : null,
    actualBucket: row.actual_bucket ? String(row.actual_bucket) : null,
    points: row.points !== null && row.points !== undefined ? Number(row.points) : null,
    scored: Number(row.scored) === 1 || row.scored === true,
    createdAt: String(row.created_at),
  };
}

function mapChatRow(row) {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    userId: String(row.user_id),
    userName: String(row.user_name),
    userRole: String(row.user_role) === 'admin' ? 'admin' : 'fan',
    text: String(row.text),
    createdAt: String(row.created_at),
  };
}

function mapSummaryRow(row) {
  let highlights = [];
  try {
    const parsed = JSON.parse(String(row.highlights_json));
    if (Array.isArray(parsed)) highlights = parsed.map(String);
  } catch {
    highlights = [];
  }
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    innings: Number(row.innings),
    battingTeam: String(row.batting_team),
    scoreSummary: String(row.score_summary),
    highlights,
    createdAt: String(row.created_at),
  };
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    format TEXT NOT NULL,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    team_a_short TEXT NOT NULL,
    team_b_short TEXT NOT NULL,
    overs_per_innings INTEGER NOT NULL,
    status TEXT NOT NULL,
    current_innings INTEGER NOT NULL DEFAULT 1,
    current_cycle INTEGER NOT NULL DEFAULT 1,
    target INTEGER,
    result_text TEXT,
    simulator_active INTEGER NOT NULL DEFAULT 1,
    latest_seq INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS balls (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    cycle INTEGER NOT NULL DEFAULT 1,
    seq INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over_num INTEGER NOT NULL,
    ball_in_over INTEGER NOT NULL,
    legal INTEGER NOT NULL,
    batsman TEXT NOT NULL,
    non_striker TEXT NOT NULL,
    bowler TEXT NOT NULL,
    runs INTEGER NOT NULL,
    runs_bat INTEGER NOT NULL,
    extras INTEGER NOT NULL,
    extra_type TEXT NOT NULL,
    is_wicket INTEGER NOT NULL,
    wicket_type TEXT,
    dismissed_player TEXT,
    total_runs INTEGER NOT NULL,
    total_wickets INTEGER NOT NULL,
    overs_display TEXT NOT NULL,
    commentary TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, seq)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq)`,
  `CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_seq ON balls(match_id, cycle, seq)`,
  `CREATE TABLE IF NOT EXISTS predictions (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    cycle INTEGER NOT NULL DEFAULT 1,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_name TEXT NOT NULL,
    innings INTEGER NOT NULL,
    over_num INTEGER NOT NULL,
    bucket TEXT NOT NULL,
    actual_runs INTEGER,
    actual_bucket TEXT,
    points INTEGER,
    scored INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, cycle, user_id, innings, over_num)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_predictions_match_over ON predictions(match_id, cycle, innings, over_num)`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_name TEXT NOT NULL,
    user_role TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS innings_summaries (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    cycle INTEGER NOT NULL DEFAULT 1,
    innings INTEGER NOT NULL,
    batting_team TEXT NOT NULL,
    score_summary TEXT NOT NULL,
    highlights_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, cycle, innings)
  )`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    match_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
];

export async function initDb(overrideSqlitePath) {
  if (config.databaseUrl && !overrideSqlitePath) {
    dbMode = 'postgres';
    pgPool = new Pool({
      connectionString: config.databaseUrl,
      ssl:
        config.databaseUrl.includes('localhost') || config.databaseUrl.includes('127.0.0.1')
          ? false
          : { rejectUnauthorized: false },
    });
    for (const stmt of SCHEMA_STATEMENTS) {
      await pgPool.query(stmt);
    }
  } else {
    dbMode = 'sqlite';
    const targetPath = overrideSqlitePath || config.sqlitePath;
    if (targetPath !== ':memory:') {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    }
    const { DatabaseSync } = await import('node:sqlite');
    sqliteDb = new DatabaseSync(targetPath);
    sqliteDb.exec('PRAGMA journal_mode = WAL;');
    sqliteDb.exec('PRAGMA foreign_keys = ON;');
    for (const stmt of SCHEMA_STATEMENTS) {
      sqliteDb.exec(stmt);
    }
  }

  await seedInitialData();
}

export async function closeDb() {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
}

async function syncAdminFromEnv() {
  const legacyDemoEmails = ['fan@krikbuzz.live', 'admin@krikbuzz.live'].filter(
    (em) => em !== config.adminEmail
  );

  if (dbMode === 'postgres' && pgPool) {
    if (legacyDemoEmails.length > 0) {
      await pgPool.query('DELETE FROM users WHERE email = ANY($1::text[])', [legacyDemoEmails]);
    }
    if (config.adminEmail) {
      await pgPool.query("DELETE FROM users WHERE role = 'admin' AND email <> $1", [
        config.adminEmail,
      ]);
    }
  } else {
    for (const em of legacyDemoEmails) {
      sqliteDb.prepare('DELETE FROM users WHERE email = ?').run(em);
    }
    if (config.adminEmail) {
      sqliteDb
        .prepare("DELETE FROM users WHERE role = 'admin' AND email <> ?")
        .run(config.adminEmail);
    }
  }

  if (!config.adminEmail || !config.adminPassword) return;

  const adminName = config.adminName || 'Admin';
  const adminHash = hashPassword(config.adminPassword);
  const existing = await getUserByEmail(config.adminEmail);

  if (!existing) {
    await createUser({
      email: config.adminEmail,
      name: adminName,
      passwordHash: adminHash,
      role: 'admin',
    });
    return;
  }

  if (dbMode === 'postgres' && pgPool) {
    await pgPool.query(
      "UPDATE users SET name = $1, password_hash = $2, role = 'admin' WHERE id = $3",
      [adminName, adminHash, existing.id]
    );
  } else {
    sqliteDb
      .prepare("UPDATE users SET name = ?, password_hash = ?, role = 'admin' WHERE id = ?")
      .run(adminName, adminHash, existing.id);
  }
}

async function seedInitialData() {
  const now = new Date().toISOString();

  await syncAdminFromEnv();

  if (!(await getMatchById('demo'))) {
    await createMatch({
      id: 'demo',
      title: 'India Mavericks vs Mumbai Thunder · Live Blitz',
      format: `T${config.demoOvers}`,
      teamA: 'India Mavericks',
      teamB: 'Mumbai Thunder',
      teamAShort: 'IND-M',
      teamBShort: 'MUM-T',
      oversPerInnings: config.demoOvers,
      status: 'live',
      simulatorActive: true,
      createdAt: now,
    });
  }

  if (!(await getMatchById('ind-vs-aus'))) {
    await createMatch({
      id: 'ind-vs-aus',
      title: 'India vs Australia · 3rd T20I',
      format: 'T20',
      teamA: 'India',
      teamB: 'Australia',
      teamAShort: 'IND',
      teamBShort: 'AUS',
      oversPerInnings: 20,
      status: 'live',
      simulatorActive: false,
      createdAt: now,
    });
  }
}

export async function getUserByEmail(email) {
  const normalized = email.trim().toLowerCase();
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query('SELECT * FROM users WHERE email = $1', [normalized]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      passwordHash: String(row.password_hash),
      role: row.role === 'admin' ? 'admin' : 'fan',
      createdAt: String(row.created_at),
    };
  }
  const row = sqliteDb.prepare('SELECT * FROM users WHERE email = ?').get(normalized);
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    passwordHash: String(row.password_hash),
    role: row.role === 'admin' ? 'admin' : 'fan',
    createdAt: String(row.created_at),
  };
}

export async function getUserById(id) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query('SELECT * FROM users WHERE id = $1', [id]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      passwordHash: String(row.password_hash),
      role: row.role === 'admin' ? 'admin' : 'fan',
      createdAt: String(row.created_at),
    };
  }
  const row = sqliteDb.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    passwordHash: String(row.password_hash),
    role: row.role === 'admin' ? 'admin' : 'fan',
    createdAt: String(row.created_at),
  };
}

export async function createUser(input) {
  const id = crypto.randomUUID();
  const normalized = input.email.trim().toLowerCase();
  const now = new Date().toISOString();

  if (dbMode === 'postgres' && pgPool) {
    await pgPool.query(
      'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [id, normalized, input.name.trim(), input.passwordHash, input.role, now]
    );
  } else {
    sqliteDb
      .prepare(
        'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, normalized, input.name.trim(), input.passwordHash, input.role, now);
  }

  return {
    id,
    email: normalized,
    name: input.name.trim(),
    passwordHash: input.passwordHash,
    role: input.role,
    createdAt: now,
  };
}

export async function listMatches() {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query('SELECT * FROM matches ORDER BY created_at ASC');
    return res.rows.map(mapMatchRow);
  }
  return sqliteDb.prepare('SELECT * FROM matches ORDER BY created_at ASC').all().map(mapMatchRow);
}

export async function getMatchById(id) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query('SELECT * FROM matches WHERE id = $1', [id]);
    return res.rows[0] ? mapMatchRow(res.rows[0]) : null;
  }
  const row = sqliteDb.prepare('SELECT * FROM matches WHERE id = ?').get(id);
  return row ? mapMatchRow(row) : null;
}

export async function createMatch(input) {
  const createdAt = input.createdAt || new Date().toISOString();
  if (dbMode === 'postgres' && pgPool) {
    await pgPool.query(
      `INSERT INTO matches (id, title, format, team_a, team_b, team_a_short, team_b_short, overs_per_innings, status, current_innings, current_cycle, target, result_text, simulator_active, latest_seq, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, 1, NULL, NULL, $10, 0, $11)`,
      [
        input.id,
        input.title,
        input.format,
        input.teamA,
        input.teamB,
        input.teamAShort,
        input.teamBShort,
        input.oversPerInnings,
        input.status,
        input.simulatorActive ? 1 : 0,
        createdAt,
      ]
    );
  } else {
    sqliteDb
      .prepare(
        `INSERT INTO matches (id, title, format, team_a, team_b, team_a_short, team_b_short, overs_per_innings, status, current_innings, current_cycle, target, result_text, simulator_active, latest_seq, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, NULL, NULL, ?, 0, ?)`
      )
      .run(
        input.id,
        input.title,
        input.format,
        input.teamA,
        input.teamB,
        input.teamAShort,
        input.teamBShort,
        input.oversPerInnings,
        input.status,
        input.simulatorActive ? 1 : 0,
        createdAt
      );
  }
  return getMatchById(input.id);
}

export async function setSimulatorActive(matchId, active) {
  if (dbMode === 'postgres' && pgPool) {
    await pgPool.query('UPDATE matches SET simulator_active = $2 WHERE id = $1', [
      matchId,
      active ? 1 : 0,
    ]);
  } else {
    sqliteDb.prepare('UPDATE matches SET simulator_active = ? WHERE id = ?').run(active ? 1 : 0, matchId);
  }
  return getMatchById(matchId);
}

export async function resetMatchCycle(matchId) {
  if (dbMode === 'postgres' && pgPool) {
    await pgPool.query(
      `UPDATE matches
       SET current_cycle = current_cycle + 1,
           status = 'live',
           current_innings = 1,
           target = NULL,
           result_text = NULL
       WHERE id = $1`,
      [matchId]
    );
  } else {
    sqliteDb
      .prepare(
        `UPDATE matches
         SET current_cycle = current_cycle + 1,
             status = 'live',
             current_innings = 1,
             target = NULL,
             result_text = NULL
         WHERE id = ?`
      )
      .run(matchId);
  }
  return getMatchById(matchId);
}

export async function getBallsSince(matchId, sinceSeq) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
      [matchId, sinceSeq]
    );
    return res.rows.map(mapBallRow);
  }
  return sqliteDb
    .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(matchId, sinceSeq)
    .map(mapBallRow);
}

export async function getBallsForCycle(matchId, cycle) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
      [matchId, cycle]
    );
    return res.rows.map(mapBallRow);
  }
  return sqliteDb
    .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
    .all(matchId, cycle)
    .map(mapBallRow);
}

export async function insertBallAndAdvanceMatch(matchId, planned, initialCommentary = null) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  if (dbMode === 'postgres' && pgPool) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      const mRes = await client.query(
        `UPDATE matches
         SET latest_seq = latest_seq + 1,
             status = $2,
             current_innings = $3,
             target = $4,
             result_text = $5
         WHERE id = $1
         RETURNING *`,
        [matchId, planned.nextStatus, planned.nextInnings, planned.nextTarget, planned.resultText]
      );
      if (mRes.rows.length === 0) throw new Error(`Match ${matchId} not found`);
      const match = mapMatchRow(mRes.rows[0]);
      const seq = match.latestSeq;
      const cycle = match.currentCycle;

      const bRes = await client.query(
        `INSERT INTO balls (
           id, match_id, cycle, seq, innings, over_num, ball_in_over, legal,
           batsman, non_striker, bowler, runs, runs_bat, extras, extra_type,
           is_wicket, wicket_type, dismissed_player, total_runs, total_wickets,
           overs_display, commentary, created_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           $9, $10, $11, $12, $13, $14, $15,
           $16, $17, $18, $19, $20,
           $21, $22, $23
         ) RETURNING *`,
        [
          id,
          matchId,
          cycle,
          seq,
          planned.innings,
          planned.over,
          planned.ballInOver,
          planned.legal ? 1 : 0,
          planned.batsman,
          planned.nonStriker,
          planned.bowler,
          planned.runs,
          planned.runsBat,
          planned.extras,
          planned.extraType,
          planned.isWicket ? 1 : 0,
          planned.wicketType,
          planned.dismissedPlayer,
          planned.totalRuns,
          planned.totalWickets,
          planned.oversDisplay,
          initialCommentary,
          createdAt,
        ]
      );
      await client.query('COMMIT');
      return { ball: mapBallRow(bRes.rows[0]), match };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  sqliteDb.exec('BEGIN IMMEDIATE');
  try {
    const row = sqliteDb.prepare('SELECT latest_seq, current_cycle FROM matches WHERE id = ?').get(matchId);
    if (!row) throw new Error(`Match ${matchId} not found`);
    const seq = Number(row.latest_seq) + 1;
    const cycle = Number(row.current_cycle);

    sqliteDb
      .prepare(
        `UPDATE matches
         SET latest_seq = ?, status = ?, current_innings = ?, target = ?, result_text = ?
         WHERE id = ?`
      )
      .run(seq, planned.nextStatus, planned.nextInnings, planned.nextTarget, planned.resultText, matchId);

    sqliteDb
      .prepare(
        `INSERT INTO balls (
           id, match_id, cycle, seq, innings, over_num, ball_in_over, legal,
           batsman, non_striker, bowler, runs, runs_bat, extras, extra_type,
           is_wicket, wicket_type, dismissed_player, total_runs, total_wickets,
           overs_display, commentary, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        matchId,
        cycle,
        seq,
        planned.innings,
        planned.over,
        planned.ballInOver,
        planned.legal ? 1 : 0,
        planned.batsman,
        planned.nonStriker,
        planned.bowler,
        planned.runs,
        planned.runsBat,
        planned.extras,
        planned.extraType,
        planned.isWicket ? 1 : 0,
        planned.wicketType,
        planned.dismissedPlayer,
        planned.totalRuns,
        planned.totalWickets,
        planned.oversDisplay,
        initialCommentary,
        createdAt
      );

    sqliteDb.exec('COMMIT');
    const updatedMatch = await getMatchById(matchId);
    const ballRow = sqliteDb.prepare('SELECT * FROM balls WHERE id = ?').get(id);
    return { ball: mapBallRow(ballRow), match: updatedMatch };
  } catch (err) {
    sqliteDb.exec('ROLLBACK');
    throw err;
  }
}

export async function updateBallCommentary(matchId, seq, commentary) {
  if (dbMode === 'postgres' && pgPool) {
    await pgPool.query('UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2', [
      matchId,
      seq,
      commentary,
    ]);
    return;
  }
  sqliteDb
    .prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?')
    .run(commentary, matchId, seq);
}

export async function createPrediction(input) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      `INSERT INTO predictions (
         id, match_id, cycle, user_id, user_name, innings, over_num, bucket, scored, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9)
       RETURNING *`,
      [
        id,
        input.matchId,
        input.cycle,
        input.userId,
        input.userName,
        input.innings,
        input.over,
        input.bucket,
        createdAt,
      ]
    );
    return mapPredictionRow(res.rows[0]);
  }

  sqliteDb
    .prepare(
      `INSERT INTO predictions (
         id, match_id, cycle, user_id, user_name, innings, over_num, bucket, scored, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .run(
      id,
      input.matchId,
      input.cycle,
      input.userId,
      input.userName,
      input.innings,
      input.over,
      input.bucket,
      createdAt
    );

  return mapPredictionRow(sqliteDb.prepare('SELECT * FROM predictions WHERE id = ?').get(id));
}

export async function getUserPredictions(matchId, cycle, userId) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      `SELECT * FROM predictions
       WHERE match_id = $1 AND cycle = $2 AND user_id = $3
       ORDER BY innings ASC, over_num ASC`,
      [matchId, cycle, userId]
    );
    return res.rows.map(mapPredictionRow);
  }
  return sqliteDb
    .prepare(
      `SELECT * FROM predictions
       WHERE match_id = ? AND cycle = ? AND user_id = ?
       ORDER BY innings ASC, over_num ASC`
    )
    .all(matchId, cycle, userId)
    .map(mapPredictionRow);
}

export async function getUnscoredPredictionsForOver(matchId, cycle, innings, over) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      `SELECT * FROM predictions
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND scored = 0`,
      [matchId, cycle, innings, over]
    );
    return res.rows.map(mapPredictionRow);
  }
  return sqliteDb
    .prepare(
      `SELECT * FROM predictions
       WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND scored = 0`
    )
    .all(matchId, cycle, innings, over)
    .map(mapPredictionRow);
}

export async function markPredictionScored(predictionId, actualRuns, actualBucket, points) {
  if (dbMode === 'postgres' && pgPool) {
    await pgPool.query(
      `UPDATE predictions
       SET actual_runs = $2, actual_bucket = $3, points = $4, scored = 1
       WHERE id = $1`,
      [predictionId, actualRuns, actualBucket, points]
    );
    return;
  }
  sqliteDb
    .prepare(
      `UPDATE predictions
       SET actual_runs = ?, actual_bucket = ?, points = ?, scored = 1
       WHERE id = ?`
    )
    .run(actualRuns, actualBucket, points, predictionId);
}

export async function getLeaderboard(matchId) {
  const mapEntry = (r, idx) => ({
    rank: idx + 1,
    userId: String(r.user_id),
    name: String(r.name),
    points: Number(r.points),
    exactHits: Number(r.exact_hits),
    closeHits: Number(r.close_hits),
    totalPredictions: Number(r.total_predictions),
  });

  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      `SELECT
         user_id,
         MAX(user_name) AS name,
         COALESCE(SUM(COALESCE(points, 0)), 0) AS points,
         COALESCE(SUM(CASE WHEN points = 10 THEN 1 ELSE 0 END), 0) AS exact_hits,
         COALESCE(SUM(CASE WHEN points = 3 THEN 1 ELSE 0 END), 0) AS close_hits,
         COUNT(*) AS total_predictions
       FROM predictions
       WHERE match_id = $1
       GROUP BY user_id
       ORDER BY points DESC, exact_hits DESC, name ASC`,
      [matchId]
    );
    return res.rows.map(mapEntry);
  }

  return sqliteDb
    .prepare(
      `SELECT
         user_id,
         MAX(user_name) AS name,
         COALESCE(SUM(COALESCE(points, 0)), 0) AS points,
         COALESCE(SUM(CASE WHEN points = 10 THEN 1 ELSE 0 END), 0) AS exact_hits,
         COALESCE(SUM(CASE WHEN points = 3 THEN 1 ELSE 0 END), 0) AS close_hits,
         COUNT(*) AS total_predictions
       FROM predictions
       WHERE match_id = ?
       GROUP BY user_id
       ORDER BY points DESC, exact_hits DESC, name ASC`
    )
    .all(matchId)
    .map(mapEntry);
}

export async function createChatMessage(input) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [id, input.matchId, input.userId, input.userName, input.userRole, input.text, createdAt]
    );
    return mapChatRow(res.rows[0]);
  }

  sqliteDb
    .prepare(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, input.matchId, input.userId, input.userName, input.userRole, input.text, createdAt);

  return mapChatRow(sqliteDb.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id));
}

export async function getRecentChatMessages(matchId, limit = 50) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      `SELECT * FROM (
         SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2
       ) sub ORDER BY created_at ASC`,
      [matchId, limit]
    );
    return res.rows.map(mapChatRow);
  }
  return sqliteDb
    .prepare(
      `SELECT * FROM (
         SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
       ) ORDER BY created_at ASC`
    )
    .all(matchId, limit)
    .map(mapChatRow);
}

export async function upsertInningsSummary(input) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const highlightsJson = JSON.stringify(input.highlights);

  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      `INSERT INTO innings_summaries (
         id, match_id, cycle, innings, batting_team, score_summary, highlights_json, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (match_id, cycle, innings)
       DO UPDATE SET score_summary = EXCLUDED.score_summary, highlights_json = EXCLUDED.highlights_json
       RETURNING *`,
      [
        id,
        input.matchId,
        input.cycle,
        input.innings,
        input.battingTeam,
        input.scoreSummary,
        highlightsJson,
        createdAt,
      ]
    );
    return mapSummaryRow(res.rows[0]);
  }

  sqliteDb
    .prepare(
      `INSERT INTO innings_summaries (
         id, match_id, cycle, innings, batting_team, score_summary, highlights_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (match_id, cycle, innings)
       DO UPDATE SET score_summary = excluded.score_summary, highlights_json = excluded.highlights_json`
    )
    .run(
      id,
      input.matchId,
      input.cycle,
      input.innings,
      input.battingTeam,
      input.scoreSummary,
      highlightsJson,
      createdAt
    );

  return mapSummaryRow(
    sqliteDb
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? AND innings = ?')
      .get(input.matchId, input.cycle, input.innings)
  );
}

export async function getInningsSummaries(matchId, cycle) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      'SELECT * FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY innings ASC',
      [matchId, cycle]
    );
    return res.rows.map(mapSummaryRow);
  }
  return sqliteDb
    .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC')
    .all(matchId, cycle)
    .map(mapSummaryRow);
}

export async function savePushSubscription(input) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, match_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (endpoint)
       DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, match_id = EXCLUDED.match_id
       RETURNING *`,
      [id, input.endpoint, input.p256dh, input.auth, input.matchId, createdAt]
    );
    return res.rows[0];
  }

  sqliteDb
    .prepare(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, match_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint)
       DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, match_id = excluded.match_id`
    )
    .run(id, input.endpoint, input.p256dh, input.auth, input.matchId, createdAt);

  return sqliteDb.prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?').get(input.endpoint);
}

export async function getPushSubscriptionsForMatch(matchId) {
  if (dbMode === 'postgres' && pgPool) {
    const res = await pgPool.query(
      "SELECT * FROM push_subscriptions WHERE match_id = $1 OR match_id = 'all'",
      [matchId]
    );
    return res.rows;
  }
  return sqliteDb
    .prepare("SELECT * FROM push_subscriptions WHERE match_id = ? OR match_id = 'all'")
    .all(matchId);
}

export async function deletePushSubscription(endpoint) {
  if (dbMode === 'postgres' && pgPool) {
    await pgPool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
    return;
  }
  sqliteDb.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}
