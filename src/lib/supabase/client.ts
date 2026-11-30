'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseConfig } from './config';

let client: SupabaseClient | null = null;

export function supabaseBrowser(): SupabaseClient {
  if (client) return client;
  const cfg = supabaseConfig();
  if (!cfg) throw new Error('Supabase is not configured. Copy .env.example to .env.local and add your project URL and publishable key.');
  client = createBrowserClient(cfg.url, cfg.key);
  return client;
}
