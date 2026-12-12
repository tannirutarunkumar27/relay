import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useSession } from '../store';
import { Button } from '../ui';

export default function Login() {
  const { user, login, orgs } = useSession();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ email: 'demo@relay.dev', password: 'password123', name: '', orgName: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user && orgs.length) return <Navigate to={`/o/${orgs[0].id}/dashboard`} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const body = mode === 'login' ? { email: form.email, password: form.password } : form;
      const r = await api<{ token: string }>(`/auth/${mode}`, { method: 'POST', body });
      await login(r.token);
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.details?.[0] ? `${e2.details[0].path}: ${e2.details[0].message}` : e2.message);
    } finally { setBusy(false); }
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="auth">
      <div className="auth-hero">
        <div className="brand"><span className="brand-mark">R</span> Relay</div>
        <div>
          <h1>Ship work, not tickets.</h1>
          <ul style={{ paddingLeft: 18, marginTop: 24 }}>
            <li>Boards, backlogs & sprints for every team</li>
            <li>Service desk with SLAs that enforce themselves</li>
            <li>RQL — search anything in one line</li>
            <li>No-code automations and realtime everywhere</li>
          </ul>
        </div>
        <small style={{ opacity: 0.7 }}>Demo: demo@relay.dev / password123</small>
      </div>
      <div className="auth-form">
        <form onSubmit={submit} noValidate>
          <h1>{mode === 'login' ? 'Welcome back' : 'Create your workspace'}</h1>
          {mode === 'register' && (
            <>
              <div className="field"><label htmlFor="name">Full name</label><input id="name" className="input" value={form.name} onChange={set('name')} required /></div>
              <div className="field"><label htmlFor="org">Workspace name</label><input id="org" className="input" value={form.orgName} onChange={set('orgName')} placeholder="Acme Inc" /></div>
            </>
          )}
          <div className="field"><label htmlFor="email">Email</label><input id="email" className="input" type="email" autoComplete="email" value={form.email} onChange={set('email')} required /></div>
          <div className="field"><label htmlFor="pw">Password</label><input id="pw" className="input" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={form.password} onChange={set('password')} required minLength={8} /></div>
          {error && <div className="field-error" role="alert">{error}</div>}
          <Button variant="primary" size="lg" loading={busy} type="submit">{mode === 'login' ? 'Sign in' : 'Create account'}</Button>
          <Button variant="ghost" type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }}>
            {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
          </Button>
        </form>
      </div>
    </div>
  );
}
