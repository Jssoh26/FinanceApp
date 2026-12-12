'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFinance } from '@/components/FinanceProvider';
import { useNotifications } from '@/components/hooks';
import { Alert, EmptyState, PageHead, Segmented, useToast } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { upsertRow } from '@/lib/data';
import type { AppNotification, NotificationTopic } from '@/lib/notifications';

const TOPIC_LABEL: Record<NotificationTopic, string> = {
  budget: 'Budget',
  bills: 'Bills',
  goals: 'Goals',
  partner: 'Together',
  insights: 'Insights',
  imports: 'Imports',
};

type Filter = 'all' | 'unread' | 'important';

export default function NotificationsPage() {
  const f = useFinance();
  const notes = useNotifications();
  const router = useRouter();
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState(false);
  const prefs = f.data.profile.notification_prefs ?? {};
  const shown = notes.filter((n) => (filter === 'unread' ? !n.read : filter === 'important' ? n.important : true));
  const unread = notes.filter((n) => !n.read);

  async function mark(keys: string[], field: 'read_at' | 'dismissed_at') {
    if (!keys.length) return;
    setBusy(true);
    try {
      const now = new Date().toISOString();
      const states = new Map(f.data.notificationStates.map((s) => [s.key, s]));
      await Promise.all(
        keys.map((key) => {
          const prev = states.get(key);
          return upsertRow('notification_states', { key, read_at: field === 'read_at' ? now : (prev?.read_at ?? now), dismissed_at: field === 'dismissed_at' ? now : (prev?.dismissed_at ?? null) }, 'user_id,key');
        }),
      );
      await f.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update notifications.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function open(n: AppNotification) {
    if (!n.read) await mark([n.key], 'read_at');
    router.push(n.href);
  }

  return (
    <>
      <PageHead
        title="Notifications"
        subtitle="Reminders worked out from your own budgets, bills, goals and shared spaces."
        actions={
          <>
            <button type="button" className="secondary" disabled={busy || unread.length === 0} onClick={() => void mark(unread.map((n) => n.key), 'read_at')}>
              <Icon name="check" size={18} /> Mark all read
            </button>
            <Link href="/settings/notifications" className="button ghost" aria-label="Notification settings">
              <Icon name="settings" size={18} />
              <span className="hide-sm">Settings</span>
            </Link>
          </>
        }
      />

      {prefs.in_app === false ? (
        <Alert kind="info">
          In-app notifications are turned off. <Link href="/settings/notifications">Turn them back on</Link> to see budget, bill and goal reminders here.
        </Alert>
      ) : (
        <>
          <Segmented
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `All (${notes.length})` },
              { value: 'unread', label: `Unread (${unread.length})` },
              { value: 'important', label: 'Important' },
            ]}
          />
          {shown.length === 0 ? (
            <EmptyState icon="bell" title={filter === 'all' ? "You're all caught up" : 'Nothing here'} body="New reminders appear when a budget nears its limit, a bill is due, a goal hits a milestone or someone in your shared space adds an expense." />
          ) : (
            <ul className="notif-list" style={{ marginTop: 12 }}>
              {shown.map((n) => (
                <li key={n.key} className={`card notif ${n.read ? 'read' : ''}`}>
                  <div className={`notif-icon ${n.important ? 'important' : ''}`} aria-hidden="true">
                    <Icon name={n.icon} size={20} />
                  </div>
                  <button type="button" className="notif-body" onClick={() => void open(n)}>
                    <span className="row nowrap" style={{ gap: 6 }}>
                      {!n.read && <span className="dot" aria-label="Unread" />}
                      <strong>{n.title}</strong>
                    </span>
                    <span className="small muted">{n.body}</span>
                    <span className="xs muted">
                      {TOPIC_LABEL[n.topic]} · {n.date === f.today ? 'Today' : n.date}
                      {n.important ? ' · Important' : ''}
                    </span>
                  </button>
                  <button type="button" className="ghost icon-btn" aria-label={`Dismiss: ${n.title}`} disabled={busy} onClick={() => void mark([n.key], 'dismissed_at')}>
                    <Icon name="x" size={18} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="xs muted" style={{ marginTop: 12 }}>
            Dismissed reminders stay hidden. StashIt only stores whether you read or dismissed each one, not its content.
          </p>
        </>
      )}
    </>
  );
}
