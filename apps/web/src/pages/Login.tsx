import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { ApiError } from '../api';
import { useSession } from '../store';
import { Button, FlipClock, Logo, useNow } from '../ui';

export default function Login() {
  const { user, login, register } = useSession();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow(1000);
  if (user) return <Navigate to="/" replace />;

  // Live time of day on departure-board tiles: the same tiles that count down to your deadlines.
  const d = new Date(now);
  const secsToday = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { if (mode === 'login') await login(username, password); else await register(username, name, password); }
    catch (err) { const ae = err as ApiError; setError(ae.details?.[0] ? ae.details[0].message : ae.message); }
    finally { setBusy(false); }
  };
  return (
    <main className="auth">
      <div className="auth-card">
        <div className="row"><Logo size={40} /><h1>Relay</h1></div>
        <div className="auth-clock" aria-hidden><FlipClock ms={secsToday * 1000} /></div>
        <p className="muted" style={{ margin: 0, fontSize: '1.1rem' }}>Every deadline that matters, in one place.</p>
        <form className="col" style={{ gap: 14 }} onSubmit={submit}>
          {mode === 'register' && <div className="field"><label htmlFor="n">Your name</label>
            <input id="n" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required /></div>}
          <div className="field"><label htmlFor="u">Username</label>
            <input id="u" className="input" autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus={mode === 'login'} /></div>
          <div className="field"><label htmlFor="p">Password</label>
            <input id="p" className="input" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 10 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} required />
            {mode === 'register' && <span className="subtle" style={{ fontSize: 13 }}>At least 10 characters.</span>}</div>
          {error && <div className="error" role="alert">{error}</div>}
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</Button>
          <Button variant="quiet" type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }}>
            {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}</Button>
        </form>
      </div>
    </main>
  );
}
