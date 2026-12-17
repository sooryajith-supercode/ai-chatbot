-- =====================================================================
-- Web knowledge sources: the bot pulls content from the client's site
-- instead of the client typing it in.
--   api       a JSON/text endpoint on the client's backend (dynamic sites)
--   sitemap   sitemap.xml: every listed page is fetched (static sites)
--   llms_txt  llms.txt / llms-full.txt and the pages it links to
-- Run after 0001_init.sql.
-- =====================================================================

alter table public.knowledge_items drop constraint if exists knowledge_items_type_check;
alter table public.knowledge_items add constraint knowledge_items_type_check
  check (type in ('company_info','product','service','faq','document','text','api','sitemap','llms_txt'));

alter table public.knowledge_items
  add column if not exists source_url        text,         -- endpoint / sitemap.xml / llms.txt URL
  add column if not exists source_secret_enc text,         -- request headers (JSON), AES-256-GCM encrypted by the API
  add column if not exists last_synced_at    timestamptz;  -- last successful fetch + index

-- Source settings (method, items_path, max_pages, ...) live in knowledge_items.metadata.

alter table public.knowledge_items drop constraint if exists knowledge_items_source_url_check;
alter table public.knowledge_items add constraint knowledge_items_source_url_check
  check (type not in ('api','sitemap','llms_txt') or source_url is not null);

-- dynamic: content from an API · static: sitemap/llms.txt · hybrid: both
-- (static pages plus backend-driven content). Safe to re-run.
alter table public.bots add column if not exists site_type text;
alter table public.bots drop constraint if exists bots_site_type_check;
alter table public.bots add constraint bots_site_type_check
  check (site_type in ('dynamic','static','hybrid'));
