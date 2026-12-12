import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.js';
import { HttpError, forbidden } from './errors.js';
import { one, pool } from './db.js';

export type Role = 'owner' | 'admin' | 'member' | 'viewer';
const RANK: Record<Role, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

export interface AuthUser { id: string; email: string; name: string }

declare module 'fastify' {
  interface FastifyRequest { user: AuthUser; orgRole?: Role; orgId?: string }
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, 11);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

export function signToken(u: AuthUser) {
  return jwt.sign({ sub: u.id, email: u.email, name: u.name }, config.JWT_SECRET, {
    expiresIn: config.JWT_TTL as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): AuthUser {
  const p = jwt.verify(token, config.JWT_SECRET) as jwt.JwtPayload;
  return { id: p.sub!, email: p.email, name: p.name };
}

export async function requireAuth(req: FastifyRequest, _reply: FastifyReply) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) throw new HttpError(401, 'unauthorized', 'Missing bearer token');
  try {
    req.user = verifyToken(h.slice(7));
  } catch {
    throw new HttpError(401, 'unauthorized', 'Invalid or expired token');
  }
}

/** Resolve the caller's role in an org, enforcing a minimum. Membership is the tenant boundary. */
export async function requireOrgRole(req: FastifyRequest, orgId: string, min: Role = 'viewer'): Promise<Role> {
  const m = await one<{ role: Role }>(pool,
    'select role from memberships where org_id = $1 and user_id = $2', [orgId, req.user.id]);
  if (!m) throw forbidden('Not a member of this organization');
  if (RANK[m.role] < RANK[min]) throw forbidden(`Requires ${min} role`);
  req.orgRole = m.role;
  req.orgId = orgId;
  return m.role;
}

/** Look up a project's org and enforce role. */
export async function requireProjectRole(req: FastifyRequest, projectId: string, min: Role = 'viewer') {
  const p = await one<{ org_id: string }>(pool, 'select org_id from projects where id = $1', [projectId]);
  if (!p) throw new HttpError(404, 'not_found', 'Project not found');
  await requireOrgRole(req, p.org_id, min);
  return p.org_id;
}
