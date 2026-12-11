'use client';

import Link from 'next/link';
import { PageHead } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { SETTINGS_SECTIONS } from '@/components/settings';
import { useFinance } from '@/components/FinanceProvider';

export default function SettingsPage() {
  const { data } = useFinance();
  return (
    <>
      <PageHead title="Settings" subtitle={data.userEmail ? `Signed in as ${data.userEmail}` : undefined} />
      <ul className="settings-list">
        {SETTINGS_SECTIONS.map((s) => (
          <li key={s.href}>
            <Link href={s.href} className="card settings-link">
              <span className="settings-icon" aria-hidden="true">
                <Icon name={s.icon} size={20} />
              </span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <strong>{s.title}</strong>
                <span className="small muted" style={{ display: 'block' }}>
                  {s.body}
                </span>
              </span>
              <Icon name="chevron-right" size={18} />
            </Link>
          </li>
        ))}
        <li>
          <Link href="/data" className="card settings-link">
            <span className="settings-icon" aria-hidden="true">
              <Icon name="file-check" size={20} />
            </span>
            <span style={{ minWidth: 0, flex: 1 }}>
              <strong>Imports & rules</strong>
              <span className="small muted" style={{ display: 'block' }}>
                Statements you imported, merchant rules, and clearing saved data.
              </span>
            </span>
            <Icon name="chevron-right" size={18} />
          </Link>
        </li>
      </ul>
    </>
  );
}
