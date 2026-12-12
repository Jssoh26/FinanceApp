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

let signOutTarget: string | null = null;

/**
 * Signs out on this device and then goes to `target`. The app shell normally sends a signed-out
 * user to /login; setting the target first keeps the two navigations from racing.
 */
export async function signOutTo(target: string, scope: 'local' | 'global' = 'local'): Promise<void> {
  expectSignOut(target);
  await supabaseBrowser()
    .auth.signOut({ scope })
    .catch(() => {});
  window.location.assign(target);
}

/** Tells the app shell that this page will navigate after the coming sign-out (null to cancel). */
export function expectSignOut(target: string | null): void {
  signOutTarget = target;
}

/** Where the page that signed out is going, or null when the app shell should go to /login. */
export function afterSignOutPath(): string | null {
  return signOutTarget;
}
