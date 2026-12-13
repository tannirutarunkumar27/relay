import { many, pool } from './db.js';
import { config } from './config.js';
import { emailEnabled, sendEmail } from './mailer.js';
import { pushEnabled, sendPushToUser } from './push.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function describeOffset(min: number) {
  if (min < 0) return 'Reminder';
  if (min === 0) return 'Due now';
  if (min % 1440 === 0) return `Due in ${min / 1440} day${min === 1440 ? '' : 's'}`;
  if (min % 60 === 0) return `Due in ${min / 60} hour${min === 60 ? '' : 's'}`;
  return `Due in ${min} minutes`;
}

export function formatDue(due: Date, tz: string) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(due);
}

/**
 * Sends every due reminder on the channels that are available: phone push (if the user registered a device)
 * and email (only for users who switched it on). Safe to call concurrently (rows are claimed with SKIP LOCKED)
 * and repeatedly (idempotent: a reminder is stamped once any channel delivered it).
 */
export async function sendDueReminders() {
  const result = { sent: 0, skipped: 0, failed: 0 };
  const c = await pool.connect();
  try {
    await c.query('begin');
    const rows = await many(c, `
      select r.id, r.offset_min, r.fire_at, r.attempts, t.id as ticket_id, t.number, t.title, t.due_at, t.phase,
             u.id as user_id, u.reminder_email, u.email_reminders, u.timezone,
             (select count(*)::int from push_subscriptions p where p.user_id = u.id) as push_devices
        from reminders r join tickets t on t.id = r.ticket_id join users u on u.id = t.owner_id
       where r.sent_at is null and r.fire_at <= now() and t.deleted_at is null
       order by r.fire_at limit 50 for update of r skip locked`);
    for (const r of rows) {
      const skip = async (why: string) => { await c.query('update reminders set sent_at = now(), last_error = $2 where id = $1', [r.id, `skipped: ${why}`]); result.skipped++; };
      if (r.phase !== 'open' && r.phase !== 'in_progress') { await skip('ticket no longer open'); continue; }
      if (Date.now() - new Date(r.fire_at).getTime() > 6 * 3600_000) { await skip('too old'); continue; }
      const wantsPush = pushEnabled() && r.push_devices > 0;
      const wantsEmail = r.email_reminders && !!r.reminder_email && emailEnabled();
      if (!wantsPush && !wantsEmail) { await skip('no notification channel is set up'); continue; }

      const label = describeOffset(r.offset_min);
      const when = r.due_at ? formatDue(new Date(r.due_at), r.timezone) : 'no deadline';
      const url = `${config.APP_URL}/?ticket=${r.ticket_id}`;
      let delivered = false;
      const errors: string[] = [];

      if (wantsPush) {
        const urgentSoon = r.offset_min >= 0 && r.offset_min <= 10;
        const p = await sendPushToUser(c, r.user_id,
          { title: `${label}: ${r.title}`, body: `TKT-${r.number}, ${when}`, url: `/?ticket=${r.ticket_id}`, tag: `reminder-${r.ticket_id}-${r.offset_min}` },
          { urgency: 'high', ttl: urgentSoon ? 300 : 1800 });
        if (p.sent > 0) delivered = true; else errors.push(`push: ${p.failed} failed, ${p.removed} removed`);
      }
      if (wantsEmail) {
        try {
          await sendEmail({
            to: r.reminder_email,
            subject: `⏰ ${label}: ${r.title} (TKT-${r.number})`,
            text: `${label}: ${r.title} (TKT-${r.number})\nDeadline: ${when}\nOpen: ${url}`,
            html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
              <p style="margin:0;color:#6b6b78;font-size:13px">TKT-${r.number} · ${esc(label)}</p>
              <h2 style="margin:8px 0 4px">${esc(r.title)}</h2>
              <p style="margin:0 0 20px;color:#43434e">Deadline: <b>${esc(when)}</b></p>
              <a href="${esc(url)}" style="background:#5b5bd6;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block">Open ticket</a></div>`,
          });
          delivered = true;
        } catch (e) { errors.push(`email: ${String(e).slice(0, 150)}`); }
      }
      if (delivered) { await c.query('update reminders set sent_at = now(), last_error = $2 where id = $1', [r.id, errors.join('; ') || null]); result.sent++; }
      else {
        const attempts = r.attempts + 1;
        await c.query('update reminders set attempts = $2, last_error = $3, sent_at = case when $2 >= 5 then now() end where id = $1', [r.id, attempts, errors.join('; ').slice(0, 300)]);
        result.failed++;
      }
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  return result;
}
