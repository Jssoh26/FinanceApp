'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AuthShell } from '@/components/AuthShell';
import { ResendConfirmation } from '@/components/auth';
import { supabaseBrowser } from '@/lib/supabase/client';

/** Shown to a signed-in user whose email address is not confirmed yet. Money pages stay locked. */
export default function VerifyEmailPage() {
  const [email, setEmail] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    supabaseBrowser()
      .auth.getUser()
      .then(({ data }) => {
        if (data.user?.email_confirmed_at) window.location.replace('/home');
        setEmail(data.user?.email ?? null);
      });
  }, []);

  async function recheck() {
    setChecking(true);
    setNote(null);
    const sb = supabaseBrowser();
    await sb.auth.refreshSession();
    const { data } = await sb.auth.getUser();
    setChecking(false);
    if (data.user?.email_confirmed_at) window.location.assign('/welcome');
    else setNote('Still waiting for confirmation. Open the link in the email, then try again.');
  }

  async function signOut() {
    await supabaseBrowser().auth.signOut();
    window.location.assign('/login');
  }

  return (
    <AuthShell title="Confirm your email" mood="thinking" subtitle="One last step to unlock your account.">
      {email ? (
        <>
          <p>
            We sent a confirmation link to <strong>{email}</strong>. Until it&apos;s confirmed, StashIt doesn&apos;t show or save any financial information for this account.
          </p>
          <div className="stack-sm">
            <ResendConfirmation email={email} />
            <button type="button" onClick={recheck} disabled={checking}>
              {checking ? 'Checking…' : "I've confirmed — continue"}
            </button>
            {note && <p className="alert info">{note}</p>}
          </div>
          <p className="small muted" style={{ marginTop: 16 }}>
            Wrong address?{' '}
            <button type="button" className="link" onClick={signOut}>
              Sign out
            </button>{' '}
            and create the account again.
          </p>
        </>
      ) : (
        <>
          <p>Open the confirmation link we emailed you, then sign in.</p>
          <Link className="button" href="/login">
            Go to sign in
          </Link>
        </>
      )}
    </AuthShell>
  );
}
