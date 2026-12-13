import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.js';
import { HttpError, forbidden } from './errors.js';
import { one, pool } from './db.js';

export type Role = 'admin' | 'user';
export interface AuthUser { id: string; username: string; name: string; role: Role }

declare module 'fastify' {
  interface FastifyRequest { user: AuthUser }
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, 11);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

/** Strong, unambiguous random password (no 0/O/1/l/I). */
export function generatePassword(length = 16) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join('');
}

export function signToken(u: AuthUser) {
  return jwt.sign({ sub: u.id, username: u.username, role: u.role }, config.JWT_SECRET, {
    expiresIn: config.JWT_TTL as jwt.SignOptions['expiresIn'],
  });
}

/** Verifies the bearer token, then re-checks the user in the DB so disabling an account takes effect immediately. */
export async function requireAuth(req: FastifyRequest, _reply: FastifyReply) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) throw new HttpError(401, 'unauthorized', 'Missing bearer token');
  let sub: string;
  try {
    sub = (jwt.verify(h.slice(7), config.JWT_SECRET) as jwt.JwtPayload).sub!;
  } catch {
    throw new HttpError(401, 'unauthorized', 'Invalid or expired token');
  }
  const u = await one<AuthUser & { is_active: boolean }>(pool,
    'select id, username::text as username, name, role, is_active from users where id = $1', [sub]);
  if (!u || !u.is_active) throw new HttpError(401, 'unauthorized', 'Account not available');
  req.user = { id: u.id, username: u.username, name: u.name, role: u.role };
}

export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  await requireAuth(req, reply);
  if (req.user.role !== 'admin') throw forbidden('Admins only');
}
