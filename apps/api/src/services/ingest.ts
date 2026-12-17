import { waitUntil } from '@vercel/functions';
import { embed, resolveEmbedding, BotAiConfig } from '../ai/index.js';
import { env } from '../env.js';
import { chunkText } from '../lib/chunk.js';
import { decrypt } from '../lib/crypto.js';
import { extractText } from '../lib/extract.js';
import { db, DOCUMENTS_BUCKET } from '../lib/supabase.js';
import { loadSource, Section, SOURCE_TYPES, SourceType } from './sources.js';

const MAX_CHUNKS_PER_ITEM = 5000;

export interface KnowledgeItem {
  id: string;
  bot_id: string;
  type: 'company_info' | 'product' | 'service' | 'faq' | 'document' | 'text' | SourceType;
  title: string;
  content: string | null;
  metadata: Record<string, unknown>;
  file_path: string | null;
  file_name: string | null;
  source_url: string | null;
  source_secret_enc: string | null;
}

export const isSourceType = (t: string): t is SourceType => (SOURCE_TYPES as readonly string[]).includes(t);

const TYPE_LABEL: Record<KnowledgeItem['type'], string> = {
  company_info: 'Company information',
  product: 'Product',
  service: 'Service',
  faq: 'FAQ',
  document: 'Document',
  text: 'Note',
  api: 'API',
  sitemap: 'Website',
  llms_txt: 'Website',
};

/** Turns a structured item into the plain text that gets embedded. */
export function itemToText(item: KnowledgeItem): string {
  const m = item.metadata ?? {};
  if (item.type === 'faq') {
    return `Question: ${item.title}\nAnswer: ${item.content ?? ''}`;
  }
  const lines = [`${TYPE_LABEL[item.type]}: ${item.title}`];
  for (const [k, v] of Object.entries(m)) {
    if (v === null || v === undefined || v === '') continue;
    const value = Array.isArray(v) ? v.join(', ') : String(v);
    lines.push(`${k.replace(/_/g, ' ')}: ${value}`);
  }
  if (item.content) lines.push('', item.content);
  return lines.join('\n');
}

async function setStatus(id: string, patch: Record<string, unknown>) {
  await db.from('knowledge_items').update(patch).eq('id', id);
}

/**
 * (Re)builds the chunks + embeddings for one knowledge item.
 * Safe to call repeatedly; old chunks are replaced only after new
 * embeddings have been generated successfully.
 */
export async function ingestItem(itemId: string): Promise<void> {
  const { data: item, error } = await db.from('knowledge_items').select('*').eq('id', itemId).single<KnowledgeItem>();
  if (error || !item) throw new Error(`Knowledge item ${itemId} not found`);

  const { data: bot } = await db
    .from('bots')
    .select('chat_provider, chat_model, chat_api_key_enc, embedding_provider, embedding_api_key_enc')
    .eq('id', item.bot_id)
    .single<BotAiConfig>();
  if (!bot) throw new Error('Bot not found');

  await setStatus(itemId, { status: 'processing', error: null });

  try {
    const emb = resolveEmbedding(bot); // fail fast (before crawling) when no key is set
    let contents: string[];
    let sourcePatch: Record<string, unknown> = {};

    if (isSourceType(item.type)) {
      if (!item.source_url) throw new Error('Source has no URL');
      const headers = item.source_secret_enc ? JSON.parse(decrypt(item.source_secret_enc, env.ENCRYPTION_KEY)) : {};
      const { sections, stats } = await loadSource({ type: item.type, url: item.source_url, metadata: item.metadata ?? {}, headers });
      contents = sectionsToChunks(sections);
      // Keep a readable copy of what was fetched (shown in the dashboard) and sync stats.
      const fetched = sections.map((s) => `## ${s.title}${s.url ? `\n${s.url}` : ''}\n\n${s.text}`).join('\n\n');
      sourcePatch = {
        content: fetched.slice(0, 1_000_000),
        metadata: { ...(item.metadata ?? {}), last_sync: { ...stats, chunks: contents.length } },
        last_synced_at: new Date().toISOString(),
      };
    } else {
      let text: string;
      if (item.type === 'document') {
        if (!item.file_path || !item.file_name) throw new Error('Document has no file');
        const { data: file, error: dlErr } = await db.storage.from(DOCUMENTS_BUCKET).download(item.file_path);
        if (dlErr || !file) throw new Error(`Could not download file: ${dlErr?.message}`);
        const extracted = await extractText(Buffer.from(await file.arrayBuffer()), item.file_name);
        if (!extracted.trim()) throw new Error('No readable text found in document (scanned PDFs need OCR).');
        await db.from('knowledge_items').update({ content: extracted }).eq('id', itemId);
        text = `Document: ${item.title}\n\n${extracted}`;
      } else {
        text = itemToText(item);
      }
      // FAQs are small and self-contained: keep each as a single chunk.
      const pieces = item.type === 'faq' ? [text] : chunkText(text);
      // Prefix later chunks with the item title so each chunk stands on its own.
      contents = pieces.map((p, i) => (i === 0 ? p : `[${item.title}]\n${p}`));
    }
    if (contents.length === 0) throw new Error('Nothing to index');

    // Reuse embeddings of chunks whose text hasn't changed since the last sync: a re-sync
    // of an unchanged site then costs no embedding calls (and no free-tier quota).
    const known = await existingEmbeddings(itemId, emb.model);
    const fresh = [...new Set(contents.filter((c) => !known.has(c)))];
    if (fresh.length) {
      const vectors = await embed(emb.provider, emb.apiKey, fresh, 'document');
      fresh.forEach((c, i) => known.set(c, JSON.stringify(vectors[i])));
    }
    console.log(`[ingest] ${item.title}: ${contents.length} chunks, ${fresh.length} embedded, ${contents.length - fresh.length} reused`);

    await db.from('knowledge_chunks').delete().eq('item_id', itemId);
    const rows = contents.map((content, i) => ({
      bot_id: item.bot_id,
      item_id: itemId,
      chunk_index: i,
      content,
      embedding: known.get(content)!,
      embedding_model: emb.model,
    }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error: insErr } = await db.from('knowledge_chunks').insert(rows.slice(i, i + 200));
      if (insErr) throw new Error(insErr.message);
    }

    await setStatus(itemId, { ...sourcePatch, status: 'ready', chunk_count: rows.length, error: null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[ingest] item ${itemId} failed:`, message);
    await setStatus(itemId, { status: 'error', error: message.slice(0, 1000) });
  }
}

/** content → stored embedding (pgvector text form) for an item's current chunks made with `model`. */
async function existingEmbeddings(itemId: string, model: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const PAGE = 500;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('knowledge_chunks')
      .select('content, embedding')
      .eq('item_id', itemId)
      .eq('embedding_model', model)
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) map.set(r.content as string, typeof r.embedding === 'string' ? r.embedding : JSON.stringify(r.embedding));
    if (!data || data.length < PAGE) break;
  }
  return map;
}

/** Chunks each page/record separately, with its title and URL on every chunk. */
export function sectionsToChunks(sections: Section[]): string[] {
  const out: string[] = [];
  for (const s of sections) {
    const label = s.url ? `${s.title} (${s.url})` : s.title;
    for (const piece of chunkText(s.text)) {
      out.push(`[${label}]\n${piece}`);
      if (out.length >= MAX_CHUNKS_PER_ITEM) return out;
    }
  }
  return out;
}

/**
 * In-process FIFO: items are indexed one at a time so several sources syncing
 * together don't trip the AI provider's per-minute limits. Re-queuing an item
 * that is already waiting is a no-op. Swap for a job queue at scale.
 */
const queue: string[] = [];
const queued = new Set<string>();
let draining: Promise<void> | null = null;

async function drain() {
  while (queue.length) {
    const id = queue.shift()!;
    queued.delete(id);
    await ingestItem(id).catch((e) => console.error('[ingest] unexpected', e));
  }
}

export function queueIngest(itemId: string) {
  if (!queued.has(itemId)) {
    queued.add(itemId);
    queue.push(itemId);
  }
  if (!draining) draining = new Promise<void>((r) => setImmediate(r)).then(drain).finally(() => { draining = null; });
  // On Vercel, keep this function alive after the response until the queue is done
  // (bounded by maxDuration in vercel.json). Elsewhere this is a no-op.
  waitUntil(draining);
}

/**
 * Items left "pending"/"processing" for this long were cut off (e.g. a serverless
 * function hit its time limit or a server restarted). Marks them so the dashboard
 * offers "Sync now" instead of spinning forever. Chunks from the last good sync stay.
 */
export const STALE_SYNC_MINUTES = 15;
export async function failStaleSyncs(botId: string) {
  const cutoff = new Date(Date.now() - STALE_SYNC_MINUTES * 60_000).toISOString();
  await db
    .from('knowledge_items')
    .update({ status: 'error', error: 'Indexing was interrupted before it finished. Click "Sync now" (or Re-index) to try again.' })
    .eq('bot_id', botId)
    .in('status', ['pending', 'processing'])
    .lt('updated_at', cutoff);
}
