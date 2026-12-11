'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AuthShell } from '@/components/AuthShell';
import { checkNewPassword, NewPasswordFields, type NewPasswordState } from '@/components/auth';
import { supabaseBrowser } from '@/lib/supabase/client';

export default function UpdatePasswordPage() {
  const [pw, setPw] = useState<NewPasswordState>({ password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    supabaseBrowser()
      .auth.getUser()
      .then(({ data }) => setEmail(data.user?.email ?? null));
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const problem = await checkNewPassword(pw, email ? [email] : []);
    if (problem) {
      setBusy(false);
      return setError(problem);
    }
    const sb = supabaseBrowser();
    const { error } = await sb.auth.updateUser({ password: pw.password });
    if (error) {
      setBusy(false);
      return setError(/different from the old/i.test(error.message) ? 'Choose a password different from your current one.' : error.message);
    }
    await sb.auth.signOut();
    window.location.assign('/login?reset=ok');
  }

  if (email === null) {
    return (
      <AuthShell title="Link expired" mood="thinking">
        <p>This reset link is invalid or has expired.</p>
        <Link className="button" href="/forgot-password">
          Request a new link
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" subtitle="You'll be signed out everywhere and asked to sign in again.">
      <form onSubmit={onSubmit} noValidate>
        <NewPasswordFields value={pw} onChange={setPw} personal={email ? [email] : []} labels={['New password', 'Confirm new password']} />
        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="block" disabled={busy || email === undefined} style={{ marginTop: 12 }}>
          {busy ? 'Saving…' : 'Update password'}
        </button>
      </form>
    </AuthShell>
  );
}
