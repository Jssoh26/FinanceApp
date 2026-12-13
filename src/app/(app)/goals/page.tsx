'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, Confetti, Drawer, EmptyState, Modal, PageHead, Ring, Segmented, StatCard, useToast } from '@/components/ui';
import { CurrencySelect, MoneyInput } from '@/components/inputs';
import { Icon } from '@/components/Icon';
import { MascotTip } from '@/components/brand';
import { useQueryFlag } from '@/components/useQueryFlag';
import { deleteRow, insertRow, updateRow } from '@/lib/data';
import { goalProgress, type GoalProgress } from '@/lib/planning';
import type { Cents } from '@/lib/money';
import type { Frequency, Goal, GoalKind } from '@/lib/types';
import { GOAL_KINDS, goalKindInfo as kindInfo } from '@/lib/labels';


const FREQ: { value: Frequency; label: string }[] = [
  { value: 'none', label: 'No plan' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

type View = 'active' | 'done' | 'all';

export default function GoalsPage() {
  const { data, today, fmt, toDisplay, reload, memberName } = useFinance();
  const toast = useToast();
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);
  const [contributeTo, setContributeTo] = useState<Goal | null>(null);
  const [picking, setPicking] = useState(false);
  const [view, setView] = useState<View>('active');
  const [party, setParty] = useState(0);
  const [cheer, setCheer] = useState('');
  const [newFlag, clearNew] = useQueryFlag('new');
  const [contribFlag, clearContrib] = useQueryFlag('contribute');

  const goals = useMemo(
    () =>
      data.goals
        .map((g) => ({ goal: g, p: goalProgress(g, data.contributions, today) }))
        .sort((a, b) => Number(a.goal.status !== 'active') - Number(b.goal.status !== 'active') || (a.goal.target_date ?? '9999').localeCompare(b.goal.target_date ?? '9999')),
    [data.goals, data.contributions, today],
  );
  const active = goals.filter((x) => x.goal.status === 'active' || x.goal.status === 'paused');
  const done = goals.filter((x) => x.goal.status === 'completed');
  const behind = active.filter((x) => x.goal.status === 'active' && x.p.onTrack === false && x.p.remaining > 0);
  const shown = view === 'active' ? active : view === 'done' ? done : goals;

  useEffect(() => {
    if (newFlag) {
      setEditing('new');
      clearNew();
    }
  }, [newFlag, clearNew]);
  useEffect(() => {
    if (!contribFlag) return;
    clearContrib();
    const open = data.goals.filter((g) => g.status === 'active');
    if (open.length === 1) setContributeTo(open[0]);
    else if (open.length > 1) setPicking(true);
    else setEditing('new');
  }, [contribFlag, clearContrib, data.goals]);

  const savedTotal = active.reduce((n, x) => n + (toDisplay(x.p.saved, x.goal.currency) ?? 0), 0);
  const targetTotal = active.reduce((n, x) => n + (toDisplay(x.goal.target_amount, x.goal.currency) ?? 0), 0);
  const unconverted = active.filter((x) => toDisplay(1, x.goal.currency) == null).length;

  return (
    <>
      <Confetti fire={party} cheer={cheer} />
      <PageHead
        title="Goals"
        subtitle="Save towards what matters, one deposit at a time."
        actions={
          <>
            {active.length > 0 && (
              <button className="secondary" onClick={() => setPicking(true)}>
                <Icon name="piggy-bank" size={18} /> Add money
              </button>
            )}
            <button onClick={() => setEditing('new')}>
              <Icon name="plus" size={18} /> New goal
            </button>
          </>
        }
      />

      {goals.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No goals yet"
            body="Pick something you're saving for — a trip, an emergency fund, a new laptop. StashIt shows how much to set aside each day, week or month."
            action={
              <button onClick={() => setEditing('new')}>
                <Icon name="plus" size={18} /> Create your first goal
              </button>
            }
          />
        </div>
      ) : (
        <>
          <div className="grid grid-3" style={{ marginBottom: 16 }}>
            <StatCard label="Saved towards active goals" icon="piggy-bank" value={fmt(savedTotal)} sub={targetTotal ? `of ${fmt(targetTotal)} (${Math.round((savedTotal / targetTotal) * 100)}%)` : undefined} estimate={unconverted > 0} />
            <StatCard label="Active goals" icon="target" value={active.length} sub={`${active.filter((x) => x.p.onTrack === true).length} on track`} />
            <StatCard label="Goals reached" icon="trophy" value={done.length} sub={done.length ? `Latest: ${done[done.length - 1].goal.name}` : 'Your first one is coming'} />
          </div>
          {unconverted > 0 && (
            <div style={{ marginBottom: 12 }}>
              <Alert kind="warn">Some goals are in a currency without a stored exchange rate, so they&apos;re left out of the totals above. Add a rate in Settings → Currency.</Alert>
            </div>
          )}
          <div className="row between" style={{ marginBottom: 12 }}>
            <Segmented<View>
              label="Show goals"
              value={view}
              onChange={setView}
              options={[
                { value: 'active', label: `In progress (${active.length})` },
                { value: 'done', label: `Reached (${done.length})` },
                { value: 'all', label: 'All' },
              ]}
            />
          </div>
          {shown.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                Nothing here yet.
              </p>
            </div>
          ) : (
            <div className="grid grid-auto">
              {shown.map(({ goal, p }) => (
                <GoalCard
                  key={goal.id}
                  goal={goal}
                  p={p}
                  mine={goal.user_id === data.userId}
                  owner={goal.user_id === data.userId ? null : memberName(goal.user_id)}
                  onContribute={() => setContributeTo(goal)}
                  onEdit={() => setEditing(goal)}
                  onClaim={async () => {
                    try {
                      await updateRow('goals', { id: goal.id }, { reward_claimed_at: new Date().toISOString() });
                      setCheer('Enjoy your reward!');
                      setParty((n) => n + 1);
                      toast(`Enjoy it: ${goal.reward_title}`, 'ok');
                      await reload();
                    } catch (e) {
                      toast(e instanceof Error ? e.message : 'Could not update the goal.', 'error');
                    }
                  }}
                />
              ))}
            </div>
          )}
          <div style={{ marginTop: 16 }}>
            {behind.length > 0 ? (
              <MascotTip mood="encourage">
                <strong>{behind.length === 1 ? `${behind[0].goal.name} is` : `${behind.length} goals are`} a little behind the target date.</strong> Small, regular top-ups add up — and moving a date when life changes is planning, not failing. Projected dates use your planned contributions, or your last 90 days of deposits.
              </MascotTip>
            ) : (
              <MascotTip mood="thinking">Projected dates are estimates from your planned contributions, or your last 90 days of deposits when there&apos;s no plan. Goal deposits don&apos;t count as spending.</MascotTip>
            )}
          </div>
        </>
      )}

      <GoalDrawer open={editing !== null} goal={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      <ContributionModal
        goal={contributeTo}
        onClose={() => setContributeTo(null)}
        onReached={() => {
          setCheer('Goal reached!');
          setParty((n) => n + 1);
        }}
      />
      <Modal open={picking} onClose={() => setPicking(false)} title="Add money to which goal?">
        <div className="list">
          {active
            .filter((x) => x.goal.status === 'active')
            .map(({ goal, p }) => (
              <button
                key={goal.id}
                className="list-button"
                onClick={() => {
                  setPicking(false);
                  setContributeTo(goal);
                }}
              >
                <span className="cat-icon" style={{ background: goal.color ?? 'var(--primary-soft)' }}>
                  <Icon name={goal.icon ?? kindInfo(goal.kind).icon} size={18} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>
                    {goal.name}
                  </span>
                  <span className="xs muted">
                    {fmt(p.saved, goal.currency)} of {fmt(goal.target_amount, goal.currency)}
                  </span>
                </span>
                <Icon name="chevron-right" size={18} />
              </button>
            ))}
        </div>
        {active.every((x) => x.goal.status !== 'active') && <p className="muted">No active goals. Resume a paused goal or create a new one.</p>}
      </Modal>
    </>
  );
}

function GoalCard({ goal, p, mine, owner, onContribute, onEdit, onClaim }: { goal: Goal; p: GoalProgress; mine: boolean; owner: string | null; onContribute: () => void; onEdit: () => void; onClaim: () => void }) {
  const { fmt, fmtDate, data } = useFinance();
  const [showHistory, setShowHistory] = useState(false);
  const k = kindInfo(goal.kind);
  const cur = goal.currency;
  const history = data.contributions.filter((c) => c.goal_id === goal.id).slice(-8).reverse();
  const household = goal.household_id ? data.households.find((h) => h.id === goal.household_id) : null;
  const tone = goal.status === 'completed' ? 'var(--good)' : p.onTrack === false ? 'var(--warn)' : goal.color ?? 'var(--primary-2)';
  return (
    <article className="card" aria-label={goal.name}>
      <div className="row nowrap" style={{ alignItems: 'flex-start', gap: 14 }}>
        <Ring pct={p.pct} size={76} color={tone} label={`${Math.round(p.pct * 100)}% of ${goal.name} saved`}>
          <Icon name={goal.icon ?? k.icon} size={22} />
        </Ring>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row" style={{ gap: 6 }}>
            <h3 className="truncate" style={{ margin: 0 }}>
              {goal.name}
            </h3>
            {goal.status === 'paused' && <span className="badge">Paused</span>}
            {goal.status === 'completed' && <span className="badge good">Reached</span>}
            {household && <span className="badge info">{household.name}</span>}
          </div>
          <div className="xs muted">{owner ? `Created by ${owner}` : k.label}</div>
          <div className="hero-figure tabular" style={{ fontSize: '1.35rem', marginTop: 4 }}>
            {fmt(p.saved, cur)} <span className="small muted">of {fmt(goal.target_amount, cur)}</span>
          </div>
        </div>
      </div>

      <div className="row" style={{ gap: 6, margin: '10px 0' }} aria-label="Milestones">
        {p.milestones.map((m) => (
          <span key={m.pct} className={`badge${m.reached ? ' primary' : ''}`}>
            {m.reached && <Icon name="check" size={12} />} {m.pct * 100}%
          </span>
        ))}
      </div>

      {goal.status !== 'completed' && (
        <div className="small stack-sm">
          {p.remaining > 0 && (
            <div>
              <strong>{fmt(p.remaining, cur)}</strong> to go
              {goal.target_date && (
                <>
                  {' '}
                  by {fmtDate(goal.target_date)} {p.daysLeft != null && p.daysLeft >= 0 && <span className="muted">({p.daysLeft} days)</span>}
                </>
              )}
            </div>
          )}
          {p.perDay != null && p.daysLeft != null && p.daysLeft > 0 && (
            <div className="muted">
              That&apos;s about {fmt(p.perDay, cur)}/day · {fmt(p.perWeek ?? 0, cur)}/week · {fmt(p.perMonth ?? 0, cur)}/month
            </div>
          )}
          {goal.target_date && p.daysLeft != null && p.daysLeft < 0 && p.remaining > 0 && <div style={{ color: 'var(--warn)' }}>The target date has passed — adjust it or keep going.</div>}
          {p.projectedDate && p.remaining > 0 && (
            <div>
              At your {goal.planned_contribution ? 'planned' : 'recent'} pace: {fmtDate(p.projectedDate)} <span className="badge estimate">estimate</span>
              {p.onTrack === true && <span className="badge good" style={{ marginLeft: 4 }}>On track</span>}
              {p.onTrack === false && <span className="badge warn" style={{ marginLeft: 4 }}>Behind</span>}
            </div>
          )}
          {!p.projectedDate && p.remaining > 0 && <div className="muted">Add a deposit or a planned contribution to see a projected date.</div>}
          {goal.planned_contribution != null && goal.frequency !== 'none' && (
            <div className="muted">
              Plan: {fmt(goal.planned_contribution, cur)} {goal.frequency}
            </div>
          )}
        </div>
      )}

      {goal.reward_title && (
        <div className="achievement" style={{ marginTop: 10 }}>
          <span className="stat-icon">
            <Icon name="gift" size={16} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>Reward: {goal.reward_title}</div>
            {goal.reward_note && <div className="xs muted">{goal.reward_note}</div>}
            {goal.reward_claimed_at && <div className="xs muted">Claimed {fmtDate(goal.reward_claimed_at.slice(0, 10))}</div>}
          </div>
          {p.complete && !goal.reward_claimed_at && mine && (
            <button className="small" onClick={onClaim}>
              Claim
            </button>
          )}
        </div>
      )}

      <div className="btn-row" style={{ marginTop: 12 }}>
        {goal.status === 'active' && (
          <button className="small" onClick={onContribute}>
            <Icon name="plus" size={16} /> Add money
          </button>
        )}
        {(mine || goal.household_id) && (
          <button className="small secondary" onClick={onEdit}>
            <Icon name="pencil" size={16} /> Edit
          </button>
        )}
        {history.length > 0 && (
          <button className="small ghost" aria-expanded={showHistory} onClick={() => setShowHistory((s) => !s)}>
            History
          </button>
        )}
      </div>
      {showHistory && (
        <ul className="list" style={{ marginTop: 8 }}>
          {history.map((c) => (
            <li key={c.id} className="row between small" style={{ padding: '6px 0' }}>
              <span>
                {fmtDate(c.contributed_on)}
                {c.note && <span className="muted"> · {c.note}</span>}
              </span>
              <span className="tabular" style={{ color: c.amount < 0 ? 'var(--bad)' : undefined }}>
                {fmt(c.amount, cur, { sign: true })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function ContributionModal({ goal, onClose, onReached }: { goal: Goal | null; onClose: () => void; onReached: () => void }) {
  const { data, today, fmt, reload } = useFinance();
  const toast = useToast();
  const [mode, setMode] = useState<'add' | 'withdraw'>('add');
  const [amount, setAmount] = useState<Cents | null>(null);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!goal) return;
    setMode('add');
    setAmount(null);
    setDate(today);
    setNote('');
    setError(null);
  }, [goal, today]);
  if (!goal) return null;
  const p = goalProgress(goal, data.contributions, today);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!goal) return;
    if (!amount || amount <= 0) return setError('Enter an amount above zero.');
    if (mode === 'withdraw' && amount > p.saved) return setError(`You can withdraw at most ${fmt(p.saved, goal.currency)}.`);
    if (date > today) return setError("The date can't be in the future.");
    setBusy(true);
    setError(null);
    try {
      const signed = mode === 'add' ? amount : -amount;
      await insertRow('goal_contributions', { goal_id: goal.id, amount: signed, contributed_on: date, note: note.trim() || null });
      const reached = mode === 'add' && p.saved + signed >= goal.target_amount && goal.status === 'active';
      if (reached) {
        try {
          await updateRow('goals', { id: goal.id }, { status: 'completed', completed_at: new Date().toISOString() });
        } catch {
          // A member without edit rights can still contribute; the owner sees it as reached on their side.
        }
        onReached();
        toast(`Goal reached: ${goal.name}!${goal.reward_title ? ' Time to claim your reward.' : ''}`, 'ok');
      } else toast(mode === 'add' ? `Added ${fmt(amount, goal.currency)} to ${goal.name}` : `Withdrew ${fmt(amount, goal.currency)}`, 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={!!goal} onClose={onClose} title={goal.name}>
      <form onSubmit={save} className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          {fmt(p.saved, goal.currency)} saved of {fmt(goal.target_amount, goal.currency)}. Record money you&apos;ve actually moved to savings — StashIt doesn&apos;t move money for you.
        </p>
        <Segmented
          label="Deposit or withdrawal"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'add', label: 'Add money' },
            { value: 'withdraw', label: 'Withdraw' },
          ]}
        />
        <div className="field-row">
          <div className="field">
            <label htmlFor="c-amt">Amount ({goal.currency})</label>
            <MoneyInput id="c-amt" value={amount} onChange={setAmount} />
          </div>
          <div className="field">
            <label htmlFor="c-date">Date</label>
            <input id="c-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        {goal.planned_contribution != null && mode === 'add' && (
          <div className="btn-row">
            <button type="button" className="small secondary" onClick={() => setAmount(goal.planned_contribution)}>
              Use plan: {fmt(goal.planned_contribution, goal.currency)}
            </button>
            {p.remaining > 0 && (
              <button type="button" className="small ghost" onClick={() => setAmount(p.remaining)}>
                Finish it: {fmt(p.remaining, goal.currency)}
              </button>
            )}
          </div>
        )}
        <div className="field">
          <label htmlFor="c-note">
            Note <span className="hint">optional</span>
          </label>
          <input id="c-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="btn-row">
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : mode === 'add' ? 'Add to goal' : 'Withdraw'}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

function GoalDrawer({ open, goal, onClose }: { open: boolean; goal: Goal | null; onClose: () => void }) {
  const { data, today, currency: mainCurrency, reload } = useFinance();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<GoalKind>('custom');
  const [target, setTarget] = useState<Cents | null>(null);
  const [cur, setCur] = useState(mainCurrency);
  const [startDate, setStartDate] = useState(today);
  const [targetDate, setTargetDate] = useState('');
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [planned, setPlanned] = useState<Cents | null>(null);
  const [rewardTitle, setRewardTitle] = useState('');
  const [rewardNote, setRewardNote] = useState('');
  const [householdId, setHouseholdId] = useState('');
  const [startAmount, setStartAmount] = useState<Cents | null>(null);
  const [status, setStatus] = useState<Goal['status']>('active');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mine = !goal || goal.user_id === data.userId;
  const hasContributions = !!goal && data.contributions.some((c) => c.goal_id === goal.id);

  useEffect(() => {
    if (!open) return;
    setName(goal?.name ?? '');
    setKind(goal?.kind ?? 'custom');
    setTarget(goal?.target_amount ?? null);
    setCur(goal?.currency ?? mainCurrency);
    setStartDate(goal?.start_date ?? today);
    setTargetDate(goal?.target_date ?? '');
    setFrequency(goal?.frequency ?? 'monthly');
    setPlanned(goal?.planned_contribution ?? null);
    setRewardTitle(goal?.reward_title ?? '');
    setRewardNote(goal?.reward_note ?? '');
    setHouseholdId(goal?.household_id ?? '');
    setStartAmount(null);
    setStatus(goal?.status ?? 'active');
    setError(null);
    setConfirmDelete(false);
  }, [open, goal, mainCurrency, today]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setError('Give the goal a name.');
    if (!target || target <= 0) return setError('Enter a target amount above zero.');
    if (targetDate && targetDate < startDate) return setError('The target date must be after the start date.');
    if (frequency !== 'none' && planned != null && planned < 0) return setError('The planned amount must be positive.');
    setBusy(true);
    setError(null);
    const row = {
      name: n.slice(0, 60),
      kind,
      icon: kindInfo(kind).icon,
      target_amount: target,
      currency: cur,
      start_date: startDate,
      target_date: targetDate || null,
      frequency,
      planned_contribution: frequency === 'none' ? null : planned,
      reward_title: rewardTitle.trim() || null,
      reward_note: rewardNote.trim() || null,
      household_id: householdId || null,
    };
    try {
      if (goal) {
        const reopened = status === 'active' && goal.status === 'completed';
        await updateRow('goals', { id: goal.id }, { ...row, status, completed_at: reopened ? null : status === 'completed' ? (goal.completed_at ?? new Date().toISOString()) : goal.completed_at });
        toast('Goal updated', 'ok');
      } else {
        const created = await insertRow<Goal>('goals', row);
        if (startAmount && startAmount > 0) await insertRow('goal_contributions', { goal_id: created.id, amount: startAmount, contributed_on: today, note: 'Starting balance' });
        toast(`Goal created: ${n}`, 'ok');
      }
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the goal.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!goal) return;
    setBusy(true);
    try {
      await deleteRow('goals', { id: goal.id });
      toast('Goal deleted', 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  }

  const writableHouseholds = data.households.filter((h) => data.members.some((m) => m.household_id === h.id && m.user_id === data.userId && (m.role === 'admin' || m.role === 'adult')));

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={goal ? 'Edit goal' : 'New goal'}
      footer={
        <div className="btn-row" style={{ width: '100%' }}>
          <button type="submit" form="goal-form" disabled={busy}>
            {busy ? 'Saving…' : goal ? 'Save changes' : 'Create goal'}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          {goal && mine && (
            <button type="button" className="ghost danger" style={{ marginLeft: 'auto' }} onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={16} /> Delete
            </button>
          )}
        </div>
      }
    >
      <form id="goal-form" onSubmit={save} className="stack">
        <fieldset className="choices" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 6 }}>Type</legend>
          {GOAL_KINDS.map((g) => (
            <button key={g.value} type="button" className="choice" aria-pressed={kind === g.value} onClick={() => setKind(g.value)}>
              <Icon name={g.icon} size={16} /> {g.label}
            </button>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="g-name">Name</label>
          <input id="g-name" required maxLength={60} value={name} placeholder={kindInfo(kind).label} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="g-target">Target amount</label>
            <MoneyInput id="g-target" value={target} onChange={setTarget} />
          </div>
          <div className="field">
            <label htmlFor="g-cur">Currency</label>
            <CurrencySelect id="g-cur" value={cur} onChange={setCur} disabled={hasContributions} />
            {hasContributions && <span className="hint">Locked because deposits are recorded in {cur}.</span>}
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="g-start">Start date</label>
            <input id="g-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="g-date">
              Target date <span className="hint">optional</span>
            </label>
            <input id="g-date" type="date" value={targetDate} min={startDate} onChange={(e) => setTargetDate(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <span style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 6 }}>Saving plan</span>
          <Segmented label="Saving plan frequency" value={frequency} onChange={setFrequency} options={FREQ} />
        </div>
        {frequency !== 'none' && (
          <div className="field">
            <label htmlFor="g-plan">
              Planned {frequency} amount <span className="hint">optional — used for the projected date</span>
            </label>
            <MoneyInput id="g-plan" value={planned} onChange={setPlanned} />
          </div>
        )}
        {!goal && (
          <div className="field">
            <label htmlFor="g-startamt">
              Already saved <span className="hint">optional</span>
            </label>
            <MoneyInput id="g-startamt" value={startAmount} onChange={setStartAmount} />
          </div>
        )}
        <div className="card flat tint">
          <div className="row nowrap" style={{ gap: 8, marginBottom: 6 }}>
            <Icon name="gift" size={18} />
            <strong>Reward yourself</strong>
          </div>
          <div className="field">
            <label htmlFor="g-reward">
              Reward when you reach it <span className="hint">optional</span>
            </label>
            <input id="g-reward" maxLength={80} value={rewardTitle} placeholder="e.g. A nice dinner out" onChange={(e) => setRewardTitle(e.target.value)} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="g-rnote">
              Note <span className="hint">optional</span>
            </label>
            <input id="g-rnote" maxLength={300} value={rewardNote} onChange={(e) => setRewardNote(e.target.value)} />
          </div>
        </div>
        {writableHouseholds.length > 0 && mine && (
          <div className="field">
            <label htmlFor="g-hh">Who is this goal for?</label>
            <select id="g-hh" value={householdId} onChange={(e) => setHouseholdId(e.target.value)}>
              <option value="">Just me (private)</option>
              {writableHouseholds.map((h) => (
                <option key={h.id} value={h.id}>
                  Shared with {h.name}
                </option>
              ))}
            </select>
            <span className="hint">Shared goals are visible to members of that household, who can add deposits.</span>
          </div>
        )}
        {goal && (
          <div className="field">
            <label htmlFor="g-status">Status</label>
            <select id="g-status" value={status} onChange={(e) => setStatus(e.target.value as Goal['status'])}>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="completed">Reached</option>
              <option value="archived">Archived</option>
            </select>
          </div>
        )}
        {error && <Alert kind="error">{error}</Alert>}
      </form>
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this goal?"
        footer={
          <div className="btn-row">
            <button className="danger" onClick={remove} disabled={busy}>
              Delete goal and its history
            </button>
            <button className="secondary" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
          </div>
        }
      >
        <p>This removes the goal and every deposit recorded for it. Your transactions aren&apos;t affected. If you only want to stop working on it, set the status to Archived instead.</p>
      </Modal>
    </Drawer>
  );
}
