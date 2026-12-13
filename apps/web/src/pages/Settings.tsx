import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, type User } from '../api';
import { enableNotifications, notifPermission } from '../lib/alerts';
import { currentSubscription, disablePush, enablePush, isIos, isStandalone, pushSupported } from '../lib/push';
import ThemeButton from '../ui/ThemeButton';
import Appearance from './Appearance';
import CategoriesPanel from './CategoriesPanel';
import { useSession } from '../store';
import { Button, Icon, useToast } from '../ui';

const ZONES = Array.from(new Set(['Asia/Kolkata', ...Intl.supportedValuesOf('timeZone')]));

export default function Settings() {
  const { user, setUser, logout } = useSession();
  const u = user!;
  const toast = useToast();
  const [name, setName] = useState(u.name);
  const [tz, setTz] = useState(u.timezone);
  const [email, setEmail] = useState(u.reminder_email ?? '');
  const [perm, setPerm] = useState(notifPermission());
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [pushOn, setPushOn] = useState(false);
  useEffect(() => { void currentSubscription().then((s) => setPushOn(!!s)); }, []);
  const togglePush = async (on: boolean) => {
    setBusy('push');
    try {
      if (on) { const r = await enablePush(); if (r === 'ok') { setPushOn(true); setPerm(notifPermission()); toast('Phone notifications are on'); } else { setPerm(notifPermission()); toast(r === 'denied' ? 'Notifications are blocked. Allow them for this site in your browser settings.' : "This browser can't receive phone notifications.", 'error'); } }
      else { await disablePush(); setPushOn(false); toast('Phone notifications are off'); }
    } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(''); }
  };
  const sendTest = async () => {
    setBusy('test');
    try { const r = await api<{ sent: number }>('/push/test', { method: 'POST' }); toast(r.sent ? 'Test sent. It should arrive in a few seconds.' : 'No device is registered yet. Turn phone notifications on first.', r.sent ? 'info' : 'error'); }
    catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(''); }
  };

  const patch = async (body: Record<string, unknown>, label: string) => {
    setBusy(label);
    try { setUser(await api<User>('/me', { method: 'PATCH', body })); toast('Saved'); }
    catch (e) { const ae = e as ApiError; toast(ae.details?.[0] ? `${ae.details[0].path}: ${ae.details[0].message}` : ae.message, 'error'); }
    finally { setBusy(''); }
  };
  const changePassword = async (e: FormEvent) => {
    e.preventDefault(); setPwError(null); setBusy('pw');
    try { await api('/me/password', { method: 'POST', body: { current: cur, next } }); setCur(''); setNext(''); toast('Password changed'); }
    catch (err) { setPwError((err as ApiError).details?.[0]?.message ?? (err as ApiError).message); }
    finally { setBusy(''); }
  };

  return (
    <>
      <header className="page-head"><div className="grow"><h1>Settings</h1><div className="sub">Signed in as {u.username}{u.role === 'admin' ? ', admin' : ''}</div></div><ThemeButton /></header>

      <Appearance />
      <CategoriesPanel />

      <form className="panel" onSubmit={(e) => { e.preventDefault(); void patch({ name, timezone: tz }, 'profile'); }}>
        <h2>Profile</h2>
        <div className="field"><label htmlFor="nm">Name</label><input id="nm" className="input" value={name} onChange={(e) => setName(e.target.value)} required /></div>
        <div className="field"><label htmlFor="tz">Time zone</label>
          <select id="tz" className="select" value={tz} onChange={(e) => setTz(e.target.value)}>{ZONES.map((z) => <option key={z}>{z}</option>)}</select>
          <span className="subtle" style={{ fontSize: 13 }}>All deadlines are shown in this time zone.</span></div>
        <div><Button variant="primary" type="submit" disabled={busy === 'profile'}>Save profile</Button></div>
      </form>

      <section className="panel" aria-labelledby="alerts-h">
        <h2 id="alerts-h">Alerts</h2>
        <div className="row wrap" style={{ gap: 12 }}>
          <Icon name="bell" />
          <div className="grow"><b>On this device</b><div className="muted" style={{ fontSize: 14 }}>
            {perm === 'granted' ? 'On. You get a sound and a notification when a deadline arrives (while Relay is open).' : perm === 'denied' ? 'Blocked in your browser settings. Allow notifications for this site to turn it on.' : perm === 'unsupported' ? "This browser doesn't support notifications." : 'Get a sound and a notification when a deadline arrives.'}</div></div>
          {perm === 'default' && <Button onClick={async () => setPerm((await enableNotifications()) as typeof perm)}>Turn on</Button>}
        </div>
        <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
        <label className="switch">
          <input type="checkbox" checked={pushOn} disabled={!u.push_available || !pushSupported() || busy === 'push'} onChange={(e) => void togglePush(e.target.checked)} />
          <span className="track" aria-hidden />
          <span><b>Phone notifications</b><span className="muted" style={{ display: 'block', fontSize: 14 }}>Get a push on this phone when a deadline is near, even when Relay is closed.</span></span>
        </label>
        {!u.push_available && <div className="subtle" style={{ fontSize: 14 }}>Phone notifications are not set up on this server yet.</div>}
        {u.push_available && !pushSupported() && <div className="subtle" style={{ fontSize: 14 }}>This browser can't receive phone notifications.</div>}
        {u.push_available && isIos() && !isStandalone() && <div className="conflict">On iPhone, tap Share, then “Add to Home Screen”, and open Relay from there. Only then can it ask for notifications.</div>}
        {pushOn && <div className="row wrap" style={{ gap: 8 }}><Button small onClick={() => void sendTest()} disabled={busy === 'test'}><Icon name="bell" />Send test notification</Button></div>}
        <div className="subtle" style={{ fontSize: 13 }}>Phone notifications can be delayed by battery savers. For a must-not-miss moment like Tatkal, also set a phone alarm.</div>
        <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
        <label className="switch">
          <input type="checkbox" checked={u.email_reminders} disabled={!u.email_available || busy === 'email'} onChange={(e) => void patch({ emailReminders: e.target.checked }, 'email')} />
          <span className="track" aria-hidden />
          <span><b>Email reminders</b><span className="muted" style={{ display: 'block', fontSize: 14 }}>Optional. Get an email before each deadline, even when Relay is closed.</span></span>
        </label>
        {!u.email_available && <div className="subtle" style={{ fontSize: 14 }}>Email isn't set up on this server yet, so this stays off. Alerts in the app still work.</div>}
        {u.email_reminders && u.email_available && (
          <form className="row wrap" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); void patch({ reminderEmail: email.trim() }, 'email'); }}>
            <input className="input" style={{ flex: '1 1 240px', width: 'auto' }} type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email address for reminders" required />
            <Button type="submit" disabled={busy === 'email'}>Save address</Button>
          </form>
        )}
      </section>

      <form className="panel" onSubmit={changePassword}>
        <h2>Password</h2>
        <div className="field"><label htmlFor="cp">Current password</label><input id="cp" className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></div>
        <div className="field"><label htmlFor="np">New password</label><input id="np" className="input" type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required />
          <span className="subtle" style={{ fontSize: 13 }}>At least 10 characters.</span></div>
        {pwError && <div className="error" role="alert">{pwError}</div>}
        <div><Button variant="primary" type="submit" disabled={busy === 'pw'}>Change password</Button></div>
      </form>

      <div className="panel"><h2>Session</h2><div><Button onClick={logout}><Icon name="out" />Sign out</Button></div></div>
    </>
  );
}
