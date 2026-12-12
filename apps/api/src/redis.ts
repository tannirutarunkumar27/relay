import { Redis } from 'ioredis';
import { config } from './config.js';

/** Minimal in-memory stand-in for the handful of commands Relay uses (cache, idempotency keys, publish no-op). */
class MemoryRedis {
  private store = new Map<string, { v: string; exp: number }>();
  private live(k: string) {
    const e = this.store.get(k);
    if (e && e.exp < Date.now()) { this.store.delete(k); return undefined; }
    return e;
  }
  async get(k: string) { return this.live(k)?.v ?? null; }
  async set(k: string, v: string, ...opts: (string | number)[]) {
    const ex = opts.indexOf('EX');
    if (opts.includes('NX') && this.live(k)) return null;
    this.store.set(k, { v, exp: ex >= 0 ? Date.now() + Number(opts[ex + 1]) * 1000 : Infinity });
    return 'OK';
  }
  async del(...ks: string[]) { ks.forEach((k) => this.store.delete(k)); return ks.length; }
  async keys(pattern: string) {
    const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
    return [...this.store.keys()].filter((k) => this.live(k) && re.test(k));
  }
  async publish() { return 0; }
  async ping() { return 'PONG'; }
  disconnect() {}
  on() { return this; }
}

export const hasRedis = !['', 'none', 'disabled'].includes(config.REDIS_URL.trim().toLowerCase());
export const redis: Redis = hasRedis
  ? new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false })
  : (new MemoryRedis() as unknown as Redis);
export const createSubscriber = () => new Redis(config.REDIS_URL);

export const channelFor = (orgId: string) => `org:${orgId}:events`;

/** Cache-aside helper with TTL; failures fall through to the source (Redis is never a SPOF). */
export async function cached<T>(key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit) as T;
  } catch { /* degrade gracefully */ }
  const value = await load();
  redis.set(key, JSON.stringify(value), 'EX', ttlSec).catch(() => {});
  return value;
}

export async function invalidate(pattern: string) {
  try {
    const keys = await redis.keys(pattern);
    if (keys.length) await redis.del(...keys);
  } catch { /* ignore */ }
}
