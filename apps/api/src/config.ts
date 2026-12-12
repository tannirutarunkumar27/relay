import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default('postgres://postgres@localhost:5432/relay'),
  DATABASE_REPLICA_URL: z.string().optional(), // read replica for analytics/search
  DB_POOL_MAX: z.coerce.number().default(20),
  REDIS_URL: z.string().default('redis://localhost:6379'), // set to '' or 'none' to disable Redis (in-memory fallback, single-instance semantics)
  DB_SSL: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'), // TLS to Postgres without CA verification (managed poolers)
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-please'),
  JWT_TTL: z.string().default('12h'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  RATE_LIMIT_PER_MIN: z.coerce.number().default(600),
  WORKER_BATCH: z.coerce.number().default(100),
});

export const config = schema.parse(process.env);
if (config.NODE_ENV === 'production' && config.JWT_SECRET.startsWith('dev-only')) {
  throw new Error('JWT_SECRET must be set in production');
}
