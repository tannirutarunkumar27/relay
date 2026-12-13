import * as webpush from 'web-push';
import { config } from './config.js';
import { many, type Db } from './db.js';

export const pushEnabled = () => config.VAPID_PUBLIC_KEY !== '' && config.VAPID_PRIVATE_KEY !== '';

export interface PushSub { id: string; endpoint: string; p256dh: string; auth: string }
export interface PushPayload { title: string; body: string; url: string; tag: string }
export interface PushOptions { urgency: 'high' | 'normal'; ttl: number }
export type PushTransport = (sub: PushSub, payload: PushPayload, opts: PushOptions) => Promise<void>;

let configured = false;
const defaultTransport: PushTransport = async (sub, payload, opts) => {
  if (!configured) {
    webpush.setVapidDetails(config.VAPID_SUBJECT || config.APP_URL, config.VAPID_PUBLIC_KEY, config.VAPID_PRIVATE_KEY);
    configured = true;
  }
  await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), { urgency: opts.urgency, TTL: opts.ttl });
};
let transport: PushTransport = defaultTransport;
/** Tests swap the transport so no real push service is contacted. */
export const setPushTransport = (t: PushTransport | null) => { transport = t ?? defaultTransport; };

/** Sends to every device the user registered. Dead subscriptions (404/410) are removed; other failures are counted. */
export async function sendPushToUser(db: Db, userId: string, payload: PushPayload, opts: PushOptions): Promise<{ sent: number; removed: number; failed: number }> {
  const subs = await many<PushSub>(db, 'select id, endpoint, p256dh, auth from push_subscriptions where user_id = $1', [userId]);
  const r = { sent: 0, removed: 0, failed: 0 };
  for (const s of subs) {
    try {
      await transport(s, payload, opts);
      await db.query('update push_subscriptions set last_success_at = now(), failure_count = 0, failed_at = null where id = $1', [s.id]);
      r.sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) { await db.query('delete from push_subscriptions where id = $1', [s.id]); r.removed++; }
      else { await db.query('update push_subscriptions set failure_count = failure_count + 1, failed_at = now() where id = $1', [s.id]); r.failed++; }
    }
  }
  return r;
}
