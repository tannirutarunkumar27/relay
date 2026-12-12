import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { verifyToken } from '../auth.js';
import { many } from '../db.js';
import { createSubscriber } from '../redis.js';

/**
 * Realtime fan-out. Each API replica holds one Redis pattern subscription and forwards org events
 * to its locally connected sockets, so the WebSocket tier scales horizontally with no sticky state.
 */
export default async function realtimeRoutes(app: FastifyInstance) {
  const sockets = new Map<string, Set<WebSocket>>(); // orgId -> sockets
  const sub = createSubscriber();
  await sub.psubscribe('org:*:events');
  sub.on('pmessage', (_p, channel, message) => {
    const orgId = channel.split(':')[1];
    for (const ws of sockets.get(orgId) ?? []) if (ws.readyState === 1) ws.send(message);
  });
  app.addHook('onClose', async () => { sub.disconnect(); });

  app.get('/ws', { websocket: true }, async (socket, req) => {
    const token = (req.query as { token?: string }).token;
    let userId: string;
    try { userId = verifyToken(token ?? '').id; } catch { socket.close(4401, 'unauthorized'); return; }
    const orgs = await many(app.db, 'select org_id from memberships where user_id = $1', [userId]);
    for (const { org_id } of orgs) {
      if (!sockets.has(org_id)) sockets.set(org_id, new Set());
      sockets.get(org_id)!.add(socket);
    }
    const ping = setInterval(() => socket.ping(), 25_000);
    socket.on('close', () => {
      clearInterval(ping);
      for (const { org_id } of orgs) sockets.get(org_id)?.delete(socket);
    });
    socket.send(JSON.stringify({ topic: 'hello', userId }));
  });
}
