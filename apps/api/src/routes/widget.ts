import { Router, Request } from 'express';
import { z } from 'zod';
import { env } from '../env.js';
import { ah, HttpError } from '../lib/http.js';
import { rateLimit } from '../lib/rateLimit.js';
import { db } from '../lib/supabase.js';
import { answerQuestion, BotForChat } from '../services/rag.js';
import { ChatMessage } from '../ai/index.js';

export const widget = Router();

const BOT_COLUMNS =
  'id, name, website_url, is_active, allowed_domains, appearance, chat_provider, chat_model, chat_api_key_enc, embedding_provider, embedding_api_key_enc, system_prompt, fallback_message, temperature, max_answer_tokens, min_similarity';

type WidgetBot = BotForChat & { is_active: boolean; allowed_domains: string[]; appearance: Record<string, unknown> };

function hostOf(value?: string): string | null {
  if (!value) return null;
  try { return new URL(value).hostname.toLowerCase(); } catch { return null; }
}

/**
 * The public key is visible in the page source, so the real protection is
 * the domain allow-list: requests must come from an allowed origin.
 * localhost is always allowed so clients can test before going live.
 */
function assertOriginAllowed(req: Request, bot: WidgetBot) {
  const host = hostOf(req.headers.origin) ?? hostOf(req.headers.referer);
  if (!bot.allowed_domains?.length) return; // not restricted yet
  if (!host) throw new HttpError(403, 'Origin not allowed');
  if (host === 'localhost' || host === '127.0.0.1') return;
  const ok = bot.allowed_domains.some((d) => host === d || host.endsWith(`.${d}`) || (d.startsWith('www.') && host === d.slice(4)));
  if (!ok) throw new HttpError(403, 'This chatbot is not enabled for this website');
}

async function loadBot(publicKey: string): Promise<WidgetBot> {
  const { data } = await db.from('bots').select(BOT_COLUMNS).eq('public_key', publicKey).maybeSingle<WidgetBot>();
  if (!data || !data.is_active) throw new HttpError(404, 'Chatbot not found or inactive');
  return data;
}

widget.get('/config', ah(async (req, res) => {
  const key = String(req.query.key ?? '');
  if (!key) throw new HttpError(400, 'Missing key');
  const bot = await loadBot(key);
  assertOriginAllowed(req, bot);
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json({ name: bot.name, appearance: bot.appearance ?? {} });
}));

widget.get('/history', ah(async (req, res) => {
  const { key, conversationId, visitorId } = req.query as Record<string, string>;
  if (!key || !conversationId || !visitorId) throw new HttpError(400, 'Missing parameters');
  const bot = await loadBot(key);
  assertOriginAllowed(req, bot);
  const { data: conv } = await db
    .from('conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('bot_id', bot.id)
    .eq('visitor_id', visitorId)
    .maybeSingle();
  if (!conv) return res.json({ messages: [] });
  const { data } = await db
    .from('messages')
    .select('role, content, created_at')
    .eq('conversation_id', conv.id)
    .order('created_at')
    .limit(100);
  res.json({ messages: data ?? [] });
}));

const chatSchema = z.object({
  key: z.string().min(10).max(100),
  message: z.string().trim().min(1).max(2000),
  conversationId: z.string().uuid().nullish(),
  visitorId: z.string().min(6).max(100),
  pageUrl: z.string().max(2000).nullish(),
});

widget.post(
  '/chat',
  rateLimit(env.CHAT_RATE_LIMIT_PER_MINUTE, (req) => `${req.ip}:${req.body?.key ?? ''}`),
  ah(async (req, res) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Invalid request');
    const body = parsed.data;
    const bot = await loadBot(body.key);
    assertOriginAllowed(req, bot);

    // Find or create the conversation (scoped to this bot + visitor).
    let conversationId = body.conversationId ?? null;
    let history: ChatMessage[] = [];
    if (conversationId) {
      const { data: conv } = await db
        .from('conversations')
        .select('id')
        .eq('id', conversationId)
        .eq('bot_id', bot.id)
        .eq('visitor_id', body.visitorId)
        .maybeSingle();
      if (!conv) conversationId = null;
      else {
        const { data: prev } = await db
          .from('messages')
          .select('role, content')
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: false })
          .limit(8);
        history = ((prev ?? []) as ChatMessage[]).reverse();
      }
    }
    if (!conversationId) {
      const { data: conv, error } = await db
        .from('conversations')
        .insert({
          bot_id: bot.id,
          visitor_id: body.visitorId,
          page_url: body.pageUrl ?? null,
          user_agent: String(req.headers['user-agent'] ?? '').slice(0, 500),
        })
        .select('id')
        .single();
      if (error) throw error;
      conversationId = conv.id as string;
    }

    const { data: userMsg } = await db
      .from('messages')
      .insert({ conversation_id: conversationId, bot_id: bot.id, role: 'user', content: body.message })
      .select('id')
      .single();

    let result;
    try {
      result = await answerQuestion(bot, history, body.message);
    } catch (err) {
      console.error('[chat] answer failed:', err instanceof Error ? err.message : err);
      result = { reply: bot.fallback_message, answered: false, sources: [], latencyMs: 0, failed: true as const };
    }

    await db.from('messages').insert({
      conversation_id: conversationId,
      bot_id: bot.id,
      role: 'assistant',
      content: result.reply,
      sources: result.sources,
      answered: result.answered,
      prompt_tokens: 'promptTokens' in result ? result.promptTokens ?? null : null,
      completion_tokens: 'completionTokens' in result ? result.completionTokens ?? null : null,
      latency_ms: result.latencyMs,
    });
    await db.rpc('bump_conversation', { p_conversation_id: conversationId, p_by: 2 });

    if (!result.answered && !('failed' in result)) {
      await db.from('unanswered_questions').insert({
        bot_id: bot.id,
        conversation_id: conversationId,
        message_id: userMsg?.id ?? null,
        question: body.message,
      });
    }

    res.json({ conversationId, reply: result.reply });
  }),
);
