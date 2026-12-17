'use client';
import { supabase } from './supabase';

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const res = await fetch(`${API_URL}/v1/admin${path}`, { ...init, headers });
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json as T;
}

export const json = (body: unknown) => JSON.stringify(body);

// ---------- Types shared by the dashboard ----------
export type Provider = 'openai' | 'gemini' | 'anthropic';

export interface Bot {
  id: string;
  workspace_id: string;
  name: string;
  website_url: string | null;
  site_type: 'dynamic' | 'static' | 'hybrid' | null;
  allowed_domains: string[];
  public_key: string;
  is_active: boolean;
  chat_provider: Provider;
  chat_model: string | null;
  effective_chat_model: string;
  chat_key_hint: string | null;
  embedding_provider: 'openai' | 'gemini';
  embedding_key_hint: string | null;
  embedding_model: string;
  temperature: number;
  max_answer_tokens: number;
  min_similarity: number;
  system_prompt: string | null;
  fallback_message: string;
  appearance: {
    title?: string;
    subtitle?: string;
    greeting?: string;
    placeholder?: string;
    primaryColor?: string;
    position?: 'left' | 'right';
    launcherText?: string;
    suggestedQuestions?: string[];
    voice?: boolean;
  };
  install_snippet: string;
  created_at: string;
}

export type SourceType = 'api' | 'sitemap' | 'llms_txt';
export const SOURCE_TYPES: SourceType[] = ['api', 'sitemap', 'llms_txt'];
export type KnowledgeType = 'company_info' | 'product' | 'service' | 'faq' | 'document' | 'text' | SourceType;

export interface KnowledgeItem {
  id: string;
  type: KnowledgeType;
  title: string;
  content: string | null;
  metadata: Record<string, any>;
  file_name: string | null;
  source_url: string | null;
  has_headers: boolean;
  last_synced_at: string | null;
  status: 'pending' | 'processing' | 'ready' | 'error';
  error: string | null;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}
