import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().default(4000),
  // Unset on Vercel → falls back to the project's production domain (see below).
  PUBLIC_API_URL: z.string().default(
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:4000',
  ),
  DASHBOARD_ORIGINS: z.string().default('http://localhost:3005,http://localhost:3000'),
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(10),
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_KEY must be 32 bytes, base64-encoded'),
  CHAT_RATE_LIMIT_PER_MINUTE: z.coerce.number().default(20),
  // Let knowledge sources point at localhost / private IPs. Defaults to on outside production so a
  // local API can be indexed during development; keep it off in production (SSRF protection).
  ALLOW_PRIVATE_SOURCE_URLS: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? process.env.NODE_ENV !== 'production' : v === 'true')),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:\n', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
env.PUBLIC_API_URL = env.PUBLIC_API_URL.trim().replace(/\/+$/, '');
// Browsers send origins without a path or trailing slash; tolerate either when pasted from the address bar.
export const dashboardOrigins = env.DASHBOARD_ORIGINS.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
