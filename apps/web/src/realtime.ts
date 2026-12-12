import { getToken } from './api';

type Listener = (ev: { topic: string; payload?: any; userId?: string }) => void;
const listeners = new Set<Listener>();
const statusListeners = new Set<(on: boolean) => void>();
let ws: WebSocket | null = null;
let retry = 0;
let stopped = true;
let connected = false;

/** Resilient WebSocket: exponential backoff with jitter, resubscribes automatically on reconnect. */
function connect() {
  const token = getToken();
  if (!token || stopped) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/api/v1/ws?token=${encodeURIComponent(token)}`);
  ws.onopen = () => { retry = 0; connected = true; statusListeners.forEach((l) => l(true)); };
  ws.onmessage = (m) => { try { const ev = JSON.parse(m.data); listeners.forEach((l) => l(ev)); } catch { /* ignore */ } };
  ws.onclose = (e) => {
    connected = false;
    statusListeners.forEach((l) => l(false));
    if (stopped || e.code === 4401) return;
    const delay = Math.min(30_000, 500 * 2 ** retry++) * (0.5 + Math.random() / 2);
    setTimeout(connect, delay);
  };
}

export const realtime = {
  start() { if (!stopped) return; stopped = false; connect(); },
  stop() { stopped = true; ws?.close(); ws = null; },
  on(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; },
  onStatus(l: (on: boolean) => void) { statusListeners.add(l); l(connected); return () => { statusListeners.delete(l); }; },
};
