'use client';

import Link from 'next/link';
import { Icon } from './Icon';

export const SETTINGS_SECTIONS = [
  { href: '/settings/account', icon: 'user', title: 'Account & security', body: 'Email, password, sign-in methods and signing out everywhere.' },
  { href: '/settings/preferences', icon: 'globe', title: 'Profile & region', body: 'Name, phone, country, main currency, time zone and date format.' },
  { href: '/settings/appearance', icon: 'palette', title: 'Appearance', body: 'Theme, accent colour, motion and Hazel the mascot.' },
  { href: '/settings/notifications', icon: 'bell', title: 'Notifications', body: 'Which reminders you get, and browser notifications.' },
  { href: '/settings/categories', icon: 'tag', title: 'Categories', body: 'Add, rename, recolour, nest and archive categories.' },
  { href: '/settings/currency', icon: 'coins', title: 'Currencies & rates', body: 'Your main currency and the exchange rates used to convert.' },
  { href: '/settings/privacy', icon: 'shield-check', title: 'Privacy & data', body: 'Download everything, receipt photos, sharing, and deleting your account.' },
] as const;

export function SettingsHead({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        <Link href="/settings" className="back-link small">
          <Icon name="arrow-left" size={16} /> Settings
        </Link>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
    </div>
  );
}
