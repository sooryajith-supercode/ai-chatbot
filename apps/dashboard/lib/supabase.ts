'use client';
import { createClient } from '@supabase/supabase-js';

// The dashboard uses Supabase only for authentication.
// All data goes through the API, which enforces workspace access.
export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://localhost:54321',
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'public-anon-key',
);
