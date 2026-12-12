import { Redis } from 'ioredis';
import { config } from './config.js';

export const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false });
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
