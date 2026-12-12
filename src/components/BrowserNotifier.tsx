'use client';

import { useEffect } from 'react';
import type { AppNotification } from '@/lib/notifications';

const SHOWN_KEY = 'stashit.notified';

/**
 * Shows important, unread reminders as system notifications — only when the user turned on
 * "Browser notifications" in Settings and granted permission. Titles only: amounts stay inside the
 * app so they never appear on a lock screen. Each reminder is shown at most once per device.
 */
export function BrowserNotifier({ enabled, notes }: { enabled: boolean; notes: AppNotification[] }) {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
    let shown: string[] = [];
    try {
      shown = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? '[]') as string[];
    } catch {
      shown = [];
    }
    const seen = new Set(shown);
    const fresh = notes.filter((n) => n.important && !n.read && !seen.has(n.key)).slice(0, 3);
    for (const n of fresh) {
      try {
        const note = new Notification(n.title, { body: 'Open StashIt for details.', tag: n.key, icon: '/icons/icon-192.png' });
        note.onclick = () => {
          window.focus();
          window.location.assign(n.href);
        };
        seen.add(n.key);
      } catch {
        // Some browsers only allow notifications from a service worker; skip quietly.
      }
    }
    if (fresh.length) {
      try {
        localStorage.setItem(SHOWN_KEY, JSON.stringify([...seen].slice(-200)));
      } catch {
        // storage unavailable
      }
    }
  }, [enabled, notes]);
  return null;
}
