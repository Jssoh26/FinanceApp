'use client';

import { useEffect, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { SettingsHead } from '@/components/settings';
import { Alert, Segmented, Toggle, useToast } from '@/components/ui';
import { updateProfile } from '@/lib/data';
import type { NotificationPrefs } from '@/lib/types';

const TOPICS: { key: keyof NotificationPrefs; label: string; hint: string }[] = [
  { key: 'budget', label: 'Budget', hint: 'When a category nears or passes its monthly target.' },
  { key: 'bills', label: 'Bills & subscriptions', hint: 'Payments due in the next few days, and trials ending.' },
  { key: 'goals', label: 'Goals', hint: 'Milestones reached and target dates coming up.' },
  { key: 'partner', label: 'Together', hint: 'Invitations, shared expenses and payments to confirm.' },
  { key: 'insights', label: 'Insights', hint: 'Unusually high spending in a category.' },
  { key: 'imports', label: 'Imports', hint: 'Statements you just saved.' },
];

export default function NotificationSettingsPage() {
  const { data, reload } = useFinance();
  const toast = useToast();
  const [prefs, setPrefs] = useState<NotificationPrefs>(data.profile.notification_prefs ?? {});
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPermission(typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported');
  }, []);

  async function save(next: NotificationPrefs) {
    setPrefs(next);
    setBusy(true);
    try {
      await updateProfile({ notification_prefs: next });
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggleBrowser(on: boolean) {
    if (!on) return save({ ...prefs, browser: false });
    if (permission === 'unsupported') return;
    const result = permission === 'granted' ? 'granted' : await Notification.requestPermission();
    setPermission(result);
    if (result === 'granted') await save({ ...prefs, browser: true });
  }

  const inApp = prefs.in_app !== false;

  return (
    <div className="settings-page">
      <SettingsHead title="Notifications" subtitle="Reminders are worked out from your own records. Choose which ones you see." />
      <div className="stack">
        <section className="card stack-sm">
          <Toggle checked={inApp} disabled={busy} onChange={(v) => void save({ ...prefs, in_app: v })} label="In-app notifications" hint="The bell and the Notifications page." />
          <div className="field">
            <span className="field-label">Show</span>
            <Segmented
              label="Which notifications to show"
              value={prefs.frequency ?? 'all'}
              onChange={(v) => void save({ ...prefs, frequency: v })}
              options={[
                { value: 'all', label: 'Everything' },
                { value: 'important', label: 'Important only' },
              ]}
            />
          </div>
        </section>
        <section className="card stack-sm" aria-labelledby="ns-topics">
          <h2 id="ns-topics" className="card-title">
            Topics
          </h2>
          {TOPICS.map((t) => (
            <Toggle key={t.key} checked={prefs[t.key] !== false} disabled={busy || !inApp} onChange={(v) => void save({ ...prefs, [t.key]: v })} label={t.label} hint={t.hint} />
          ))}
        </section>
        <section className="card stack-sm" aria-labelledby="ns-browser">
          <h2 id="ns-browser" className="card-title">
            Browser notifications
          </h2>
          <p className="small muted" style={{ margin: 0 }}>
            Shows important reminders as system notifications while StashIt is open. Only the title is shown — amounts stay inside the app.
          </p>
          {permission === 'unsupported' ? (
            <Alert kind="info">This browser doesn&apos;t support notifications. On iPhone, add StashIt to your Home Screen first.</Alert>
          ) : permission === 'denied' ? (
            <Alert kind="warn">Notifications are blocked for this site. Allow them in your browser&apos;s site settings, then come back.</Alert>
          ) : null}
          <Toggle checked={!!prefs.browser && permission === 'granted'} disabled={busy || permission === 'unsupported' || permission === 'denied'} onChange={(v) => void toggleBrowser(v)} label="Browser notifications on this device" />
          <p className="xs muted" style={{ margin: 0 }}>
            Email and push notifications when StashIt is closed need a mail or push service to be configured on the server; they are not sent yet.
          </p>
        </section>
      </div>
    </div>
  );
}
