import { createClient } from '@supabase/supabase-js';
import { env } from '../env.js';

/** Service-role client. Bypasses RLS — every query must be scoped by the caller. */
export const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export const DOCUMENTS_BUCKET = 'knowledge-documents';
