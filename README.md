# AI Chatbot Platform — v0.1 (MVP)

A multi-tenant AI chatbot that any website can add with **one script tag**.
It keeps its own database (Supabase), so the client's existing backend and database are never touched.

```
apps/
  api/          Node.js + Express + TypeScript: auth, knowledge ingestion, RAG chat, widget API
  dashboard/    Next.js 15 client dashboard
packages/
  widget/       Embeddable vanilla-JS widget (8 KB, Shadow DOM), served by the API at /widget.js
supabase/
  migrations/   Database schema (pgvector, storage bucket, RLS)
```

## How it works

```
Visitor ─▶ widget.js (client site) ──POST /v1/widget/chat──▶ API
                                                          │ 1. check bot key + allowed domain
                                                          │ 2. embed question (client's key)
                                                          │ 3. pgvector search on this bot's chunks only
                                                          │ 4. LLM answers ONLY from retrieved knowledge
                                                          │ 5. if not in knowledge → fallback + log "unanswered"
                                                          ▼
                                                   Supabase (separate project)

Client ─▶ Dashboard (Next.js) ──Bearer <Supabase JWT>──▶ /v1/admin/*  (workspace-scoped)
```

**Multi-tenancy:** users → workspaces → bots. Every admin route checks workspace membership. Each bot has its own knowledge, AI keys, appearance, conversations and allowed domains. All tables have RLS enabled with no public policies, so only the API (service role) can read tenant data.

**"Don't invent answers":** the system prompt restricts answers to the retrieved `<knowledge>`. When the model can't answer, it emits a sentinel. The API then returns a polite fallback and records the question in *Unanswered*, where the client can turn it into an FAQ with one click.

**Bring-your-own key:** OpenAI, Gemini or Anthropic for chat. Embeddings use OpenAI `text-embedding-3-small` or Gemini `gemini-embedding-001` (both at 1536 dimensions). Anthropic has no embeddings API, so Anthropic bots also need an OpenAI or Gemini key for search. Keys are AES-256-GCM encrypted at rest and never sent back to the browser.

## Setup

### 1. Supabase
1. Create a **new** Supabase project for the platform.
2. SQL Editor → paste and run the contents of `supabase/migrations/0001_init.sql`, then `0002_web_sources.sql` and `0003_service_role_grants.sql` (or `supabase db push` with the CLI).
3. Authentication → Providers → Email: enabled. Optionally turn off "Confirm email" for local dev.
4. Note the project URL, the `anon` key and the `service_role` key.

### 2. API
```bash
cd apps/api
cp .env.example .env        # fill SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # → ENCRYPTION_KEY
```

### 3. Dashboard
```bash
cd apps/dashboard
cp .env.example .env.local  # Supabase URL + anon key, API URL
```

### 4. Run
```bash
npm install                 # from the repo root (npm workspaces)
npm run build:widget
npm run dev                 # API on :4000 + dashboard on :3005 (or run dev:api / dev:dashboard separately)
```

Sign up → create a chatbot → **AI settings** (add key) → **Knowledge** (add info/FAQs/PDFs) → **Test chat** → **Install** (copy the snippet).
To test locally, open `packages/widget/demo.html`, paste the bot's public key, and serve it (e.g. `npx serve packages/widget`). localhost is always allowed.

### Install snippet (what clients paste)
```html
<script src="https://api.yourdomain.com/widget.js" data-bot-key="BOT_PUBLIC_KEY" defer></script>
```
Page-side controls: `AIChatbot.open()`, `.close()`, `.ask("question")`, `.reset()`.

## API reference

**Public (widget)**: CORS open, per-bot domain allow-list, rate-limited per IP
| Method | Path | Purpose |
|---|---|---|
| GET | `/widget.js` | Widget script |
| GET | `/v1/widget/config?key=` | Name + appearance |
| GET | `/v1/widget/history?key=&conversationId=&visitorId=` | Restore a visitor's chat |
| POST | `/v1/widget/chat` | `{key, message, visitorId, conversationId?, pageUrl?}` → `{conversationId, reply}` |

**Admin (dashboard)**: `Authorization: Bearer <supabase access token>`
| Method | Path |
|---|---|
| GET | `/v1/admin/me` |
| POST | `/v1/admin/workspaces` |
| GET/POST | `/v1/admin/workspaces/:wid/bots` |
| GET/PATCH/DELETE | `/v1/admin/bots/:botId` |
| POST | `/v1/admin/bots/:botId/rotate-key` · `/playground` · `/reindex` |
| GET/POST | `/v1/admin/bots/:botId/knowledge` (`?type=`) |
| POST | `/v1/admin/bots/:botId/knowledge/faqs/bulk` |
| POST | `/v1/admin/bots/:botId/documents` (multipart `file`) |
| POST | `/v1/admin/bots/:botId/sources` `{type, url, title?, headers?, method?, body?, items_path?, max_pages?, path_prefix?, follow_links?}` |
| PATCH | `/v1/admin/sources/:id` (partial; `headers: null` removes them) |
| GET/PATCH/DELETE | `/v1/admin/knowledge/:id` · POST `/knowledge/:id/reindex` |
| GET | `/v1/admin/bots/:botId/conversations` · `/conversations/:id/messages` |
| GET | `/v1/admin/bots/:botId/unanswered` · PATCH `/unanswered/:id` |
| GET | `/v1/admin/bots/:botId/analytics?days=30` |

## Deploying to Vercel
Two Vercel projects from this repo:

| Project | Root Directory | Environment variables |
|---|---|---|
| Dashboard | `apps/dashboard` (Next.js, auto-detected) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL` (the API project's URL) |
| API | `apps/api` (settings come from `apps/api/vercel.json`) | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY` (same as local, or saved AI keys can't be decrypted), `DASHBOARD_ORIGINS` (the dashboard URL), `PUBLIC_API_URL` (the API's own URL), `NODE_ENV=production` |

On Vercel the API runs as one function (`apps/api/api/index.js` → the compiled Express app) and `widget.js` is a static file. Syncs continue after the response via `waitUntil`, up to `maxDuration` (300 s). A sync cut off by that limit is marked "interrupted" after 15 minutes, and its previous content keeps being used. Very large sitemaps may need lower *Max pages* or several sources. Document uploads are limited to 4 MB on Vercel (request body limit). Rate limiting is per instance.

## Website sources (instead of typing content in)
Under **Knowledge → Website sources**, or when creating a chatbot, point the bot at the client's site. Mix them freely: e.g. an API for backend-driven products plus a sitemap for the static pages.

| Source | For | What happens on sync |
|---|---|---|
| **API endpoint** | Dynamic sites | GET/POST the URL (optional encrypted headers, e.g. `Authorization`). JSON is split into records: set *Records path* (`data.products`) or the first list is used. Each record becomes "key: value" text. Text/HTML responses are indexed as they are. |
| **Sitemap** | Static sites | Reads `sitemap.xml`, follows sitemap indexes and `.xml.gz` files, fetches up to *max pages* (default 100, max 500; optional path prefix) and indexes each page's main text. |
| **llms.txt** | Static sites | Indexes the file, plus the same-site pages it links to (off by default for `llms-full.txt`). |

Stored in `knowledge_items`: `type` (`api` / `sitemap` / `llms_txt`), `source_url`, settings in `metadata`, headers in `source_secret_enc` (AES-256-GCM, never returned to the browser), `last_synced_at` and stats in `metadata.last_sync`. `bots.site_type` is `dynamic` (API only), `static` (sitemap/llms.txt only) or `hybrid` (both), worked out from the sources entered at creation.
Click **Sync now** (or `POST /v1/admin/knowledge/:id/reindex`) to re-fetch. Sources added before an AI key is saved are indexed automatically once a key is saved.
URLs resolving to private or loopback addresses are refused unless `ALLOW_PRIVATE_SOURCE_URLS=true`, which is the default outside `NODE_ENV=production` so local APIs can be tested.

## Supported documents
PDF (text-based), DOCX, TXT, MD, CSV, HTML, JSON. Up to 20 MB each. Scanned PDFs need OCR (not yet included).

## Known limits / next steps
- **Ingestion runs in-process** (`setImmediate`). For production, move it to a queue (pg-boss, BullMQ or Supabase Edge Functions plus a jobs table) so restarts don't drop jobs.
- **Rate limiting is in-memory.** Use Redis or Upstash when running more than one API instance.
- **No streaming yet.** Replies arrive whole. SSE streaming is the next UX improvement.
- Team invites (the `workspace_members` roles already exist), billing and plan limits, website crawling (URL → knowledge), OCR, human handoff/email capture, and multi-language UI.
- **Website sources sync on demand only.** Add a scheduler (cron calling the reindex route) for automatic refresh. API pagination isn't followed; point at an endpoint that returns everything, or add one source per page.
- If you switch embedding providers, all knowledge is re-indexed automatically. Mixed-model vectors are never compared.

## Tests
```bash
npm test -w apps/api       # crypto + chunking unit tests
npm run typecheck          # API types
npm run build              # widget + API + dashboard
```
# ai-chatbot
