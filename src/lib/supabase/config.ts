/**
 * Only the Supabase *publishable* key is ever used by this app (browser and server).
 * The secret / service_role key must never be added to this project.
 */
export function supabaseConfig(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || url.includes('your-project-ref') || key.includes('xxxxxxxx')) return null;
  if (/^sb_secret_/.test(key) || /service_role/.test(decodeJwtRole(key) ?? '')) {
    throw new Error('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be the publishable (or legacy anon) key, never a secret key.');
  }
  return { url, key };
}

function decodeJwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = typeof atob === 'function' ? atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')) : Buffer.from(parts[1], 'base64url').toString();
    return (JSON.parse(json) as { role?: string }).role ?? null;
  } catch {
    return null;
  }
}

export const PROTECTED_PREFIXES = [
  '/home',
  '/dashboard',
  '/budget',
  '/import',
  '/manual',
  '/transactions',
  '/data',
  '/analytics',
  '/assistant',
  '/scan',
  '/goals',
  '/trips',
  '/calendar',
  '/recurring',
  '/wealth',
  '/together',
  '/rewards',
  '/notifications',
  '/settings',
  '/profile',
  '/welcome',
  '/invite',
];

/** Pages a signed-in but unverified user may still open. */
export const VERIFY_ALLOWED = ['/verify-email', '/auth/confirm', '/login', '/signup', '/forgot-password', '/update-password', '/setup'];
