'use client';

import { useEffect, useId, useState } from 'react';
import { breachCount, passwordRules, passwordStrength, validateNewPassword } from '@/lib/password';
import { supabaseBrowser } from '@/lib/supabase/client';
import { Icon } from './Icon';

/** Password input with an accessible show/hide toggle. */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  describedBy,
  invalid,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: 'current-password' | 'new-password';
  describedBy?: string;
  invalid?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="input-group">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
        />
        <button type="button" className="icon-btn input-addon" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}>
          <Icon name={show ? 'eye-off' : 'eye'} size={18} />
        </button>
      </div>
    </div>
  );
}

export interface NewPasswordState {
  password: string;
  confirm: string;
}

/** New password + confirmation with live rules, strength meter and match check. */
export function NewPasswordFields({ value, onChange, personal = [], labels = ['Password', 'Confirm password'] }: { value: NewPasswordState; onChange: (v: NewPasswordState) => void; personal?: string[]; labels?: [string, string] }) {
  const rulesId = useId();
  const matchId = useId();
  const rules = passwordRules(value.password, personal);
  const strength = passwordStrength(value.password, personal);
  const matches = value.confirm.length > 0 && value.confirm === value.password;
  return (
    <>
      <PasswordField id="new-password" label={labels[0]} value={value.password} onChange={(password) => onChange({ ...value, password })} autoComplete="new-password" describedBy={rulesId} />
      <div style={{ marginTop: -8, marginBottom: 16 }}>
        <div className="strength" data-level={value.password ? Math.max(1, strength.level) : 0} aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
        <p className="small" style={{ margin: '4px 0 0' }} aria-live="polite">
          Strength: <strong>{value.password ? strength.label : '—'}</strong>
        </p>
        <ul className="pw-rules" id={rulesId} aria-label="Password requirements">
          {rules.map((r) => (
            <li key={r.id} className={r.ok ? 'ok' : undefined}>
              <Icon name={r.ok ? 'check-circle' : 'minus'} size={15} />
              <span>
                {r.label}
                <span className="sr-only">{r.ok ? ' — met' : ' — not met yet'}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <PasswordField
        id="confirm-password"
        label={labels[1]}
        value={value.confirm}
        onChange={(confirm) => onChange({ ...value, confirm })}
        autoComplete="new-password"
        describedBy={matchId}
        invalid={value.confirm.length > 0 && !matches}
      />
      <p id={matchId} className="small" style={{ marginTop: -8, color: value.confirm ? (matches ? 'var(--good)' : 'var(--bad)') : 'var(--muted)' }} aria-live="polite">
        {value.confirm ? (matches ? '✓ Passwords match' : 'Passwords do not match yet') : 'Type the same password again'}
      </p>
    </>
  );
}

/**
 * Final check before sending a new password to Supabase Auth: every rule, the confirmation, and
 * the leaked-password lookup (k-anonymity; a network failure does not block).
 */
export async function checkNewPassword(v: NewPasswordState, personal: string[] = []): Promise<string | null> {
  const local = validateNewPassword(v.password, v.confirm, personal);
  if (!local.ok) return `Your password needs: ${local.errors.join(', ').toLowerCase()}.`;
  const seen = await breachCount(v.password);
  if (seen && seen > 0) return `This password has appeared in ${seen.toLocaleString('en')} data breaches. Choose a different one.`;
  return null;
}

/** Resend a sign-up confirmation email with a cooldown. */
export function ResendConfirmation({ email, next = '/welcome' }: { email: string; next?: string }) {
  const [cooldown, setCooldown] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!cooldown) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);
  async function resend() {
    setMsg(null);
    const { error } = await supabaseBrowser().auth.resend({ type: 'signup', email, options: { emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(safeNext(next, '/welcome'))}` } });
    if (error) {
      setMsg({ ok: false, text: /rate|security purposes|seconds/i.test(error.message) ? 'Please wait a minute before asking for another email.' : error.message });
      setCooldown(60);
      return;
    }
    setMsg({ ok: true, text: `A new confirmation link was sent to ${email}.` });
    setCooldown(60);
  }
  return (
    <div className="stack-sm">
      <button type="button" className="secondary" onClick={resend} disabled={cooldown > 0 || !email}>
        <Icon name="mail" size={18} />
        {cooldown > 0 ? `Resend available in ${cooldown}s` : 'Resend confirmation email'}
      </button>
      {msg && (
        <p className={`alert ${msg.ok ? 'ok' : 'error'}`} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

export const GOOGLE_ENABLED = process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH === 'true';

export function GoogleButton({ next = '/home' }: { next?: string }) {
  const [error, setError] = useState<string | null>(null);
  if (!GOOGLE_ENABLED) return null;
  async function go() {
    setError(null);
    const { error } = await supabaseBrowser().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}` },
    });
    if (error) setError(error.message);
  }
  return (
    <>
      <button type="button" className="secondary block" onClick={go}>
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        Continue with Google
      </button>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <div className="row" style={{ margin: '14px 0', gap: 10 }} aria-hidden="true">
        <hr className="divider" style={{ flex: 1, margin: 0 }} />
        <span className="small muted">or</span>
        <hr className="divider" style={{ flex: 1, margin: 0 }} />
      </div>
    </>
  );
}

export function safeNext(next: string | null, fallback = '/home'): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : fallback;
}
