'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AuthShell } from '@/components/AuthShell';
import { checkNewPassword, GoogleButton, NewPasswordFields, ResendConfirmation, safeNext, type NewPasswordState } from '@/components/auth';
import { supabaseBrowser } from '@/lib/supabase/client';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function SignupPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState<NewPasswordState>({ password: '', confirm: '' });
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  // Where to land after confirming (e.g. back to a partner invitation). Read on the client only.
  const [next, setNext] = useState('/welcome');
  useEffect(() => setNext(safeNext(new URLSearchParams(window.location.search).get('next'), '/welcome')), []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const em = email.trim();
    if (!EMAIL_RE.test(em)) return setError('Enter a valid email address.');
    if (!agree) return setError('Please confirm you have read how StashIt handles your data.');
    setBusy(true);
    const problem = await checkNewPassword(pw, [em, name]);
    if (problem) {
      setBusy(false);
      return setError(problem);
    }
    const { data, error } = await supabaseBrowser().auth.signUp({
      email: em,
      password: pw.password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}`,
        // Kept on the auth user only, so the welcome step can pre-fill it after confirmation.
        data: name.trim() ? { first_name: name.trim().slice(0, 60) } : undefined,
      },
    });
    setBusy(false);
    if (error) return setError(/already registered|already exists/i.test(error.message) ? 'An account with this email already exists. Sign in instead.' : error.message);
    setPw({ password: '', confirm: '' });
    if (data.session && data.user?.email_confirmed_at) {
      window.location.assign(next);
    } else {
      setSent(true);
    }
  }

  if (sent) {
    return (
      <AuthShell title="Check your email" mood="happy">
        <p>
          We sent a confirmation link to <strong>{email.trim()}</strong>. Open it to verify your address — your account can&apos;t see any money pages until you do.
        </p>
        <ul className="small muted">
          <li>The link works once and expires after a while.</li>
          <li>Check spam or promotions if you can&apos;t find it.</li>
        </ul>
        <ResendConfirmation email={email.trim()} next={next} />
        <p className="small muted" style={{ marginTop: 16 }}>
          Already confirmed? <Link href={next === '/welcome' ? '/login' : `/login?next=${encodeURIComponent(next)}`}>Sign in</Link>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Create your StashIt" subtitle="Grow your money, grow your future. It takes about a minute.">
      <GoogleButton next={next} />
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="name">
            First name <span className="hint">optional — used to personalise greetings</span>
          </label>
          <input id="name" autoComplete="given-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <NewPasswordFields value={pw} onChange={setPw} personal={[email, name]} />
        <label className="checkbox" style={{ alignItems: 'flex-start', fontWeight: 400 }}>
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ marginTop: 4 }} />
          <span className="small">
            I understand StashIt stores only the transactions I confirm. Statements are read on my device and not uploaded, and nothing is shared with a partner unless I choose to.
          </span>
        </label>
        {error && (
          <p className="alert error" role="alert" style={{ marginTop: 12 }}>
            {error}
          </p>
        )}
        <button type="submit" className="block" disabled={busy} style={{ marginTop: 16 }}>
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
        <p className="small muted" style={{ marginTop: 16 }}>
          Already have an account? <Link href="/login">Sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
