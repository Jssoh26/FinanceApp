'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useFinance } from '@/components/FinanceProvider';
import { useGame, useUpcomingBills } from '@/components/hooks';
import { Alert, Confetti, Field, Modal, PageHead, Progress, Ring, Segmented, StatCard, useToast } from '@/components/ui';
import { Mascot } from '@/components/brand';
import { Icon } from '@/components/Icon';
import { CategoryPicker, MoneyInput } from '@/components/inputs';
import { CHALLENGE_TEMPLATES, challengeProgress, type Streak } from '@/lib/gamification';
import { periodStats } from '@/lib/analytics';
import { addDays, weekStart, weekday } from '@/lib/dates';
import { deleteRow, insertRow, updateRow, upsertRow } from '@/lib/data';
import type { Cents } from '@/lib/money';
import type { Challenge, WeeklyReview } from '@/lib/types';

export default function RewardsPage() {
  const f = useFinance();
  const { data } = f;
  const game = useGame();
  const toast = useToast();
  const [confetti, setConfetti] = useState(0);
  const [cheer, setCheer] = useState('');
  const recorded = useRef(false);

  // Record first-unlock dates for newly earned achievements (keeps a history; XP itself is derived).
  useEffect(() => {
    if (recorded.current) return;
    recorded.current = true;
    const known = new Set(data.unlocks.map((u) => u.key));
    const fresh = game.achievements.filter((a) => a.earned && !known.has(a.key));
    if (!fresh.length) return;
    Promise.all(fresh.map((a) => upsertRow('achievement_unlocks', { key: a.key }, 'user_id,key')))
      .then(() => {
        toast(fresh.length === 1 ? `Badge unlocked: ${fresh[0].title}` : `${fresh.length} badges unlocked!`, 'ok');
        setCheer(fresh.length === 1 ? 'New badge!' : 'New badges!');
        setConfetti((n) => n + 1);
        return f.reload();
      })
      .catch(() => {});
  }, [data.unlocks, game.achievements, toast, f]);

  const pct = game.nextLevelAt > game.levelFloor ? (game.xp - game.levelFloor) / (game.nextLevelAt - game.levelFloor) : 1;
  const unlockedAt = new Map(data.unlocks.map((u) => [u.key, u.unlocked_at]));
  const earned = game.achievements.filter((a) => a.earned).length;

  return (
    <>
      <Confetti fire={confetti} cheer={cheer} />
      <PageHead title="Rewards" subtitle="Points for building good habits: tracking, reviewing and saving. Spending never earns points." />

      <section className="card level-card" aria-label="Your level">
        <Ring pct={pct} size={112} stroke={10} label={`Level ${game.level}, ${Math.round(pct * 100)}% to the next level`}>
          <div style={{ textAlign: 'center' }}>
            <div className="xs muted">Level</div>
            <strong style={{ fontSize: '1.6rem' }}>{game.level}</strong>
          </div>
        </Ring>
        <div className="stack-sm" style={{ minWidth: 0, flex: 1 }}>
          <h2 className="card-title">{game.levelName}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {game.xp.toLocaleString()} XP · {(game.nextLevelAt - game.xp).toLocaleString()} XP to level {game.level + 1}
          </p>
          <Progress value={game.xp - game.levelFloor} max={Math.max(1, game.nextLevelAt - game.levelFloor)} label="Progress to next level" />
          <p className="xs muted" style={{ margin: 0 }}>
            {earned} of {game.achievements.length} badges earned
          </p>
        </div>
        {data.profile.mascot_enabled && <Mascot size={88} mood={pct > 0.8 ? 'cheer' : 'happy'} />}
      </section>

      <div className="grid grid-4" style={{ marginTop: 16 }}>
        <StreakCard title="Tracking" icon="calendar-check" streak={game.streaks.tracking} hint="Days with something recorded. One missed day a week is forgiven." />
        <StreakCard title="Weekly reviews" icon="clipboard-check" streak={game.streaks.reviews} hint="Weeks in a row with a review." />
        <StreakCard title="Saving" icon="piggy-bank" streak={game.streaks.saving} hint="Weeks in a row with a deposit to a goal." />
        <StreakCard title="Within budget" icon="shield-check" streak={game.streaks.budget} hint="Complete months where every budgeted category stayed on target." />
      </div>

      <div className="main-aside" style={{ marginTop: 16 }}>
        <div className="stack">
          <WeeklyReviewCard />
          <Challenges
            onComplete={() => {
              setCheer('Challenge complete!');
              setConfetti((n) => n + 1);
            }}
          />
        </div>
        <aside className="stack">
          <section className="card stack-sm" aria-labelledby="xp-how">
            <h2 id="xp-how" className="card-title">
              Where your XP comes from
            </h2>
            {game.xpBreakdown.length === 0 ? (
              <p className="small muted">Nothing yet. Record a transaction, make a goal deposit or complete a weekly review to start.</p>
            ) : (
              <ul className="plain-list small">
                {game.xpBreakdown.map((b) => (
                  <li key={b.label} className="row between">
                    <span>{b.label}</span>
                    <strong className="num">+{b.xp}</strong>
                  </li>
                ))}
              </ul>
            )}
            <details className="xs muted">
              <summary>How points work</summary>
              <p>10 per day you track, 50 per weekly review, 100 per month within budget, 5 per goal deposit (up to 3 a day), 200 per goal completed, 150 per challenge, 30 per 10% of a debt paid off, plus savings milestones. Points never come from how much you spend or borrow.</p>
            </details>
          </section>
        </aside>
      </div>

      <section style={{ marginTop: 16 }} aria-labelledby="badges">
        <h2 id="badges" className="section-title">
          Badges
        </h2>
        <div className="badge-grid">
          {game.achievements.map((a) => (
            <div key={a.key} className={`card achievement ${a.earned ? 'earned' : ''} tier-${a.tier}`}>
              <div className="achievement-icon" aria-hidden="true">
                <Icon name={a.icon} size={24} />
              </div>
              <div style={{ minWidth: 0 }}>
                <strong>{a.title}</strong>
                <p className="xs muted" style={{ margin: '2px 0 6px' }}>
                  {a.description}
                </p>
                {a.earned ? (
                  <span className="badge good">
                    <Icon name="check" size={12} /> Earned{unlockedAt.get(a.key) ? ` ${unlockedAt.get(a.key)!.slice(0, 10)}` : ''}
                  </span>
                ) : (
                  <>
                    <Progress value={a.progress} max={1} thin label={`${a.title} progress`} />
                    <span className="xs muted">{a.progressLabel}</span>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function StreakCard({ title, icon, streak, hint }: { title: string; icon: string; streak: Streak; hint: string }) {
  const unit = (n: number) => `${n} ${streak.unit}${n === 1 ? '' : 's'}`;
  return (
    <div className="card stack-sm" title={hint}>
      <div className="row nowrap" style={{ gap: 8 }}>
        <Icon name={streak.current > 0 ? 'flame' : icon} size={18} />
        <span className="small muted">{title}</span>
      </div>
      <strong style={{ fontSize: '1.4rem' }}>{unit(streak.current)}</strong>
      <span className="xs muted">Best: {unit(streak.best)}</span>
      <span className="sr-only">{hint}</span>
    </div>
  );
}

function WeeklyReviewCard() {
  const f = useFinance();
  const { data, today, fmt, ledger } = f;
  const toast = useToast();
  const bills = useUpcomingBills(addDays(today, 8));
  const week = weekStart(today);
  const done: WeeklyReview | undefined = data.reviews.find((r) => r.week_start === week);
  const [mood, setMood] = useState<'great' | 'okay' | 'tough'>(done?.mood ?? 'okay');
  const [note, setNote] = useState(done?.note ?? '');
  const [saving, setSaving] = useState(false);
  const own = useMemo(() => ledger.filter((r) => r.ownerId === data.userId), [ledger, data.userId]);
  const cats = f.finance.categories;
  const thisWeek = periodStats(own, { start: week, end: addDays(week, 6) }, today, cats);
  const lastWeek = periodStats(own, { start: addDays(week, -7), end: addDays(today, -7) }, today, cats);
  const deposits = data.contributions.filter((c) => c.user_id === data.userId && c.amount > 0 && c.contributed_on >= week && c.contributed_on <= today).reduce((n, c) => n + (f.toDisplay(c.amount, data.goals.find((g) => g.id === c.goal_id)?.currency ?? f.currency, c.contributed_on) ?? 0), 0);
  const nextWeekBills = bills.lines.filter((b) => b.date > today && b.date <= addDays(today, 7));
  const diff = thisWeek.spend - lastWeek.spend;

  async function save() {
    setSaving(true);
    try {
      await upsertRow('weekly_reviews', { week_start: week, mood, note: note.trim() || null, completed_at: new Date().toISOString() }, 'user_id,week_start');
      await f.reload();
      toast(done ? 'Review updated.' : 'Weekly review done. +50 XP', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The review could not be saved.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card stack" aria-labelledby="wr">
      <div className="row between">
        <h2 id="wr" className="card-title">
          Weekly review
        </h2>
        {done && <span className="badge good">Done this week</span>}
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Two minutes to look back at the week (Monday {week} to today).
      </p>
      <div className="grid grid-2">
        <StatCard label="Spent this week" value={fmt(thisWeek.spend)} sub={lastWeek.spend > 0 ? `${diff > 0 ? '+' : ''}${fmt(diff)} vs the same days last week` : `${thisWeek.txnCount} transactions`} />
        <StatCard label="Saved into goals" value={fmt(deposits)} sub={`${thisWeek.noSpendDays} no-spend day${thisWeek.noSpendDays === 1 ? '' : 's'}`} />
      </div>
      {thisWeek.byCategory.length > 0 && (
        <p className="small" style={{ margin: 0 }}>
          Biggest category: <strong>{thisWeek.byCategory[0].label}</strong> ({fmt(thisWeek.byCategory[0].amount)}).
        </p>
      )}
      {nextWeekBills.length > 0 && (
        <p className="small" style={{ margin: 0 }}>
          Coming up in the next 7 days: {nextWeekBills.map((b) => `${b.item.name} (${fmt(b.amount)}, ${b.date.slice(5)})`).join(', ')}.
        </p>
      )}
      <div className="field">
        <span className="small" style={{ fontWeight: 600 }} aria-hidden="true">
          How did the week feel?
        </span>
        <Segmented
          label="How did the week feel?"
          value={mood}
          onChange={setMood}
          options={[
            { value: 'great', label: 'Great' },
            { value: 'okay', label: 'Okay' },
            { value: 'tough', label: 'Tough' },
          ]}
        />
      </div>
      <Field label="One thing to do differently next week (optional)" htmlFor="wr-note">
        <input id="wr-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="btn-row">
        <button type="button" onClick={() => void save()} disabled={saving}>
          {saving ? 'Saving…' : done ? 'Update review' : 'Complete review'}
        </button>
      </div>
    </section>
  );
}

function Challenges({ onComplete }: { onComplete: () => void }) {
  const f = useFinance();
  const { data, today, ledger } = f;
  const toast = useToast();
  const [starting, setStarting] = useState<(typeof CHALLENGE_TEMPLATES)[number] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const inHousehold = data.households.length > 0;
  const own = useMemo(() => ledger.filter((r) => r.ownerId === data.userId), [ledger, data.userId]);
  const mine = data.challenges.filter((c) => c.user_id === data.userId);
  const active = mine.filter((c) => c.status === 'active');
  const past = mine.filter((c) => c.status !== 'active').slice(0, 6);

  const progressOf = (c: Challenge) => {
    const contribs = c.template === 'couples_save' && c.goal_id ? data.contributions.filter((x) => x.goal_id === c.goal_id) : data.contributions.filter((x) => x.user_id === data.userId);
    return challengeProgress(c, own, contribs, today);
  };

  async function setStatus(c: Challenge, status: 'completed' | 'abandoned') {
    setBusy(c.id);
    try {
      await updateRow('challenges', { id: c.id }, { status, completed_at: status === 'completed' ? new Date().toISOString() : null });
      await f.reload();
      if (status === 'completed') {
        toast(`Challenge complete: ${c.title}. +150 XP`, 'ok');
        onComplete();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update the challenge.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function remove(c: Challenge) {
    setBusy(c.id);
    try {
      await deleteRow('challenges', { id: c.id });
      await f.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the challenge.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card stack" aria-labelledby="ch">
      <h2 id="ch" className="card-title">
        Challenges
      </h2>
      {active.length === 0 && <p className="small muted">No active challenges. Pick one below — they track themselves from your records.</p>}
      {active.map((c) => {
        const p = progressOf(c);
        const isCustom = c.template === 'custom';
        return (
          <div key={c.id} className="challenge stack-sm">
            <div className="row between">
              <strong>{c.title}</strong>
              <span className="xs muted">
                {c.start_date} → {c.end_date}
              </span>
            </div>
            <Progress value={p.pct} max={1} tone={p.failed ? 'bad' : undefined} label={`${c.title} progress`} />
            <span className="small muted">{p.label}</span>
            <div className="btn-row">
              {(p.done || isCustom) && !p.failed && (
                <button type="button" className="small" disabled={busy === c.id} onClick={() => void setStatus(c, 'completed')}>
                  <Icon name="trophy" size={16} /> {isCustom ? 'Mark complete' : 'Claim reward'}
                </button>
              )}
              {p.failed && <span className="badge warn">Not this time — that&apos;s okay</span>}
              <button type="button" className="ghost small" disabled={busy === c.id} onClick={() => void setStatus(c, 'abandoned')}>
                {p.failed ? 'Close' : 'Give up'}
              </button>
            </div>
          </div>
        );
      })}

      <h3 className="small muted" style={{ margin: '8px 0 0' }}>
        Start a challenge
      </h3>
      <div className="template-grid">
        {CHALLENGE_TEMPLATES.filter((t) => !t.couples || inHousehold).map((t) => (
          <button key={t.template} type="button" className="secondary template" onClick={() => setStarting(t)}>
            <strong>{t.template === 'reduce_category' ? 'Spend less on a category' : t.template === 'save_amount' ? 'Save a set amount' : t.title}</strong>
            <span className="xs muted">{t.description}</span>
          </button>
        ))}
      </div>

      {past.length > 0 && (
        <details>
          <summary className="small">Past challenges</summary>
          <ul className="plain-list small">
            {past.map((c) => (
              <li key={c.id} className="row between">
                <span>
                  {c.title} <span className={`badge ${c.status === 'completed' ? 'good' : ''}`}>{c.status === 'completed' ? 'Completed' : 'Closed'}</span>
                </span>
                <button type="button" className="ghost danger small" disabled={busy === c.id} onClick={() => void remove(c)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {starting && <StartChallenge template={starting} onClose={() => setStarting(null)} />}
    </section>
  );
}

function StartChallenge({ template, onClose }: { template: (typeof CHALLENGE_TEMPLATES)[number]; onClose: () => void }) {
  const f = useFinance();
  const { data, today } = f;
  const toast = useToast();
  const weekendStart = (() => {
    const w = weekday(today);
    return w === 6 || w === 0 ? (w === 6 ? today : addDays(today, -1)) : addDays(today, 6 - w);
  })();
  const isWeekend = template.template === 'no_spend_weekend';
  const [start, setStart] = useState(isWeekend ? weekendStart : today);
  const [days, setDays] = useState(template.days);
  const [amount, setAmount] = useState<Cents | null>(template.template === 'save_amount' ? 50000 : null);
  const [categoryId, setCategoryId] = useState<string | null>(data.categories.find((c) => c.system_key === 'food' && !c.parent_id)?.id ?? null);
  const [goalId, setGoalId] = useState('');
  const [householdId, setHouseholdId] = useState(data.households[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const goals = data.goals.filter((g) => g.status === 'active' && (template.couples ? g.household_id === householdId : true));
  const catName = data.categories.find((c) => c.id === categoryId)?.name ?? 'a category';
  const end = isWeekend ? addDays(start, 1) : addDays(start, Math.max(1, days) - 1);
  const title =
    template.template === 'reduce_category' ? `Keep ${catName} under ${amount ? f.fmt(amount) : '…'}`.slice(0, 80) : template.template === 'save_amount' ? `Save ${amount ? f.fmt(amount) : '…'}`.slice(0, 80) : template.title;

  async function create() {
    setError(null);
    if (template.needsAmount && (!amount || amount <= 0)) return setError('Enter an amount.');
    if (template.needsCategory && !categoryId) return setError('Choose a category.');
    if (template.couples && !householdId) return setError('Choose a shared space.');
    if (isWeekend && weekday(start) !== 6) return setError('Start on a Saturday.');
    setSaving(true);
    try {
      await insertRow('challenges', {
        template: template.template,
        title,
        start_date: start,
        end_date: end,
        target_amount: template.needsAmount ? amount : null,
        category_id: template.needsCategory ? categoryId : null,
        goal_id: goalId || null,
        household_id: template.couples ? householdId : null,
      });
      await f.reload();
      toast('Challenge started. Good luck!', 'ok');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The challenge could not be started.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={template.title}
      footer={
        <>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" onClick={() => void create()} disabled={saving}>
            {saving ? 'Starting…' : 'Start challenge'}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          {template.description}
        </p>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="grid grid-2">
          <Field label={isWeekend ? 'Saturday' : 'Start'} htmlFor="chs">
            <input id="chs" type="date" value={start} min={addDays(today, -7)} onChange={(e) => setStart(e.target.value)} />
          </Field>
          {!isWeekend && (
            <Field label="Days" htmlFor="chd">
              <input id="chd" type="number" min={1} max={366} value={days} onChange={(e) => setDays(Math.min(366, Math.max(1, Number(e.target.value) || 1)))} />
            </Field>
          )}
        </div>
        {template.couples && data.households.length > 1 && (
          <Field label="Shared space" htmlFor="chh">
            <select id="chh" value={householdId} onChange={(e) => setHouseholdId(e.target.value)}>
              {data.households.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {template.needsCategory && (
          <Field label="Category" htmlFor="chc">
            <CategoryPicker id="chc" categories={data.categories} kind="expense" value={categoryId} onChange={setCategoryId} />
          </Field>
        )}
        {template.needsAmount && (
          <Field label={template.needsCategory ? 'Spending limit' : 'Amount to save'} htmlFor="cha">
            <MoneyInput id="cha" value={amount} onChange={setAmount} />
          </Field>
        )}
        {!isWeekend && template.template !== 'reduce_category' && (
          <Field label="Count deposits to" htmlFor="chg" hint={template.couples ? 'Deposits by both of you count.' : undefined}>
            <select id="chg" value={goalId} onChange={(e) => setGoalId(e.target.value)}>
              {!template.couples && <option value="">Any of my goals</option>}
              {template.couples && <option value="">Choose a joint goal</option>}
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {template.couples && goals.length === 0 && (
          <Alert kind="info">
            Create a joint goal first on the <Link href="/goals?new=1">Goals page</Link>.
          </Alert>
        )}
        <p className="xs muted" style={{ margin: 0 }}>
          Runs {start} to {end}. Progress is worked out from your records — nothing to log separately.
        </p>
      </div>
    </Modal>
  );
}
