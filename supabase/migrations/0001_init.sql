-- =====================================================================
-- AI Chatbot Platform — initial schema
-- Runs on a SEPARATE Supabase project. The client's existing website
-- database is never touched.
-- =====================================================================

create extension if not exists vector;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------
create table public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  created_at  timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         text not null default 'owner' check (role in ('owner','admin','member')),
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index on public.workspace_members(user_id);

-- ---------------------------------------------------------------------
-- Bots (one per client website / AI agent)
-- ---------------------------------------------------------------------
create table public.bots (
  id                     uuid primary key default gen_random_uuid(),
  workspace_id           uuid not null references public.workspaces(id) on delete cascade,
  name                   text not null,
  website_url            text,
  allowed_domains        text[] not null default '{}',
  public_key             text not null unique default encode(gen_random_bytes(18), 'hex'),

  -- AI configuration (keys are AES-256-GCM encrypted by the API)
  chat_provider          text not null default 'openai' check (chat_provider in ('openai','gemini','anthropic')),
  chat_model             text,
  chat_api_key_enc       text,
  embedding_provider     text not null default 'openai' check (embedding_provider in ('openai','gemini')),
  embedding_api_key_enc  text,           -- null => reuse chat key when providers match
  temperature            numeric not null default 0.2,
  max_answer_tokens      int not null default 600,
  min_similarity         numeric not null default 0.25,
  system_prompt          text,
  fallback_message       text not null default 'Sorry, I don''t have that information right now. Please contact our team and they''ll be happy to help.',

  appearance             jsonb not null default '{}'::jsonb,
  is_active              boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index on public.bots(workspace_id);

-- ---------------------------------------------------------------------
-- Knowledge base
-- ---------------------------------------------------------------------
create table public.knowledge_items (
  id           uuid primary key default gen_random_uuid(),
  bot_id       uuid not null references public.bots(id) on delete cascade,
  type         text not null check (type in ('company_info','product','service','faq','document','text')),
  title        text not null,
  content      text,                     -- plain text (structured items) or extracted text (documents)
  metadata     jsonb not null default '{}'::jsonb,
  file_path    text,                     -- Supabase Storage path for documents
  file_name    text,
  mime_type    text,
  status       text not null default 'pending' check (status in ('pending','processing','ready','error')),
  error        text,
  chunk_count  int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.knowledge_items(bot_id, type);

-- 1536 dims: OpenAI text-embedding-3-small, or Gemini gemini-embedding-001 with outputDimensionality=1536
create table public.knowledge_chunks (
  id               bigserial primary key,
  bot_id           uuid not null references public.bots(id) on delete cascade,
  item_id          uuid not null references public.knowledge_items(id) on delete cascade,
  chunk_index      int not null,
  content          text not null,
  embedding        vector(1536) not null,
  embedding_model  text not null,
  created_at       timestamptz not null default now()
);
create index on public.knowledge_chunks(bot_id);
create index on public.knowledge_chunks(item_id);
create index knowledge_chunks_embedding_idx on public.knowledge_chunks
  using hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------
-- Conversations
-- ---------------------------------------------------------------------
create table public.conversations (
  id               uuid primary key default gen_random_uuid(),
  bot_id           uuid not null references public.bots(id) on delete cascade,
  visitor_id       text,
  page_url         text,
  user_agent       text,
  message_count    int not null default 0,
  started_at       timestamptz not null default now(),
  last_message_at  timestamptz not null default now()
);
create index on public.conversations(bot_id, last_message_at desc);

create table public.messages (
  id                 bigserial primary key,
  conversation_id    uuid not null references public.conversations(id) on delete cascade,
  bot_id             uuid not null references public.bots(id) on delete cascade,
  role               text not null check (role in ('user','assistant')),
  content            text not null,
  sources            jsonb,
  answered           boolean,
  prompt_tokens      int,
  completion_tokens  int,
  latency_ms         int,
  created_at         timestamptz not null default now()
);
create index on public.messages(conversation_id, created_at);
create index on public.messages(bot_id, created_at);

create table public.unanswered_questions (
  id               uuid primary key default gen_random_uuid(),
  bot_id           uuid not null references public.bots(id) on delete cascade,
  conversation_id  uuid references public.conversations(id) on delete set null,
  message_id       bigint references public.messages(id) on delete set null,
  question         text not null,
  status           text not null default 'open' check (status in ('open','resolved','ignored')),
  created_at       timestamptz not null default now()
);
create index on public.unanswered_questions(bot_id, status, created_at desc);

-- ---------------------------------------------------------------------
-- Vector search
-- ---------------------------------------------------------------------
create or replace function public.match_knowledge_chunks(
  p_bot_id uuid,
  p_embedding vector(1536),
  p_match_count int default 6,
  p_min_similarity float default 0.25
)
returns table (
  id bigint,
  item_id uuid,
  content text,
  similarity float,
  title text,
  type text
)
language sql stable
as $$
  select c.id, c.item_id, c.content,
         1 - (c.embedding <=> p_embedding) as similarity,
         i.title, i.type
  from public.knowledge_chunks c
  join public.knowledge_items i on i.id = c.item_id
  where c.bot_id = p_bot_id
    and 1 - (c.embedding <=> p_embedding) >= p_min_similarity
  order by c.embedding <=> p_embedding
  limit p_match_count;
$$;

-- Atomic counter bump for conversations
create or replace function public.bump_conversation(p_conversation_id uuid, p_by int)
returns void language sql as $$
  update public.conversations
     set message_count = message_count + p_by,
         last_message_at = now()
   where id = p_conversation_id;
$$;

-- updated_at trigger
create or replace function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger bots_updated_at before update on public.bots
  for each row execute function public.set_updated_at();
create trigger knowledge_items_updated_at before update on public.knowledge_items
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Row Level Security
-- All access goes through the API using the service-role key, which
-- enforces workspace membership itself. RLS is enabled with NO policies
-- so the anon/public key can never read tenant data directly.
-- ---------------------------------------------------------------------
alter table public.workspaces           enable row level security;
alter table public.workspace_members    enable row level security;
alter table public.bots                 enable row level security;
alter table public.knowledge_items      enable row level security;
alter table public.knowledge_chunks     enable row level security;
alter table public.conversations        enable row level security;
alter table public.messages             enable row level security;
alter table public.unanswered_questions enable row level security;

revoke execute on function public.match_knowledge_chunks(uuid, vector, int, float) from anon, authenticated;
revoke execute on function public.bump_conversation(uuid, int) from anon, authenticated;

-- ---------------------------------------------------------------------
-- Storage bucket for uploaded documents (private)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('knowledge-documents', 'knowledge-documents', false)
on conflict (id) do nothing;
