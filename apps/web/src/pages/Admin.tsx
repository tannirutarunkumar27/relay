import { useState, type FormEvent } from 'react';
import { api, ApiError, type AdminUser } from '../api';
import { useData, useSession } from '../store';
import { Button, Icon, Modal, useToast } from '../ui';

function Secret({ title, username, password, onClose }: { title: string; username: string; password: string; onClose: () => void }) {
  const toast = useToast();
  return (
    <Modal title={title} onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>Share this with <b>{username}</b>. It is shown only once, and they can change it in Settings.</p>
      <div className="secret">{password}</div>
      <div className="row"><Button onClick={() => { void navigator.clipboard?.writeText(password); toast('Copied'); }}><Icon name="copy" />Copy</Button><div className="grow" /><Button variant="primary" onClick={onClose}>Done</Button></div>
    </Modal>
  );
}

export default function Admin() {
  const { user } = useSession();
  const toast = useToast();
  const q = useData((signal) => api<{ items: AdminUser[] }>('/admin/users', { signal }), []);
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ title: string; username: string; password: string } | null>(null);
  const [f, setF] = useState({ username: '', name: '', role: 'user' });
  const [err, setErr] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try {
      const r = await api<{ user: AdminUser; temporaryPassword: string }>('/admin/users', { method: 'POST', body: f });
      setCreating(false); setF({ username: '', name: '', role: 'user' });
      setSecret({ title: 'Account created', username: r.user.username, password: r.temporaryPassword });
      void q.reload(true);
    } catch (e2) { const ae = e2 as ApiError; setErr(ae.details?.[0]?.message ?? ae.message); }
  };
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); void q.reload(true); } catch (e) { toast((e as ApiError).message, 'error'); } };

  return (
    <>
      <header className="page-head">
        <div className="grow"><h1>Users</h1><div className="sub">Create accounts, reset passwords, or switch an account off. You can't see anyone's tickets.</div></div>
        <Button variant="primary" onClick={() => setCreating(true)}><Icon name="plus" />New user</Button>
      </header>
      <div className="panel" style={{ padding: '4px 24px' }}>
        {q.data?.items.map((u) => (
          <div className="urow" key={u.id}>
            <div style={{ minWidth: 0 }}>
              <div className="row wrap"><b>{u.name}</b><span className="subtle">{u.username}</span>
                {u.role === 'admin' && <span className="chip on">Admin</span>}{!u.is_active && <span className="chip late">Switched off</span>}</div>
              <div className="subtle" style={{ fontSize: 13 }}>{u.ticket_count} ticket{u.ticket_count === 1 ? '' : 's'}</div>
            </div>
            <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
              <Button small onClick={() => act(async () => { const r = await api<{ temporaryPassword: string }>(`/admin/users/${u.id}/reset-password`, { method: 'POST' }); setSecret({ title: 'New password', username: u.username, password: r.temporaryPassword }); })}><Icon name="key" />Reset password</Button>
              {u.id !== user!.id && <Button small danger={u.is_active} onClick={() => act(() => api(`/admin/users/${u.id}`, { method: 'PATCH', body: { isActive: !u.is_active } }))}>{u.is_active ? 'Switch off' : 'Switch on'}</Button>}
            </div>
          </div>
        ))}
        {!q.data && <div className="empty">{q.error ? q.error.message : 'Loading…'}</div>}
      </div>

      {creating && (
        <Modal title="New user" onClose={() => setCreating(false)}>
          <form className="col" style={{ gap: 14 }} onSubmit={create}>
            <div className="field"><label htmlFor="au">Username</label><input id="au" className="input" autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required /></div>
            <div className="field"><label htmlFor="an">Name</label><input id="an" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></div>
            <div className="field"><label htmlFor="ar">Role</label><select id="ar" className="select" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="user">User</option><option value="admin">Admin</option></select></div>
            {err && <div className="error" role="alert">{err}</div>}
            <Button variant="primary" type="submit">Create account</Button>
          </form>
        </Modal>
      )}
      {secret && <Secret {...secret} onClose={() => setSecret(null)} />}
    </>
  );
}
