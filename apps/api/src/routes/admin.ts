import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_CHAT_MODELS, EMBEDDING_MODELS } from '../ai/index.js';
import { env } from '../env.js';
import { decrypt, encrypt, maskKey } from '../lib/crypto.js';
import { SUPPORTED_EXTENSIONS } from '../lib/extract.js';
import { assertFetchableUrl } from '../lib/fetchUrl.js';
import { ah, HttpError } from '../lib/http.js';
import { db, DOCUMENTS_BUCKET } from '../lib/supabase.js';
import { assertWorkspaceMember, getBotForUser, requireUser } from '../middleware/auth.js';
import { failStaleSyncs, isSourceType, queueIngest } from '../services/ingest.js';
import { SOURCE_TYPES } from '../services/sources.js';
import { answerQuestion, BotForChat } from '../services/rag.js';

export const admin = Router();
admin.use(requireUser);

// Vercel rejects request bodies over 4.5 MB before they reach the function.
export const MAX_UPLOAD_MB = process.env.VERCEL ? 4 : 20;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 } });

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------
function safeMask(enc: string | null) {
  if (!enc) return null;
  try { return maskKey(decrypt(enc, env.ENCRYPTION_KEY)); } catch { return 'invalid'; }
}

/** Never send encrypted keys to the browser. */
function serializeBot(bot: any) {
  const { chat_api_key_enc, embedding_api_key_enc, ...rest } = bot;
  return {
    ...rest,
    chat_key_hint: safeMask(chat_api_key_enc),
    embedding_key_hint: safeMask(embedding_api_key_enc),
    effective_chat_model: rest.chat_model || DEFAULT_CHAT_MODELS[rest.chat_provider as keyof typeof DEFAULT_CHAT_MODELS],
    embedding_model: EMBEDDING_MODELS[rest.embedding_provider as keyof typeof EMBEDDING_MODELS],
    install_snippet: `<script src="${env.PUBLIC_API_URL}/widget.js" data-bot-key="${rest.public_key}" defer></script>`,
  };
}

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
}

function normalizeDomain(d: string) {
  return d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '');
}

// ---------------------------------------------------------------------
// Me & workspaces
// ---------------------------------------------------------------------
admin.get('/me', ah(async (req, res) => {
  const { data } = await db
    .from('workspace_members')
    .select('role, workspaces(id, name, created_at)')
    .eq('user_id', req.user!.id);
  res.json({
    user: req.user,
    workspaces: (data ?? []).map((m: any) => ({ ...m.workspaces, role: m.role })),
  });
}));

admin.post('/workspaces', ah(async (req, res) => {
  const body = parse(z.object({ name: z.string().min(1).max(100) }), req.body);
  const { data: ws, error } = await db.from('workspaces').insert({ name: body.name }).select().single();
  if (error) throw error;
  await db.from('workspace_members').insert({ workspace_id: ws.id, user_id: req.user!.id, role: 'owner' });
  res.status(201).json(ws);
}));

// ---------------------------------------------------------------------
// Bots
// ---------------------------------------------------------------------
admin.get('/workspaces/:wid/bots', ah(async (req, res) => {
  await assertWorkspaceMember(req.user!.id, req.params.wid);
  const { data, error } = await db.from('bots').select('*').eq('workspace_id', req.params.wid).order('created_at');
  if (error) throw error;
  res.json((data ?? []).map(serializeBot));
}));

const createBotSchema = z.object({
  name: z.string().min(1).max(100),
  website_url: z.string().url().optional().or(z.literal('')),
  site_type: z.enum(['dynamic', 'static', 'hybrid']).optional(),
  // Knowledge sources to create with the bot (indexed once an AI key is saved).
  sources: z.array(z.object({ type: z.enum(SOURCE_TYPES), url: z.string().url() })).max(10).default([]),
});

admin.post('/workspaces/:wid/bots', ah(async (req, res) => {
  await assertWorkspaceMember(req.user!.id, req.params.wid, ['owner', 'admin']);
  const body = parse(createBotSchema, req.body);
  const domain = body.website_url ? normalizeDomain(body.website_url) : null;
  const { data, error } = await db
    .from('bots')
    .insert({
      workspace_id: req.params.wid,
      name: body.name,
      website_url: body.website_url || null,
      site_type: body.site_type ?? siteTypeFor(body.sources.map((s) => s.type)),
      allowed_domains: domain ? [domain] : [],
      appearance: { title: body.name, greeting: `Hi! 👋 How can I help you today?`, primaryColor: '#4f46e5', position: 'right' },
    })
    .select()
    .single();
  if (error) throw error;
  for (const src of body.sources) {
    await assertFetchableUrl(src.url).catch((e) => { throw new HttpError(400, e.message); });
  }
  if (body.sources.length) {
    const rows = body.sources.map((src) => ({
      bot_id: data.id,
      type: src.type,
      title: defaultSourceTitle(src.type, src.url),
      source_url: src.url,
      metadata: SOURCE_DEFAULTS[src.type],
      status: 'pending',
    }));
    const { data: items, error: srcErr } = await db.from('knowledge_items').insert(rows).select('id');
    if (srcErr) throw srcErr;
    (items ?? []).forEach((r) => queueIngest(r.id));
  }
  res.status(201).json(serializeBot(data));
}));

admin.get('/bots/:botId', ah(async (req, res) => {
  const bot = await getBotForUser(req.user!.id, req.params.botId);
  res.json(serializeBot(bot));
}));

const updateBotSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  website_url: z.string().url().nullable().optional().or(z.literal('')),
  site_type: z.enum(['dynamic', 'static', 'hybrid']).nullable().optional(),
  allowed_domains: z.array(z.string()).max(20).optional(),
  is_active: z.boolean().optional(),
  chat_provider: z.enum(['openai', 'gemini', 'anthropic']).optional(),
  chat_model: z.string().max(100).nullable().optional(),
  chat_api_key: z.string().max(500).nullable().optional(),       // plaintext in, encrypted at rest; null clears
  embedding_provider: z.enum(['openai', 'gemini']).optional(),
  embedding_api_key: z.string().max(500).nullable().optional(),
  temperature: z.number().min(0).max(1).optional(),
  max_answer_tokens: z.number().int().min(50).max(4000).optional(),
  min_similarity: z.number().min(0).max(1).optional(),
  system_prompt: z.string().max(4000).nullable().optional(),
  fallback_message: z.string().min(1).max(500).optional(),
  appearance: z
    .object({
      title: z.string().max(60).optional(),
      subtitle: z.string().max(100).optional(),
      greeting: z.string().max(500).optional(),
      placeholder: z.string().max(100).optional(),
      primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      position: z.enum(['left', 'right']).optional(),
      launcherText: z.string().max(30).optional(),
      suggestedQuestions: z.array(z.string().max(120)).max(5).optional(),
      voice: z.boolean().optional(), // read-aloud + ask-by-voice in the widget (default on)
    })
    .optional(),
});

admin.patch('/bots/:botId', ah(async (req, res) => {
  const current: any = await getBotForUser(req.user!.id, req.params.botId);
  await assertWorkspaceMember(req.user!.id, current.workspace_id, ['owner', 'admin']);
  const body = parse(updateBotSchema, req.body);
  const { chat_api_key, embedding_api_key, ...rest } = body;
  const patch: Record<string, unknown> = { ...rest };

  // A saved key belongs to its provider: clear it when the provider changes without a new key.
  if (rest.chat_provider && rest.chat_provider !== current.chat_provider && chat_api_key === undefined) patch.chat_api_key_enc = null;
  if (rest.embedding_provider && rest.embedding_provider !== current.embedding_provider && embedding_api_key === undefined) patch.embedding_api_key_enc = null;
  if (chat_api_key !== undefined) patch.chat_api_key_enc = chat_api_key ? encrypt(chat_api_key.trim(), env.ENCRYPTION_KEY) : null;
  if (embedding_api_key !== undefined) patch.embedding_api_key_enc = embedding_api_key ? encrypt(embedding_api_key.trim(), env.ENCRYPTION_KEY) : null;
  if (rest.allowed_domains) patch.allowed_domains = [...new Set(rest.allowed_domains.map(normalizeDomain).filter(Boolean))];
  if (rest.appearance) patch.appearance = { ...(current.appearance ?? {}), ...rest.appearance };
  if (rest.website_url === '') patch.website_url = null;

  const { data, error } = await db.from('bots').update(patch).eq('id', req.params.botId).select().single();
  if (error) throw error;

  // Items that failed or waited for want of a key can be indexed now.
  if (chat_api_key || embedding_api_key) {
    const { data: waiting } = await db
      .from('knowledge_items')
      .select('id')
      .eq('bot_id', req.params.botId)
      .in('status', ['pending', 'error'])
      .eq('chunk_count', 0);
    (waiting ?? []).forEach((r) => queueIngest(r.id));
  }

  // Switching embedding provider invalidates every stored vector.
  const embeddingChanged = rest.embedding_provider && rest.embedding_provider !== current.embedding_provider;
  res.json({ ...serializeBot(data), reindex_required: Boolean(embeddingChanged) });
}));

admin.post('/bots/:botId/rotate-key', ah(async (req, res) => {
  const current: any = await getBotForUser(req.user!.id, req.params.botId);
  await assertWorkspaceMember(req.user!.id, current.workspace_id, ['owner', 'admin']);
  const { data, error } = await db
    .from('bots')
    .update({ public_key: crypto.randomBytes(18).toString('hex') })
    .eq('id', req.params.botId)
    .select()
    .single();
  if (error) throw error;
  res.json(serializeBot(data));
}));

admin.delete('/bots/:botId', ah(async (req, res) => {
  const current: any = await getBotForUser(req.user!.id, req.params.botId);
  await assertWorkspaceMember(req.user!.id, current.workspace_id, ['owner']);
  const { data: docs } = await db.from('knowledge_items').select('file_path').eq('bot_id', req.params.botId).not('file_path', 'is', null);
  const paths = (docs ?? []).map((d) => d.file_path as string);
  if (paths.length) await db.storage.from(DOCUMENTS_BUCKET).remove(paths);
  await db.from('bots').delete().eq('id', req.params.botId);
  res.status(204).end();
}));

/** Dashboard "test your bot" panel. Not stored as a conversation. */
admin.post('/bots/:botId/playground', ah(async (req, res) => {
  const bot = await getBotForUser<BotForChat>(req.user!.id, req.params.botId);
  const body = parse(
    z.object({
      message: z.string().min(1).max(2000),
      history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) })).max(20).default([]),
    }),
    req.body,
  );
  const result = await answerQuestion(bot, body.history, body.message);
  res.json(result);
}));

// ---------------------------------------------------------------------
// Knowledge
// ---------------------------------------------------------------------
const KNOWLEDGE_COLUMNS =
  'id, bot_id, type, title, content, metadata, file_name, mime_type, source_url, source_secret_enc, last_synced_at, status, error, chunk_count, created_at, updated_at';

/** Never send stored source headers (they often hold API tokens) to the browser. */
function serializeItem(item: any) {
  const { source_secret_enc, file_path, ...rest } = item;
  return { ...rest, has_headers: Boolean(source_secret_enc) };
}

admin.get('/bots/:botId/knowledge', ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  await failStaleSyncs(req.params.botId);
  let q = db.from('knowledge_items').select(KNOWLEDGE_COLUMNS).eq('bot_id', req.params.botId).order('created_at', { ascending: false });
  if (typeof req.query.type === 'string') q = q.in('type', req.query.type.split(','));
  const { data, error } = await q;
  if (error) throw error;
  // Don't ship full extracted document / fetched text in list views.
  res.json(
    (data ?? []).map((i: any) =>
      serializeItem(i.type === 'document' || isSourceType(i.type) ? { ...i, content: i.content ? `${i.content.slice(0, 300)}…` : null } : i),
    ),
  );
}));

const knowledgeSchema = z.object({
  type: z.enum(['company_info', 'product', 'service', 'faq', 'text']),
  title: z.string().min(1).max(300),
  content: z.string().max(50_000).default(''),
  metadata: z.record(z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).default({}),
});

admin.post('/bots/:botId/knowledge', ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  const body = parse(knowledgeSchema, req.body);
  const { data, error } = await db
    .from('knowledge_items')
    .insert({ ...body, bot_id: req.params.botId, status: 'pending' })
    .select(KNOWLEDGE_COLUMNS)
    .single();
  if (error) throw error;
  queueIngest(data.id);
  res.status(201).json(serializeItem(data));
}));

/** Bulk FAQ import: [{question, answer}] */
admin.post('/bots/:botId/knowledge/faqs/bulk', ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  const body = parse(
    z.object({ faqs: z.array(z.object({ question: z.string().min(1).max(300), answer: z.string().min(1).max(5000) })).min(1).max(500) }),
    req.body,
  );
  const rows = body.faqs.map((f) => ({ bot_id: req.params.botId, type: 'faq', title: f.question, content: f.answer, status: 'pending' }));
  const { data, error } = await db.from('knowledge_items').insert(rows).select('id');
  if (error) throw error;
  (data ?? []).forEach((r) => queueIngest(r.id));
  res.status(201).json({ created: data?.length ?? 0 });
}));

admin.post('/bots/:botId/documents', upload.single('file'), ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  const file = req.file;
  if (!file) throw new HttpError(400, 'No file uploaded (field name must be "file")');
  const ext = file.originalname.split('.').pop()?.toLowerCase() ?? '';
  if (!SUPPORTED_EXTENSIONS.includes(ext)) throw new HttpError(400, `Unsupported file type. Allowed: ${SUPPORTED_EXTENSIONS.join(', ')}`);

  const id = crypto.randomUUID();
  const safeName = file.originalname.replace(/[^\w.\-]+/g, '_');
  const path = `${req.params.botId}/${id}/${safeName}`;
  const { error: upErr } = await db.storage.from(DOCUMENTS_BUCKET).upload(path, file.buffer, { contentType: file.mimetype, upsert: false });
  if (upErr) throw new HttpError(500, `Upload failed: ${upErr.message}`);

  const title = (typeof req.body.title === 'string' && req.body.title.trim()) || file.originalname.replace(/\.[^.]+$/, '');
  const { data, error } = await db
    .from('knowledge_items')
    .insert({
      id,
      bot_id: req.params.botId,
      type: 'document',
      title,
      file_path: path,
      file_name: file.originalname,
      mime_type: file.mimetype,
      status: 'pending',
    })
    .select(KNOWLEDGE_COLUMNS)
    .single();
  if (error) throw error;
  queueIngest(id);
  res.status(201).json(serializeItem(data));
}));

// ---------------------------------------------------------------------
// Website sources: API endpoint, sitemap.xml, llms.txt
// ---------------------------------------------------------------------
const SOURCE_DEFAULTS: Record<(typeof SOURCE_TYPES)[number], Record<string, unknown>> = {
  api: { method: 'GET' },
  sitemap: { max_pages: 100 },
  llms_txt: { max_pages: 50 },
};

/** api only → dynamic, sitemap/llms.txt only → static, both → hybrid. */
function siteTypeFor(types: string[]): 'dynamic' | 'static' | 'hybrid' | null {
  const api = types.includes('api');
  const web = types.some((t) => t === 'sitemap' || t === 'llms_txt');
  return api && web ? 'hybrid' : api ? 'dynamic' : web ? 'static' : null;
}

function defaultSourceTitle(type: string, url: string) {
  const u = new URL(url);
  if (type === 'sitemap') return `Sitemap · ${u.host}`;
  if (type === 'llms_txt') return `${u.pathname.split('/').pop() || 'llms.txt'} · ${u.host}`;
  return `API · ${u.host}${u.pathname === '/' ? '' : u.pathname}`;
}

const headerName = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
const headersSchema = z
  .record(z.string().max(4000).regex(/^[^\r\n]*$/, 'header values cannot contain line breaks'))
  .refine((h) => Object.keys(h).length <= 20, 'at most 20 headers')
  .refine((h) => Object.keys(h).every((k) => headerName.test(k)), 'invalid header name');

const sourceBase = { url: z.string().url().max(2000), title: z.string().max(300).optional() };
const sourceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('api'),
    ...sourceBase,
    method: z.enum(['GET', 'POST']).default('GET'),
    body: z.string().max(20_000).optional(),
    items_path: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal('sitemap'),
    ...sourceBase,
    max_pages: z.number().int().min(1).max(500).default(100),
    path_prefix: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal('llms_txt'),
    ...sourceBase,
    follow_links: z.boolean().optional(),
    max_pages: z.number().int().min(0).max(300).default(50),
  }),
]);

/** Splits a validated source into row columns; everything but url/title goes to metadata. */
async function sourceRow(src: z.infer<typeof sourceSchema>, keepMeta: Record<string, unknown> = {}) {
  await assertFetchableUrl(src.url).catch((e) => { throw new HttpError(400, e.message); });
  const { type, url, title, ...config } = src;
  const metadata: Record<string, unknown> = {};
  if (keepMeta.last_sync) metadata.last_sync = keepMeta.last_sync;
  for (const [k, v] of Object.entries(config)) if (v !== undefined && v !== '') metadata[k] = v;
  return { type, source_url: url, title: title || defaultSourceTitle(type, url), metadata };
}

const encryptHeaders = (h: Record<string, string> | null | undefined) =>
  h && Object.keys(h).length ? encrypt(JSON.stringify(h), env.ENCRYPTION_KEY) : null;

admin.post('/bots/:botId/sources', ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  const src = parse(sourceSchema, req.body);
  const headers = req.body.headers === undefined ? undefined : parse(headersSchema, req.body.headers);
  const row = await sourceRow(src);
  const { data, error } = await db
    .from('knowledge_items')
    .insert({ ...row, bot_id: req.params.botId, source_secret_enc: encryptHeaders(headers), status: 'pending' })
    .select(KNOWLEDGE_COLUMNS)
    .single();
  if (error) throw error;
  queueIngest(data.id);
  res.status(201).json(serializeItem(data));
}));

/** Partial update. headers: object replaces the stored headers, null removes them, omitted keeps them. */
admin.patch('/sources/:id', ah(async (req, res) => {
  const item = await getItemForUser(req.user!.id, req.params.id);
  if (!isSourceType(item.type)) throw new HttpError(400, 'Not a website source');
  const { last_sync, ...stored } = item.metadata ?? {};
  const merged = { ...stored, type: item.type, url: item.source_url, title: item.title, ...req.body };
  delete merged.headers;
  const src = parse(sourceSchema, { ...merged, type: item.type });
  const row = await sourceRow(src, { last_sync });
  const patch: Record<string, unknown> = { ...row, status: 'pending' };
  delete patch.type;
  if (req.body.headers !== undefined) patch.source_secret_enc = req.body.headers === null ? null : encryptHeaders(parse(headersSchema, req.body.headers));
  const { data, error } = await db.from('knowledge_items').update(patch).eq('id', item.id).select(KNOWLEDGE_COLUMNS).single();
  if (error) throw error;
  queueIngest(item.id);
  res.json(serializeItem(data));
}));

async function getItemForUser(userId: string, itemId: string) {
  const { data: item } = await db.from('knowledge_items').select('*').eq('id', itemId).maybeSingle();
  if (!item) throw new HttpError(404, 'Knowledge item not found');
  await getBotForUser(userId, item.bot_id, 'id');
  return item;
}

admin.get('/knowledge/:id', ah(async (req, res) => {
  const item = await getItemForUser(req.user!.id, req.params.id);
  res.json(serializeItem(item));
}));

admin.patch('/knowledge/:id', ah(async (req, res) => {
  const item = await getItemForUser(req.user!.id, req.params.id);
  const body = parse(knowledgeSchema.partial().omit({ type: true }), req.body);
  if (item.type === 'document' && body.content !== undefined) throw new HttpError(400, 'Document text comes from the file; re-upload to change it.');
  if (isSourceType(item.type)) throw new HttpError(400, 'Edit website sources with PATCH /sources/:id.');
  const { data, error } = await db.from('knowledge_items').update({ ...body, status: 'pending' }).eq('id', item.id).select(KNOWLEDGE_COLUMNS).single();
  if (error) throw error;
  queueIngest(item.id);
  res.json(serializeItem(data));
}));

admin.delete('/knowledge/:id', ah(async (req, res) => {
  const item = await getItemForUser(req.user!.id, req.params.id);
  if (item.file_path) await db.storage.from(DOCUMENTS_BUCKET).remove([item.file_path]);
  await db.from('knowledge_items').delete().eq('id', item.id);
  res.status(204).end();
}));

admin.post('/knowledge/:id/reindex', ah(async (req, res) => {
  const item = await getItemForUser(req.user!.id, req.params.id);
  await db.from('knowledge_items').update({ status: 'pending' }).eq('id', item.id);
  queueIngest(item.id);
  res.json({ ok: true });
}));

admin.post('/bots/:botId/reindex', ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  const { data } = await db.from('knowledge_items').select('id').eq('bot_id', req.params.botId);
  await db.from('knowledge_items').update({ status: 'pending' }).eq('bot_id', req.params.botId);
  (data ?? []).forEach((r) => queueIngest(r.id));
  res.json({ queued: data?.length ?? 0 });
}));

// ---------------------------------------------------------------------
// Conversations & unanswered questions
// ---------------------------------------------------------------------
admin.get('/bots/:botId/conversations', ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const offset = Number(req.query.offset) || 0;
  const { data, error, count } = await db
    .from('conversations')
    .select('*', { count: 'exact' })
    .eq('bot_id', req.params.botId)
    .gt('message_count', 0)
    .order('last_message_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  res.json({ items: data ?? [], total: count ?? 0 });
}));

admin.get('/conversations/:id/messages', ah(async (req, res) => {
  const { data: conv } = await db.from('conversations').select('*').eq('id', req.params.id).maybeSingle();
  if (!conv) throw new HttpError(404, 'Conversation not found');
  await getBotForUser(req.user!.id, conv.bot_id, 'id');
  const { data } = await db.from('messages').select('*').eq('conversation_id', conv.id).order('created_at');
  res.json({ conversation: conv, messages: data ?? [] });
}));

admin.get('/bots/:botId/unanswered', ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  const status = typeof req.query.status === 'string' ? req.query.status : 'open';
  const { data, error } = await db
    .from('unanswered_questions')
    .select('*')
    .eq('bot_id', req.params.botId)
    .eq('status', status)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  res.json(data ?? []);
}));

admin.patch('/unanswered/:id', ah(async (req, res) => {
  const body = parse(z.object({ status: z.enum(['open', 'resolved', 'ignored']) }), req.body);
  const { data: q } = await db.from('unanswered_questions').select('bot_id').eq('id', req.params.id).maybeSingle();
  if (!q) throw new HttpError(404, 'Not found');
  await getBotForUser(req.user!.id, q.bot_id, 'id');
  const { data } = await db.from('unanswered_questions').update({ status: body.status }).eq('id', req.params.id).select().single();
  res.json(data);
}));

// ---------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------
admin.get('/bots/:botId/analytics', ah(async (req, res) => {
  await getBotForUser(req.user!.id, req.params.botId, 'id');
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
  const since = new Date(Date.now() - days * 86_400_000).toISOString();

  const [{ data: msgs }, { count: conversations }, { count: openUnanswered }, { count: knowledgeItems }] = await Promise.all([
    db.from('messages')
      .select('role, answered, prompt_tokens, completion_tokens, latency_ms, created_at')
      .eq('bot_id', req.params.botId)
      .gte('created_at', since)
      .limit(50_000),
    db.from('conversations').select('id', { count: 'exact', head: true }).eq('bot_id', req.params.botId).gte('started_at', since).gt('message_count', 0),
    db.from('unanswered_questions').select('id', { count: 'exact', head: true }).eq('bot_id', req.params.botId).eq('status', 'open'),
    db.from('knowledge_items').select('id', { count: 'exact', head: true }).eq('bot_id', req.params.botId),
  ]);

  const assistant = (msgs ?? []).filter((m) => m.role === 'assistant');
  const answered = assistant.filter((m) => m.answered).length;
  const byDay = new Map<string, { date: string; messages: number; unanswered: number }>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    byDay.set(d, { date: d, messages: 0, unanswered: 0 });
  }
  for (const m of assistant) {
    const d = byDay.get(String(m.created_at).slice(0, 10));
    if (d) { d.messages++; if (!m.answered) d.unanswered++; }
  }
  const latencies = assistant.map((m) => m.latency_ms ?? 0).filter(Boolean);

  res.json({
    days,
    conversations: conversations ?? 0,
    visitor_messages: (msgs ?? []).filter((m) => m.role === 'user').length,
    bot_replies: assistant.length,
    answer_rate: assistant.length ? answered / assistant.length : null,
    avg_latency_ms: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
    prompt_tokens: assistant.reduce((s, m) => s + (m.prompt_tokens ?? 0), 0),
    completion_tokens: assistant.reduce((s, m) => s + (m.completion_tokens ?? 0), 0),
    open_unanswered: openUnanswered ?? 0,
    knowledge_items: knowledgeItems ?? 0,
    daily: [...byDay.values()],
  });
}));
