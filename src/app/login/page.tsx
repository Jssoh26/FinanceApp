'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthShell } from '@/components/AuthShell';
import { GoogleButton, PasswordField, ResendConfirmation, safeNext } from '@/components/auth';
import { supabaseBrowser } from '@/lib/supabase/client';

function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setUnconfirmed(false);
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setBusy(false);
      if (/email not confirmed/i.test(error.message)) {
        setUnconfirmed(true);
        return setError('Please confirm your email address first. Check your inbox for the link we sent.');
      }
      return setError(/invalid login credentials/i.test(error.message) ? 'Wrong email or password.' : error.message);
    }
    // Full navigation so the server sees the new session cookie straight away.
    window.location.assign(safeNext(params.get('next')));
  }

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your StashIt.">
      <GoogleButton next={safeNext(params.get('next'))} />
      <form onSubmit={onSubmit} noValidate>
        {params.get('reset') === 'ok' && <p className="alert ok">Password updated. Sign in with your new password.</p>}
        {params.get('verified') === '1' && <p className="alert ok">Email confirmed. Sign in to continue.</p>}
        {params.get('error') === 'link' && (
          <p className="alert info">
            We couldn&apos;t sign you in from that link in this browser. If it was your confirmation email, your address is probably confirmed already, so sign in
            below. If sign-in says it isn&apos;t confirmed, request a new link.
          </p>
        )}
        {params.get('deleted') === '1' && (
          <p className="alert ok" role="status">
            Your StashIt account and its data have been deleted.
          </p>
        )}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <PasswordField id="password" label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
        {unconfirmed && (
          <div style={{ marginTop: 10 }}>
            <ResendConfirmation email={email.trim()} />
          </div>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <button type="submit" disabled={busy || !email || !password}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <span className="spacer" />
          <Link href="/forgot-password" className="small">
            Forgot password?
          </Link>
        </div>
        <p className="small muted" style={{ marginTop: 16 }}>
          New to StashIt? <Link href={params.get('next') ? `/signup?next=${encodeURIComponent(safeNext(params.get('next')))}` : '/signup'}>Create an account</Link>
        </p>
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
