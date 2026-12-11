'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useFinance } from '@/components/FinanceProvider';
import { SettingsHead } from '@/components/settings';
import { draftFromProfile, profilePatch, ProfileFields, type ProfileDraft } from '@/components/ProfileFields';
import { Alert, useToast } from '@/components/ui';
import { updateProfile } from '@/lib/data';
import { browserTimeZone } from '@/lib/locale';

export default function PreferencesPage() {
  const { data, reload } = useFinance();
  const toast = useToast();
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(data.profile, browserTimeZone()));
  const [errors, setErrors] = useState<Partial<Record<keyof ProfileDraft, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currencyChanged = draft.currency !== data.profile.currency;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const { patch, errors: errs } = profilePatch(draft);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await updateProfile(patch);
      await reload();
      toast('Saved.', 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your details.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-page">
      <SettingsHead title="Profile & region" subtitle="Used to personalise StashIt and to show amounts and dates the way you expect." />
      <form className="card stack" onSubmit={save} noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        <ProfileFields draft={draft} onChange={setDraft} errors={errors} />
        {currencyChanged && (
          <Alert kind="info">
            Totals will be shown in {draft.currency}. Saved amounts keep their own currency; other currencies are converted with the rates in{' '}
            <Link href="/settings/currency">Currencies &amp; rates</Link>.
          </Alert>
        )}
        <div className="btn-row">
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
      <section className="card stack-sm" style={{ marginTop: 16 }}>
        <h2 className="card-title">Personalisation</h2>
        <p className="small muted" style={{ margin: 0 }}>
          Update your answers about work, habits and goals to refresh StashIt&apos;s suggestions. Suggestions never invent figures — they only use what you enter.
        </p>
        <div className="btn-row">
          <Link href="/welcome" className="button secondary">
            Review my answers
          </Link>
        </div>
      </section>
    </div>
  );
}
