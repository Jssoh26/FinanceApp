'use client';

import { useEffect, useState } from 'react';
import type { UserIdentity } from '@supabase/supabase-js';
import { useFinance } from '@/components/FinanceProvider';
import { SettingsHead } from '@/components/settings';
import { Alert } from '@/components/ui';
import { NewPasswordFields, PasswordField, checkNewPassword, type NewPasswordState } from '@/components/auth';
import { expectSignOut, supabaseBrowser } from '@/lib/supabase/client';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function AccountSettingsPage() {
  const { data } = useFinance();
  const [identities, setIdentities] = useState<UserIdentity[]>([]);
  const [lastSignIn, setLastSignIn] = useState<string | null>(null);

  useEffect(() => {
    supabaseBrowser()
      .auth.getUser()
      .then(({ data: u }) => {
        setIdentities(u.user?.identities ?? []);
        setLastSignIn(u.user?.last_sign_in_at ?? null);
      })
      .catch(() => {});
  }, []);

  const hasPassword = identities.some((i) => i.provider === 'email') || identities.length === 0;
  const personal = [data.userEmail ?? '', data.profile.first_name ?? '', data.profile.last_name ?? ''].filter(Boolean);

  return (
    <div className="settings-page">
      <SettingsHead title="Account & security" subtitle="Passwords are handled by Supabase Auth and never stored by StashIt." />
      <div className="stack">
        <section className="card stack-sm" aria-labelledby="acc-signin">
          <h2 id="acc-signin" className="card-title">
            Sign-in
          </h2>
          <p className="small" style={{ margin: 0 }}>
            <strong>{data.userEmail}</strong> {data.emailConfirmed ? <span className="badge good">Verified</span> : <span className="badge warn">Not verified</span>}
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            Sign-in methods: {identities.length ? identities.map((i) => (i.provider === 'email' ? 'Email & password' : i.provider[0].toUpperCase() + i.provider.slice(1))).join(', ') : 'Email & password'}
            {lastSignIn ? ` · Last sign-in ${new Date(lastSignIn).toLocaleString('en-SG', { timeZone: data.profile.time_zone, dateStyle: 'medium', timeStyle: 'short' })}` : ''}
          </p>
        </section>
        <ChangeEmail current={data.userEmail ?? ''} />
        <ChangePassword email={data.userEmail ?? ''} hasPassword={hasPassword} personal={personal} />
        <SignOutEverywhere />
      </div>
    </div>
  );
}

function ChangeEmail({ current }: { current: string }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const next = email.trim().toLowerCase();
    if (!EMAIL_RE.test(next)) return setMsg({ kind: 'error', text: 'Enter a valid email address.' });
    if (next === current.toLowerCase()) return setMsg({ kind: 'error', text: 'That is already your email address.' });
    setBusy(true);
    const { error } = await supabaseBrowser().auth.updateUser({ email: next }, { emailRedirectTo: `${window.location.origin}/auth/confirm?next=/settings/account` });
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: error.message || 'The email could not be changed.' });
    setEmail('');
    setMsg({ kind: 'ok', text: `Check ${next} (and possibly your current inbox) for a confirmation link. Your email changes once it's confirmed.` });
  }

  return (
    <form className="card stack-sm" onSubmit={submit} aria-labelledby="acc-email">
      <h2 id="acc-email" className="card-title">
        Change email
      </h2>
      {msg && (
        <Alert kind={msg.kind === 'ok' ? 'ok' : 'error'} role={msg.kind === 'ok' ? 'status' : 'alert'}>
          {msg.text}
        </Alert>
      )}
      <div className="field">
        <label htmlFor="acc-new-email">New email address</label>
        <input id="acc-new-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </div>
      <div className="btn-row">
        <button type="submit" disabled={busy || !email.trim()}>
          {busy ? 'Sending…' : 'Send confirmation link'}
        </button>
      </div>
    </form>
  );
}

function ChangePassword({ email, hasPassword, personal }: { email: string; hasPassword: boolean; personal: string[] }) {
  const [current, setCurrent] = useState('');
  const [pw, setPw] = useState<NewPasswordState>({ password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const problem = await checkNewPassword(pw, personal);
      if (problem) return setMsg({ kind: 'error', text: problem });
      const sb = supabaseBrowser();
      if (hasPassword) {
        // Confirm it's really the account holder before changing the password.
        const { error: authErr } = await sb.auth.signInWithPassword({ email, password: current });
        if (authErr) return setMsg({ kind: 'error', text: 'Your current password is not correct.' });
      }
      const { error } = await sb.auth.updateUser({ password: pw.password });
      if (error) return setMsg({ kind: 'error', text: error.message || 'The password could not be changed.' });
      setCurrent('');
      setPw({ password: '', confirm: '' });
      setMsg({ kind: 'ok', text: hasPassword ? 'Password changed.' : 'Password set. You can now also sign in with your email and password.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card stack-sm" onSubmit={submit} aria-labelledby="acc-pw">
      <h2 id="acc-pw" className="card-title">
        {hasPassword ? 'Change password' : 'Set a password'}
      </h2>
      {msg && (
        <Alert kind={msg.kind === 'ok' ? 'ok' : 'error'} role={msg.kind === 'ok' ? 'status' : 'alert'}>
          {msg.text}
        </Alert>
      )}
      {hasPassword && <PasswordField id="acc-current" label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" />}
      <NewPasswordFields value={pw} onChange={setPw} personal={personal} labels={['New password', 'Confirm new password']} />
      <div className="btn-row">
        <button type="submit" disabled={busy || (hasPassword && !current) || !pw.password}>
          {busy ? 'Saving…' : hasPassword ? 'Change password' : 'Set password'}
        </button>
      </div>
    </form>
  );
}

function SignOutEverywhere() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  async function run(scope: 'global' | 'others') {
    setBusy(true);
    setError(null);
    setDone(false);
    if (scope === 'global') expectSignOut('/login');
    const { error: e } = await supabaseBrowser().auth.signOut({ scope });
    setBusy(false);
    if (e) {
      expectSignOut(null);
      return setError(e.message || 'Could not sign out.');
    }
    if (scope === 'global') window.location.assign('/login');
    else setDone(true);
  }
  return (
    <section className="card stack-sm" aria-labelledby="acc-sessions">
      <h2 id="acc-sessions" className="card-title">
        Sessions
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Lost a device or signed in somewhere public? Sign out of StashIt on every other device.
      </p>
      {error && <Alert kind="error">{error}</Alert>}
      {done && <Alert kind="ok">Signed out on every other device. You stay signed in here.</Alert>}
      <div className="btn-row">
        <button type="button" className="secondary" disabled={busy} onClick={() => void run('others')}>
          Sign out other devices
        </button>
        <button type="button" className="ghost danger" disabled={busy} onClick={() => void run('global')}>
          Sign out everywhere
        </button>
      </div>
    </section>
  );
}
