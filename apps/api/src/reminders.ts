import { many, pool } from './db.js';
import { config } from './config.js';
import { emailEnabled, sendEmail } from './mailer.js';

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

/** Sends every due reminder email. Safe to call concurrently (rows are claimed with SKIP LOCKED) and repeatedly (idempotent). */
export async function sendDueReminders() {
  const result = { sent: 0, skipped: 0, failed: 0 };
  const c = await pool.connect();
  try {
    await c.query('begin');
    const rows = await many(c, `
      select r.id, r.offset_min, r.fire_at, r.attempts, t.id as ticket_id, t.number, t.title, t.due_at, t.phase, t.link_url,
             u.reminder_email, u.email_reminders, u.timezone
        from reminders r join tickets t on t.id = r.ticket_id join users u on u.id = t.owner_id
       where r.sent_at is null and r.fire_at <= now() and t.deleted_at is null
       order by r.fire_at limit 50 for update of r skip locked`);
    for (const r of rows) {
      const skip = async (why: string) => { await c.query('update reminders set sent_at = now(), last_error = $2 where id = $1', [r.id, `skipped: ${why}`]); result.skipped++; };
      if (r.phase !== 'open' && r.phase !== 'in_progress') { await skip('ticket no longer open'); continue; }
      if (Date.now() - new Date(r.fire_at).getTime() > 6 * 3600_000) { await skip('too old'); continue; }
      if (!r.email_reminders) { await skip('email reminders are off'); continue; }
      if (!r.reminder_email || !emailEnabled()) { await skip(!r.reminder_email ? 'no reminder email set' : 'email not configured'); continue; }
      const label = describeOffset(r.offset_min);
      const when = r.due_at ? formatDue(new Date(r.due_at), r.timezone) : 'no deadline';
      const url = `${config.APP_URL}/?ticket=${r.ticket_id}`;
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
        await c.query('update reminders set sent_at = now(), last_error = null where id = $1', [r.id]);
        result.sent++;
      } catch (e) {
        const attempts = r.attempts + 1;
        await c.query('update reminders set attempts = $2, last_error = $3, sent_at = case when $2 >= 5 then now() end where id = $1', [r.id, attempts, String(e).slice(0, 300)]);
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
