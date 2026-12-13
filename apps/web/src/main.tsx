import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles/tokens.css';
import './styles/app.css';
import { SessionProvider, useSession } from './store';
import { ToastProvider } from './ui';
import Login from './pages/Login';
import Shell from './pages/Shell';
import Focus from './pages/Focus';
import All from './pages/All';
import Settings from './pages/Settings';
import Admin from './pages/Admin';

document.documentElement.dataset.theme = localStorage.getItem('relay.theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

function Protected() {
  const { user, ready } = useSession();
  if (!ready) return <div className="auth" aria-busy="true" />;
  if (!user) return <Navigate to="/login" replace />;
  return <Shell />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <SessionProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Protected />}>
              <Route index element={<Focus />} />
              <Route path="all" element={<All />} />
              <Route path="settings" element={<Settings />} />
              <Route path="admin" element={<Admin />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </SessionProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
