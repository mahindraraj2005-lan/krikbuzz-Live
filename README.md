# Krikbuzz Live — Real-Time AI Cricket Match Centre

**Krikbuzz Live** is a mobile-first real-time cricket match centre built with clean HTML5, CSS3, vanilla JavaScript, Node.js, Express, and native WebSockets (`ws`).

---

## Feature Status

| Requirement | Status | Implementation |
| --- | --- | --- |
| **M1** Auth & Roles (`fan`, `admin`) | Complete | `src/auth.js`, `src/routes.js` (`scrypt` + JWT, server-enforced `fan` signup) |
| **M2** Sequenced Live Feed & Scorecard | Complete | `src/cricket.js`, `src/db.js` (legal overs, extras, strike rotation, run rate) |
| **M3** Realtime WS + Ordered Replay (`since=<seq>`) | Complete | `src/wsHub.js` (`/ws?matchId=<id>&since=<seq>` replay-before-live queue) |
| **M4** Over Predictions & Live Leaderboard | Complete | `src/routes.js`, `src/simulator.js` (auto-lock on over start, 10/3/0 scoring) |
| **M5** Fan Chat + Rate Limit + AI Moderation (422) | Complete | `src/routes.js`, `src/ai.js` (5 msgs/10s sliding window, HTTP 422) |
| **M6** Non-blocking AI Commentary & Grounded Ask | Complete | `src/ai.js` (ball-only commentary + number guard, query-selector Ask + ball receipts) |
| **M7** Mobile-First Responsive & Accessible UI | Complete | `public/index.html`, `public/style.css`, `public/app.js` |
| **Unique** Proof Mode, Receipts, Time Machine, Momentum Pulse | Complete | `public/app.js` (`Drop my network`, clickable `#seq` receipts, rewind slider, 12-ball pulse) |
| **G1** 2-Instance WS Scaling with Redis Pub/Sub | Complete | `src/wsHub.js`, `src/simulator.js`, `scripts/cluster.js` |
| **G2** AI Innings Summary (3 Highlights) | Complete | `src/ai.js`, `public/app.js` |
| **Bonus** Wicket Push Notifications | Complete | `src/push.js`, `public/sw.js` |
| **Bonus** PWA Offline Scorecard | Complete | `public/manifest.webmanifest`, `public/sw.js`, `public/app.js` |
| **Bonus** Voice "Ask the Match" | Complete | `public/app.js` (`SpeechRecognition` + `speechSynthesis`) |
| **Live Wire** World Scores & Split Batting/Bowling Scorecard | Complete | `src/liveScores.js` (`ESPNCricinfo RSS` + optional `CricketData`/`Roanuz`, `/api/live-matches`, fan poll) |

---

## Quick Setup

**Prerequisites:** Node.js `>= 22.14.0` (built-in `node:sqlite` runs locally with zero database setup).

```bash
npm install
cp .env.example .env
npm test
npm start
```

Runs `tests/unit.test.js` and `tests/contract.test.js` (`10/10` checks via `node --test`). Open `http://localhost:4000` in your browser.

---

## Roles & Authentication

- **Guest Preview:** Public read access to live scores, `/api/health`, `/api/matches`, `/api/matches/:id/balls`, and the `/ws` live ball stream (`401` on predictions, chat, Ask the match, and leaderboard).
- **Fan (`role: "fan"`):** Register via `Create account` (`POST /api/auth/signup`, minimum 8-character password; signup always creates a `fan`) or sign in via `POST /api/auth/login`. Unlocks predictions, leaderboard, fan chat, Ask AI, and poll votes.
- **Admin (`role: "admin"`):** Seeded on startup from `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` environment variables (stored as salted `scrypt` password hashes only). Admin sign-in checks matching name, email, and password and unlocks `/api/matches/:id/simulate` (`403` for fans).

---

## Required API & WebSocket Contract

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` → `201 { token, user }`
- `POST /api/auth/login` `{ email, password }` → `200 { token, user }`
- `GET /api/matches` → `{ matches: [...] }`
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }`
- `WebSocket /ws?matchId=<id>&since=<seq>` → `{ type: "ball", seq, ... }`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`0-5` | `6-10` | `11+`)
- `GET /api/matches/:id/leaderboard` → `{ leaderboard: [...] }`
- `POST /api/matches/:id/chat` `{ text }` (5 msgs / 10s rate limit; `422` on abusive content)
- `POST /api/matches/:id/ask` `{ question }` → `{ answer, grounded, refused }`
- `POST /api/matches/:id/simulate` (Admin Bearer token required; `403` for fans)

---

## AI Usage Log

| Feature | Approach & Guardrails |
| --- | --- |
| **Ball Commentary** | Generated asynchronously after WebSocket ball broadcast using only that delivery's JSON fields; never blocks the live feed. |
| **Ask the Match** | Stored balls are aggregated deterministically into `MatchFacts`; LLM replies pass through `verifyAnswerNumbersGrounded()` so ungrounded numbers are rejected and replaced by deterministic/refusal responses. |
| **Chat Moderation** | Instant lexical toxicity filter combined with optional LLM classification; abusive messages return HTTP `422` before storage or broadcast. |
| **Innings Summary** | Triggered when an innings concludes, producing 3 grounded highlights from the completed innings scorecard. |
