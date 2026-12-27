import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';
import { config } from './config.js';
import { deletePushSubscription, getPushSubscriptionsForMatch } from './db.js';

let publicKey = config.vapidPublicKey;
let privateKey = config.vapidPrivateKey;
let pushConfigured = false;

export function initPushService() {
  if (!publicKey || !privateKey) {
    const vapidPath = path.join(config.dataDir, 'vapid.json');
    try {
      if (fs.existsSync(vapidPath)) {
        const stored = JSON.parse(fs.readFileSync(vapidPath, 'utf8'));
        if (stored.publicKey && stored.privateKey) {
          publicKey = stored.publicKey;
          privateKey = stored.privateKey;
        }
      }
      if (!publicKey || !privateKey) {
        const generated = webpush.generateVAPIDKeys();
        publicKey = generated.publicKey;
        privateKey = generated.privateKey;
        fs.mkdirSync(config.dataDir, { recursive: true });
        fs.writeFileSync(vapidPath, JSON.stringify({ publicKey, privateKey }, null, 2));
      }
    } catch {
      const generated = webpush.generateVAPIDKeys();
      publicKey = generated.publicKey;
      privateKey = generated.privateKey;
    }
  }

  try {
    webpush.setVapidDetails(config.vapidSubject, publicKey, privateKey);
    pushConfigured = true;
  } catch (err) {
    console.warn('[push] Failed to configure VAPID details:', err);
    pushConfigured = false;
  }
}

export function getVapidPublicKey() {
  return publicKey;
}

export async function sendWicketPushNotifications(match, ball) {
  if (!pushConfigured || !ball.isWicket) return;

  const subs = await getPushSubscriptionsForMatch(match.id);
  if (subs.length === 0) return;

  const payload = JSON.stringify({
    id: crypto.randomUUID(),
    title: `WICKET! ${match.teamAShort} vs ${match.teamBShort}`,
    body: `${ball.dismissedPlayer || ball.batsman} is OUT (${ball.wicketType || 'wicket'}) to ${ball.bowler}! Score: ${ball.totalRuns}/${ball.totalWickets} (${ball.oversDisplay} ov)`,
    matchId: match.id,
    seq: ball.seq,
    url: `/?matchId=${encodeURIComponent(match.id)}`,
  });

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload
        );
      } catch (err) {
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await deletePushSubscription(sub.endpoint);
        }
      }
    })
  );
}
