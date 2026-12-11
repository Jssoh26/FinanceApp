'use client';

import { useEffect, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, LoadingPage } from '@/components/ui';
import { Logo, Mascot } from '@/components/brand';
import { Icon } from '@/components/Icon';
import { authFirstName, previewInvitation, respondToInvitation, type InvitationPreview } from '@/lib/data';
import { ROLE_LABELS } from '@/lib/labels';
import type { HouseholdRole } from '@/lib/types';

/**
 * Accept or decline a household invitation from a private link. Nothing is linked until the
 * invitee — signed in with the invited, verified email — explicitly accepts here.
 */
export default function InvitePage() {
  const { data, fmtDate } = useFinance();
  const [token, setToken] = useState<string | null>(null);
  const [preview, setPreview] = useState<InvitationPreview | null | 'missing'>(null);
  const [name, setName] = useState(data.profile.display_name || data.profile.first_name || '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<'accepted' | 'declined' | null>(null);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('token');
    setToken(t);
    if (!t || !/^[0-9a-f]{64}$/.test(t)) {
      setPreview('missing');
      return;
    }
    previewInvitation(t)
      .then((p) => setPreview(p ?? 'missing'))
      .catch(() => setPreview('missing'));
    void authFirstName().then((given) => given && setName((n) => n || given.slice(0, 40)));
  }, []);

  async function respond(accept: boolean) {
    if (!token) return;
    if (accept && !name.trim()) return setError('Enter the name others in the household will see.');
    setBusy(true);
    setError(null);
    try {
      await respondToInvitation({ token, accept, displayName: name.trim().slice(0, 40) });
      setDone(accept ? 'accepted' : 'declined');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not respond to the invitation.');
    } finally {
      setBusy(false);
    }
  }

  if (preview === null) return <LoadingPage label="Opening invitation…" />;

  const finishHref = data.profile.onboarding_step === 'done' || data.profile.onboarding_step === 'skipped' ? '/together' : '/welcome';

  return (
    <div className="onboard" style={{ maxWidth: 560 }}>
      <div style={{ marginBottom: 16 }}>
        <Logo size={32} />
      </div>
      <div className="card">
        {preview === 'missing' ? (
          <>
            <h1>Invitation not found</h1>
            <p className="muted">The link may be incomplete, or the invitation was withdrawn. Ask the person who invited you to send a new link.</p>
            <a className="button" href="/home">
              Go to StashIt
            </a>
          </>
        ) : done === 'accepted' ? (
          <>
            <Mascot size={88} mood="cheer" />
            <h1>You&apos;re in!</h1>
            <p>
              You joined <strong>{preview.household_name}</strong>. Your personal finances stay private — by default you share only expenses you mark as joint. You can change this any time under Together → Privacy.
            </p>
            <a className="button" href={finishHref}>
              Continue <Icon name="arrow-right" size={18} />
            </a>
          </>
        ) : done === 'declined' ? (
          <>
            <h1>Invitation declined</h1>
            <p className="muted">Nothing was shared. The person who invited you can send a new invitation later if you change your mind.</p>
            <a className="button secondary" href="/home">
              Go to StashIt
            </a>
          </>
        ) : (
          <>
            <div className="row nowrap" style={{ gap: 14, marginBottom: 8 }}>
              <span className="stat-icon" style={{ width: 52, height: 52, borderRadius: 16 }}>
                <Icon name={preview.household_kind === 'couple' ? 'heart' : 'users'} size={26} />
              </span>
              <div>
                <h1 style={{ margin: 0 }}>{preview.household_name}</h1>
                <p className="muted" style={{ margin: 0 }}>
                  {preview.invited_by_name ? `${preview.invited_by_name} invited you` : 'You were invited'} to {preview.household_kind === 'couple' ? 'manage money together as a couple' : 'join their family space'}.
                </p>
              </div>
            </div>
            {preview.status !== 'pending' ? (
              <Alert kind="warn">This invitation has already been {preview.status === 'accepted' ? 'used' : preview.status}.</Alert>
            ) : new Date(preview.expires_at) <= new Date() ? (
              <Alert kind="warn">This invitation expired on {fmtDate(preview.expires_at.slice(0, 10))}. Ask for a new one.</Alert>
            ) : !preview.email_matches ? (
              <Alert kind="warn">
                This invitation was sent to a different email address than the one you&apos;re signed in with ({data.userEmail}). Sign out and sign in with the invited address to respond.
              </Alert>
            ) : (
              <>
                <ul className="small stack-sm" style={{ paddingLeft: 18 }}>
                  <li>
                    Your role: <strong>{ROLE_LABELS[preview.role as HouseholdRole]?.label ?? preview.role}</strong> — {ROLE_LABELS[preview.role as HouseholdRole]?.detail}
                  </li>
                  <li>Members see shared expenses, joint goals and trips, and who owes whom.</li>
                  <li>
                    <strong>Your own transactions, income and goals stay private</strong> unless you choose to share them later.
                  </li>
                  <li>You can leave at any time; access ends immediately.</li>
                </ul>
                <div className="field">
                  <label htmlFor="inv-name">Your name in this household</label>
                  <input id="inv-name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
                </div>
                {error && <Alert kind="error">{error}</Alert>}
                <div className="btn-row" style={{ marginTop: 12 }}>
                  <button onClick={() => respond(true)} disabled={busy}>
                    {busy ? 'Saving…' : 'Accept and join'}
                  </button>
                  <button className="secondary" onClick={() => respond(false)} disabled={busy}>
                    Decline
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
