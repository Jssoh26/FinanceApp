/**
 * Password rules shown live on sign-up and password change. Supabase Auth stores and hashes the
 * password; the app never persists it. The optional leaked-password check uses the Have I Been
 * Pwned range API (k-anonymity): only the first 5 hex characters of the SHA-1 leave the browser.
 */

export interface PasswordRule {
  id: 'length' | 'upper' | 'lower' | 'number' | 'symbol' | 'common' | 'personal';
  label: string;
  ok: boolean;
}

export const MIN_LENGTH = 12;

// A small list of the most common passwords and patterns (lower-case). The leaked-password check
// covers the long tail; this list catches the obvious ones offline.
const COMMON = new Set(
  `password password1 password123 passw0rd p@ssw0rd p@ssword 123456 1234567 12345678 123456789 1234567890 qwerty qwerty123
  qwertyuiop 1q2w3e4r 1qaz2wsx abc123 abcd1234 iloveyou letmein welcome welcome1 admin admin123 monkey dragon sunshine
  princess football baseball superman batman trustno1 master shadow michael jennifer starwars whatever freedom secret
  changeme login hello123 aa123456 111111 000000 654321 121212 987654321 asdfghjkl zxcvbnm qazwsx 1q2w3e money
  singapore stashit savemoney finance budget`.split(/\s+/),
);

function normalise(pw: string): string {
  // Strip leading/trailing digits and symbols first, then undo common leetspeak, so
  // "P@ssw0rd2024!" and "!Password123" are both recognised as "password".
  return pw
    .toLowerCase()
    .replace(/^[^a-z@$]+/, '')
    .replace(/[^a-z]+$/, '')
    .replace(/[0@]/g, (c) => (c === '0' ? 'o' : 'a'))
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/\$|5/g, 's')
    .replace(/[^a-z]/g, '');
}

export function isCommonPassword(pw: string): boolean {
  const lower = pw.toLowerCase();
  if (COMMON.has(lower)) return true;
  const core = normalise(pw);
  if (core.length >= 4 && COMMON.has(core)) return true;
  if (/^(.)\1+$/.test(pw)) return true; // "aaaaaaaaaaaa"
  return false;
}

export function passwordRules(pw: string, personal: string[] = []): PasswordRule[] {
  const lower = pw.toLowerCase();
  const squashed = lower.replace(/[^a-z0-9]/g, '');
  // Each part of a name or email ("jamie", "tan", "jamietan") counts when it is 4+ characters.
  const tokens = personal.flatMap((p) => {
    const local = p.toLowerCase().split('@')[0];
    return [local.replace(/[^a-z0-9]/g, ''), ...local.split(/[^a-z0-9]+/)];
  });
  const personalHit = tokens.filter((t) => t.length >= 4).some((t) => lower.includes(t) || squashed.includes(t));
  return [
    { id: 'length', label: `At least ${MIN_LENGTH} characters`, ok: pw.length >= MIN_LENGTH },
    { id: 'upper', label: 'An uppercase letter (A–Z)', ok: /[A-Z]/.test(pw) },
    { id: 'lower', label: 'A lowercase letter (a–z)', ok: /[a-z]/.test(pw) },
    { id: 'number', label: 'A number (0–9)', ok: /[0-9]/.test(pw) },
    { id: 'symbol', label: 'A special character (e.g. ! ? # %)', ok: /[^A-Za-z0-9]/.test(pw) },
    { id: 'common', label: 'Not a common or easily guessed password', ok: pw.length > 0 && !isCommonPassword(pw) },
    { id: 'personal', label: 'Does not contain your name or email', ok: pw.length > 0 && !personalHit },
  ];
}

export type StrengthLevel = 0 | 1 | 2 | 3 | 4;
export const STRENGTH_LABELS = ['Too weak', 'Weak', 'Fair', 'Strong', 'Very strong'] as const;

/** Rough entropy-style score; penalises repeats, sequences and failed rules. */
export function passwordStrength(pw: string, personal: string[] = []): { level: StrengthLevel; label: string } {
  if (!pw) return { level: 0, label: STRENGTH_LABELS[0] };
  const rules = passwordRules(pw, personal);
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^A-Za-z0-9]/.test(pw)) pool += 32;
  let bits = pw.length * Math.log2(Math.max(pool, 1));
  const repeats = (pw.match(/(.)\1{2,}/g) ?? []).join('').length;
  bits -= repeats * 3;
  const seq = /(abc|bcd|cde|def|efg|123|234|345|456|567|678|789|890|qwe|wer|ert|asd|sdf|zxc)/gi;
  bits -= (pw.match(seq) ?? []).length * 6;
  if (!rules.find((r) => r.id === 'common')!.ok || !rules.find((r) => r.id === 'personal')!.ok) bits = Math.min(bits, 20);
  let level: StrengthLevel = bits < 36 ? 0 : bits < 55 ? 1 : bits < 70 ? 2 : bits < 90 ? 3 : 4;
  const allOk = rules.every((r) => r.ok);
  if (!allOk && level > 2) level = 2;
  if (allOk && level < 2) level = 2;
  return { level, label: STRENGTH_LABELS[level] };
}

export interface PasswordCheck {
  ok: boolean;
  errors: string[];
}

export function validateNewPassword(pw: string, confirm: string, personal: string[] = []): PasswordCheck {
  const errors = passwordRules(pw, personal)
    .filter((r) => !r.ok)
    .map((r) => r.label);
  if (pw !== confirm) errors.push('Passwords must match');
  return { ok: errors.length === 0, errors };
}

async function sha1Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/**
 * Returns how many times the password appears in known breaches, or null when the check could not
 * run (offline, blocked). Fails open: a network problem never blocks sign-up.
 */
export async function breachCount(pw: string, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  try {
    const hash = await sha1Hex(pw);
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, { headers: { 'Add-Padding': 'true' } });
    if (!res.ok) return null;
    const body = await res.text();
    for (const line of body.split('\n')) {
      const [s, n] = line.trim().split(':');
      if (s === suffix) return Number(n) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}
