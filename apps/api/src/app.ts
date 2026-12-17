import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dashboardOrigins } from './env.js';
import { MAX_UPLOAD_MB } from './routes/admin.js';
import { ProviderError } from './ai/index.js';
import { HttpError } from './lib/http.js';
import { admin } from './routes/admin.js';
import { widget } from './routes/widget.js';

/** The Express app. src/index.ts runs it as a server; api/index.js exposes it to Vercel. */
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => res.json({ ok: true }));

// The API has no pages; say so instead of a bare 404 when someone opens its address.
app.get('/', (_req, res) =>
  res.json({ ok: true, service: 'AI Chatbot API', note: 'Open the dashboard to manage chatbots. Widget: /widget.js' }),
);

// Widget script, served from the API so the install snippet is one line.
// (On Vercel the same file is served as a static asset from public/widget.js.)
const here = path.dirname(fileURLToPath(import.meta.url));
const widgetDist = path.resolve(here, '../../../packages/widget/dist/widget.js');
app.get('/widget.js', cors(), (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.type('application/javascript').sendFile(widgetDist);
});

// Public widget API: any origin at the CORS layer; per-bot domain allow-list is enforced in the route.
app.use('/v1/widget', cors({ origin: true, methods: ['GET', 'POST'] }), widget);

// Admin API: dashboard origins only.
app.use('/v1/admin', cors({ origin: dashboardOrigins, credentials: false }), admin);

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof ProviderError) {
    const status = err.status === 401 || err.status === 403 ? 400 : 502;
    return res.status(status).json({ error: err.message });
  }
  if (err && typeof err === 'object' && 'code' in err && (err as any).code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: `File too large (max ${MAX_UPLOAD_MB} MB)` });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});


export default app;
