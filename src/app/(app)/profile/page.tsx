'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useFinance } from '@/components/FinanceProvider';
import { useGame } from '@/components/hooks';
import { PageHead, Progress } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { SETTINGS_SECTIONS } from '@/components/settings';
import { questionnaireCompletion } from '@/lib/personalise';
import { ROLE_LABELS } from '@/lib/labels';
import { supabaseBrowser } from '@/lib/supabase/client';

export default function ProfilePage() {
  const { data, currency } = useFinance();
  const game = useGame();
  const [signingOut, setSigningOut] = useState(false);
  const p = data.profile;
  const name = [p.first_name, p.last_name].filter(Boolean).join(' ') || p.display_name || 'Your profile';
  const initials = (p.first_name?.[0] ?? p.display_name?.[0] ?? data.userEmail?.[0] ?? '?').toUpperCase() + (p.last_name?.[0]?.toUpperCase() ?? '');
  const completion = questionnaireCompletion(p.questionnaire ?? {});
  const spaces = data.households.map((h) => ({ h, me: data.members.find((m) => m.household_id === h.id && m.user_id === data.userId), count: data.members.filter((m) => m.household_id === h.id).length }));

  async function signOut() {
    setSigningOut(true);
    await supabaseBrowser().auth.signOut({ scope: 'local' }).catch(() => {});
    window.location.assign('/login');
  }

  return (
    <>
      <PageHead title="Profile" />
      <div className="main-aside">
        <div className="stack">
          <section className="card profile-card">
            <span className="avatar" aria-hidden="true">
              {initials}
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <h2 className="card-title truncate">{name}</h2>
              <p className="small muted truncate" style={{ margin: 0 }}>
                {data.userEmail} {data.emailConfirmed && <span className="badge good">Verified</span>}
              </p>
              <p className="xs muted" style={{ margin: '4px 0 0' }}>
                {currency} · {p.time_zone}
                {p.phone_e164 ? ` · ${p.phone_e164}` : ''}
              </p>
            </div>
            <Link href="/settings/preferences" className="button secondary small">
              <Icon name="pencil" size={16} /> Edit
            </Link>
          </section>

          <section className="card stack-sm">
            <div className="row between">
              <h2 className="card-title">
                Level {game.level} · {game.levelName}
              </h2>
              <Link href="/rewards" className="small">
                Rewards
              </Link>
            </div>
            <Progress value={game.xp - game.levelFloor} max={Math.max(1, game.nextLevelAt - game.levelFloor)} label="Progress to next level" />
            <p className="xs muted" style={{ margin: 0 }}>
              {game.xp.toLocaleString()} XP · tracking streak {game.streaks.tracking.current} day{game.streaks.tracking.current === 1 ? '' : 's'} · {game.achievements.filter((a) => a.earned).length} badges
            </p>
          </section>

          <section className="card stack-sm">
            <h2 className="card-title">Shared spaces</h2>
            {spaces.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>
                You&apos;re not sharing with anyone. <Link href="/together">Set up a couple or family space</Link> — you choose exactly what each person sees.
              </p>
            ) : (
              <ul className="plain-list small">
                {spaces.map(({ h, me, count }) => (
                  <li key={h.id} className="row between">
                    <span>
                      <strong>{h.name}</strong> · {h.kind === 'couple' ? 'Couple' : 'Family'} · {count} member{count === 1 ? '' : 's'}
                    </span>
                    <span className="badge">{me ? ROLE_LABELS[me.role].label : ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card stack-sm">
            <h2 className="card-title">Personalisation</h2>
            <Progress value={completion} max={1} label="Questionnaire completion" />
            <p className="small muted" style={{ margin: 0 }}>
              {Math.round(completion * 100)}% answered. Your answers shape suggestions and starter plans — they never stand in for real figures.
            </p>
            <div className="btn-row">
              <Link href="/welcome" className="button secondary small">
                {completion < 1 ? 'Finish my answers' : 'Review my answers'}
              </Link>
            </div>
          </section>
        </div>

        <aside className="stack">
          <nav className="card" aria-label="Settings">
            <ul className="plain-list">
              {SETTINGS_SECTIONS.map((s) => (
                <li key={s.href}>
                  <Link href={s.href} className="row nowrap profile-link">
                    <Icon name={s.icon} size={18} />
                    <span style={{ flex: 1 }}>{s.title}</span>
                    <Icon name="chevron-right" size={16} />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <button type="button" className="secondary" onClick={() => void signOut()} disabled={signingOut}>
            <Icon name="log-out" size={18} /> {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </aside>
      </div>
    </>
  );
}
