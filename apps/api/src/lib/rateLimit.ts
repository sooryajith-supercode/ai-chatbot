import type { Request, Response, NextFunction } from 'express';

/**
 * Simple fixed-window in-memory limiter. Fine for a single instance;
 * swap for Redis/Upstash when running multiple API instances.
 */
export function rateLimit(perMinute: number, keyFn: (req: Request) => string) {
  const hits = new Map<string, { count: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, 60_000).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyFn(req);
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + 60_000 });
      return next();
    }
    if (++entry.count > perMinute) {
      res.setHeader('Retry-After', Math.ceil((entry.reset - now) / 1000));
      return res.status(429).json({ error: 'Too many messages. Please wait a moment.' });
    }
    next();
  };
}
