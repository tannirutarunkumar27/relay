import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import './styles/tokens.css';
import './styles/app.css';
import { SessionProvider, useSession } from './store';
import { Spinner, ToastProvider } from './ui';
import Login from './pages/Login';
import Shell from './pages/Shell';
import Dashboard from './pages/Dashboard';
import Board from './pages/Board';
import Backlog from './pages/Backlog';
import Search from './pages/Search';
import Automations from './pages/Automations';

document.documentElement.dataset.theme = localStorage.getItem('relay.theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

function Protected() {
  const { user, orgs, ready } = useSession();
  if (!ready) return <div className="empty" style={{ height: '100vh', alignContent: 'center' }}><Spinner /></div>;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={`/o/${orgs[0]?.id}/dashboard`} replace />;
}

function OrgRoutes() {
  const { user, orgs, ready } = useSession();
  const { orgId } = useParams();
  if (!ready) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (!orgs.some((o) => o.id === orgId)) return <Navigate to="/" replace />;
  return (
    <Shell>
      <Routes>
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="search" element={<Search />} />
        <Route path="p/:projectId/board" element={<Board />} />
        <Route path="p/:projectId/backlog" element={<Backlog />} />
        <Route path="p/:projectId/dashboard" element={<Dashboard />} />
        <Route path="p/:projectId/automations" element={<Automations />} />
        <Route path="*" element={<Navigate to="dashboard" replace />} />
      </Routes>
    </Shell>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <SessionProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/o/:orgId/*" element={<OrgRoutes />} />
            <Route path="*" element={<Protected />} />
          </Routes>
        </SessionProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
