# Krikbuzz Live — System Architecture

## Overview

Krikbuzz Live serves a semantic HTML5/CSS3/vanilla-JS Progressive Web App and a Node.js + Express + native WebSocket backend from a single origin, enabling sub-second live score updates, ordered reconnect replay, grounded AI analysis, and multi-instance Redis scaling.

```mermaid
flowchart LR
  Client["Mobile / Desktop PWA (HTML + JS + SW + WS)"]
  Client -->|"REST /api/*"| Express["Express API Router"]
  Client <-->|"WS /ws?matchId=demo&since=seq"| WsHub["WsHub (Replay Queue + Fan-out)"]
  Sim["Demo Simulator (2s loop + Admin /simulate)"] -->|"Atomic seq + Match State"| DB[("PostgreSQL / SQLite")]
  Sim -->|"Async non-blocking"| AI["AI Service (LLM + Grounding Verifier)"]
  Sim -->|"Immediate ball event"| WsHub
  AI -->|"Async commentary & summary"| DB
  AI -->|"Commentary / Summary event"| WsHub
  WsHub <-->|"G1 Pub/Sub: krikbuzz:match:*"| Redis[("Redis Pub/Sub + Leader Lock")]
  Sim -->|"Wicket event"| Push["Web Push (VAPID)"]
```

---

## Data Model

1. **`users`**: `id`, `email` (unique), `name`, `password_hash` (`scrypt` salt:hash), `role` (`fan` | `admin`), `created_at`.
2. **`matches`**: `id`, `title`, `format`, `team_a`, `team_b`, `overs_per_innings`, `status`, `current_innings`, `current_cycle`, `target`, `result_text`, `simulator_active`, `latest_seq`, `created_at`.
3. **`balls`**: `id`, `match_id`, `cycle`, `seq` (`UNIQUE(match_id, seq)`), `innings`, `over_num`, `ball_in_over`, `legal`, `batsman`, `non_striker`, `bowler`, `runs`, `runs_bat`, `extras`, `extra_type`, `is_wicket`, `wicket_type`, `dismissed_player`, `total_runs`, `total_wickets`, `overs_display`, `commentary`, `created_at`.
4. **`predictions`**: `id`, `match_id`, `cycle`, `user_id`, `user_name`, `innings`, `over_num`, `bucket`, `actual_runs`, `actual_bucket`, `points`, `scored`, `created_at` with `UNIQUE(match_id, cycle, user_id, innings, over_num)`.
5. **`chat_messages`**: `id`, `match_id`, `user_id`, `user_name`, `user_role`, `text`, `created_at`.
6. **`innings_summaries`**: `id`, `match_id`, `cycle`, `innings`, `batting_team`, `score_summary`, `highlights_json`, `created_at`.
7. **`push_subscriptions`**: `id`, `endpoint` (unique), `p256dh`, `auth`, `match_id`, `created_at`.

---

## Key Engineering Guarantees & Trade-offs

### 1. Reconnect Replay Without Gaps or Duplicates
- Every ball gets an atomically incremented integer `seq` on the match row inside a DB transaction (`insertBallAndAdvanceMatch`).
- When the `demo` match finishes both innings and loops, `current_cycle` increments while `latest_seq` never resets, keeping `seq` monotonic forever.
- On `/ws?matchId=<id>&since=<seq>`, `WsHub` sets `replaying = true`, buffers any live balls arriving during replay into `pendingLiveEvents`, streams missed DB rows `WHERE seq > since ORDER BY seq ASC`, flushes `pendingLiveEvents` keeping only `seq > lastSentSeq`, and transitions to `live`.

### 2. Stopping the AI From Inventing Stats
- **Ball Commentary (`M6a`)**: Receives only that delivery's JSON; `verifyCommentaryNumbersGrounded()` rejects any commentary containing numbers absent from that delivery and falls back to template generation.
- **Ask the Match (`M6b`)**: The LLM acts purely as a structured query classifier (`TOP_SCORER`, `TOP_WICKET_TAKER`, `PLAYER_STATS`, `BOUNDARIES`, `EXTRAS`, `TARGET_CHASE`, `SCORE_STATUS`, `LAST_BALL`, or `UNSUPPORTED`). Deterministic SQL/engine computation builds the exact answer and attaches clickable ball **Receipts** (`#seq`). Out-of-scope questions are refused immediately.

### 3. What Breaks First at 100,000 Fans
1. **Single-Process WebSocket Memory & Fan-out CPU**: Pre-serializing once per ball (`JSON.stringify(event)` in `WsHub.deliverLocally`) removes `O(N)` serialization overhead, while Redis Pub/Sub (`G1`) allows horizontal scaling behind a WebSocket load balancer.
2. **DB Reconnect Storms**: Caching recent balls in a Redis Sorted Set (`ZRANGEBYSCORE`) prevents 50k concurrent reconnects from hammering PostgreSQL.
3. **Global Chat Flood**: Sharding fan chat into rooms and batching broadcasts every 250ms prevents client DOM thrashing.
