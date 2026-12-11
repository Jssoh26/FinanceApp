'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, Drawer, EmptyState, Modal, PageHead, Progress, Segmented, StatCard, useToast } from '@/components/ui';
import { CurrencySelect, MoneyInput } from '@/components/inputs';
import { Icon } from '@/components/Icon';
import { TransactionDrawer } from '@/components/TransactionForm';
import { useQueryFlag } from '@/components/useQueryFlag';
import { deleteRow, insertRow, updateRow, updateTransaction } from '@/lib/data';
import { daysBetween, inRange } from '@/lib/dates';
import { makeConverter } from '@/lib/fx';
import { merchantLabel } from '@/lib/analytics';
import { TRIP_KINDS, tripKindInfo } from '@/lib/labels';
import type { Cents } from '@/lib/money';
import type { Transaction, Trip, TripBudgetLine, TripKind } from '@/lib/types';

type View = 'upcoming' | 'past' | 'all';

interface TripStats {
  spent: Cents;
  sharedSpent: Cents;
  unconverted: number;
  remaining: Cents;
  pct: number;
  days: number;
  daysLeft: number | null;
  perDayLeft: Cents | null;
  rows: Transaction[];
  byCategory: { id: string | null; name: string; amount: Cents }[];
}

function useTripStats(trip: Trip | null): TripStats | null {
  const { data, today, catById, topOf } = useFinance();
  return useMemo(() => {
    if (!trip) return null;
    const conv = makeConverter(data.fxRates, trip.currency);
    const rows = [...data.transactions, ...data.sharedTransactions].filter((t) => t.trip_id === trip.id);
    let spent = 0;
    let unconverted = 0;
    const byCat = new Map<string | null, Cents>();
    for (const t of rows) {
      const sign = t.kind === 'expense' ? 1 : t.kind === 'refund' ? -1 : 0;
      if (!sign) continue;
      const c = conv(t.amount, t.currency, t.txn_date);
      if (!c) {
        unconverted++;
        continue;
      }
      spent += sign * c.cents;
      const top = topOf(t.category_id);
      byCat.set(top, (byCat.get(top) ?? 0) + sign * c.cents);
    }
    const linkedTxnIds = new Set(rows.map((r) => r.id));
    let sharedSpent = 0;
    for (const e of data.sharedExpenses.filter((x) => x.trip_id === trip.id && !(x.transaction_id && linkedTxnIds.has(x.transaction_id)))) {
      const c = conv(e.amount, e.currency, e.expense_date);
      if (c) sharedSpent += c.cents;
      else unconverted++;
    }
    const total = spent + sharedSpent;
    const days = daysBetween(trip.start_date, trip.end_date) + 1;
    const started = today >= trip.start_date;
    const ended = today > trip.end_date;
    const daysLeft = ended ? 0 : started ? daysBetween(today, trip.end_date) + 1 : days;
    const remaining = trip.budget - total;
    return {
      spent,
      sharedSpent,
      unconverted,
      remaining,
      pct: trip.budget > 0 ? total / trip.budget : 0,
      days,
      daysLeft: ended ? null : daysLeft,
      perDayLeft: !ended && daysLeft > 0 ? Math.max(0, Math.floor(remaining / daysLeft)) : null,
      rows: rows.sort((a, b) => b.txn_date.localeCompare(a.txn_date)),
      byCategory: [...byCat.entries()].map(([id, amount]) => ({ id, name: id ? (catById.get(id)?.name ?? 'Other') : 'Uncategorised', amount })).sort((a, b) => b.amount - a.amount),
    };
  }, [trip, data, today, catById, topOf]);
}

export default function TripsPage() {
  const { data, today } = useFinance();
  const [editing, setEditing] = useState<Trip | 'new' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<View>('upcoming');
  const [newFlag, clearNew] = useQueryFlag('new');
  useEffect(() => {
    if (newFlag) {
      setEditing('new');
      clearNew();
    }
  }, [newFlag, clearNew]);
  const [openFlag, clearOpen] = useQueryFlag('open');
  useEffect(() => {
    if (openFlag) {
      setOpenId(openFlag);
      clearOpen();
    }
  }, [openFlag, clearOpen]);

  const trips = [...data.trips].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const upcoming = trips.filter((t) => t.end_date >= today && t.status !== 'cancelled' && t.status !== 'completed');
  const past = trips.filter((t) => !upcoming.includes(t)).reverse();
  const shown = view === 'upcoming' ? upcoming : view === 'past' ? past : trips;
  const selected = data.trips.find((t) => t.id === openId) ?? null;

  if (selected) return <TripDetail trip={selected} onBack={() => setOpenId(null)} onEdit={() => setEditing(selected)} editing={editing} setEditing={setEditing} />;

  return (
    <>
      <PageHead
        title="Trips & occasions"
        subtitle="Budget for holidays, birthdays, weddings and events — then track the receipts against it."
        actions={
          <button onClick={() => setEditing('new')}>
            <Icon name="plus" size={18} /> New plan
          </button>
        }
      />
      {trips.length === 0 ? (
        <div className="card">
          <EmptyState
            title="Nothing planned yet"
            body="Create a trip or occasion with a budget. Link transactions or scan receipts to it and StashIt shows what's left — per day while you're away."
            action={
              <button onClick={() => setEditing('new')}>
                <Icon name="plane" size={18} /> Plan a trip or occasion
              </button>
            }
          />
        </div>
      ) : (
        <>
          <div style={{ marginBottom: 12 }}>
            <Segmented<View>
              label="Show"
              value={view}
              onChange={setView}
              options={[
                { value: 'upcoming', label: `Upcoming & now (${upcoming.length})` },
                { value: 'past', label: `Past (${past.length})` },
                { value: 'all', label: 'All' },
              ]}
            />
          </div>
          {shown.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                Nothing here.
              </p>
            </div>
          ) : (
            <div className="grid grid-auto">
              {shown.map((t) => (
                <TripCard key={t.id} trip={t} onOpen={() => setOpenId(t.id)} />
              ))}
            </div>
          )}
        </>
      )}
      <TripDrawer open={editing !== null} trip={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onCreated={(id) => setOpenId(id)} />
    </>
  );
}

function TripCard({ trip, onOpen }: { trip: Trip; onOpen: () => void }) {
  const { fmt, fmtDate, today, data } = useFinance();
  const s = useTripStats(trip)!;
  const k = tripKindInfo(trip.kind);
  const total = s.spent + s.sharedSpent;
  const live = inRange(today, { start: trip.start_date, end: trip.end_date });
  const household = trip.household_id ? data.households.find((h) => h.id === trip.household_id) : null;
  return (
    <button className="card list-button" style={{ display: 'block', textAlign: 'left', width: '100%' }} onClick={onOpen} aria-label={`Open ${trip.name}`}>
      <div className="row nowrap" style={{ gap: 12 }}>
        <span className="cat-icon" style={{ width: 44, height: 44 }}>
          <Icon name={k.icon} size={22} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row" style={{ gap: 6 }}>
            <strong className="truncate">{trip.name}</strong>
            {live && <span className="badge primary">Happening now</span>}
            {trip.status === 'cancelled' && <span className="badge">Cancelled</span>}
            {household && <span className="badge info">{household.name}</span>}
          </div>
          <div className="xs muted">
            {k.label}
            {trip.destination && ` · ${trip.destination}`} · {fmtDate(trip.start_date)}
            {trip.end_date !== trip.start_date && ` – ${fmtDate(trip.end_date)}`}
          </div>
        </div>
        <Icon name="chevron-right" size={18} />
      </div>
      {trip.budget > 0 ? (
        <div style={{ marginTop: 12 }}>
          <div className="row between small">
            <span>
              {fmt(total, trip.currency)} <span className="muted">of {fmt(trip.budget, trip.currency)}</span>
            </span>
            <span className="tabular" style={{ color: s.remaining < 0 ? 'var(--bad)' : 'var(--muted)' }}>
              {s.remaining < 0 ? `${fmt(-s.remaining, trip.currency)} over` : `${fmt(s.remaining, trip.currency)} left`}
            </span>
          </div>
          <Progress value={total} max={trip.budget} tone={s.pct > 1 ? 'bad' : s.pct > 0.85 ? 'warn' : undefined} label={`${trip.name} budget used`} />
        </div>
      ) : (
        <p className="small muted" style={{ margin: '10px 0 0' }}>
          {fmt(total, trip.currency)} spent · no budget set
        </p>
      )}
    </button>
  );
}

function TripDetail({ trip, onBack, onEdit, editing, setEditing }: { trip: Trip; onBack: () => void; onEdit: () => void; editing: Trip | 'new' | null; setEditing: (t: Trip | 'new' | null) => void }) {
  const { data, fmt, fmtDate, today, reload } = useFinance();
  const toast = useToast();
  const s = useTripStats(trip)!;
  const [addOpen, setAddOpen] = useState(false);
  const [editTxn, setEditTxn] = useState<Transaction | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const k = tripKindInfo(trip.kind);
  const lines = data.tripLines.filter((l) => l.trip_id === trip.id).sort((a, b) => a.sort_order - b.sort_order);
  const goal = trip.goal_id ? data.goals.find((g) => g.id === trip.goal_id) : null;
  const total = s.spent + s.sharedSpent;
  const mine = trip.user_id === data.userId;

  async function unlink(t: Transaction) {
    try {
      await updateTransaction(t.id, { trip_id: null });
      await reload();
      toast('Removed from this plan', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update.', 'error');
    }
  }

  return (
    <>
      <button className="ghost small" onClick={onBack} style={{ marginBottom: 8 }}>
        <Icon name="arrow-left" size={16} /> All trips & occasions
      </button>
      <PageHead
        title={trip.name}
        subtitle={
          <>
            {k.label}
            {trip.destination && ` · ${trip.destination}`} · {fmtDate(trip.start_date)}
            {trip.end_date !== trip.start_date && ` – ${fmtDate(trip.end_date)}`} ({s.days} {s.days === 1 ? 'day' : 'days'})
          </>
        }
        actions={
          <>
            <button onClick={() => setAddOpen(true)}>
              <Icon name="plus" size={18} /> Add expense
            </button>
            <a className="button secondary" href={`/scan?trip=${trip.id}`}>
              <Icon name="camera" size={18} /> Scan receipt
            </a>
            {(mine || trip.household_id) && (
              <button className="secondary" onClick={onEdit}>
                <Icon name="pencil" size={18} /> Edit
              </button>
            )}
          </>
        }
      />
      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <StatCard label="Spent so far" icon="receipt" value={fmt(total, trip.currency)} sub={s.sharedSpent ? `incl. ${fmt(s.sharedSpent, trip.currency)} in shared expenses` : `${s.rows.length} transactions linked`} tone={s.remaining < 0 && trip.budget > 0 ? 'bad' : undefined} estimate={s.unconverted > 0} />
        <StatCard label="Budget" icon="wallet" value={trip.budget > 0 ? fmt(trip.budget, trip.currency) : 'Not set'} sub={trip.budget > 0 ? (s.remaining < 0 ? `${fmt(-s.remaining, trip.currency)} over budget` : `${fmt(s.remaining, trip.currency)} left`) : undefined} tone={s.remaining < 0 && trip.budget > 0 ? 'bad' : 'good'} />
        <StatCard
          label={today < trip.start_date ? 'Daily budget' : 'Left per day'}
          icon="calendar"
          value={trip.budget > 0 && s.perDayLeft != null ? fmt(s.perDayLeft, trip.currency) : '—'}
          sub={s.daysLeft != null ? (today < trip.start_date ? `over ${s.days} days, starts in ${daysBetween(today, trip.start_date)} days` : `${s.daysLeft} days to go`) : 'This plan has ended'}
        />
      </div>
      {s.unconverted > 0 && (
        <div style={{ marginBottom: 12 }}>
          <Alert kind="warn">
            {s.unconverted} linked {s.unconverted === 1 ? 'item is' : 'items are'} in a currency with no stored rate to {trip.currency}, so {s.unconverted === 1 ? "it's" : "they're"} left out of the totals. Add a rate in{' '}
            <a href="/settings/currency">Settings → Currency</a>.
          </Alert>
        </div>
      )}

      <div className="grid grid-2">
        <section className="card">
          <div className="card-head">
            <h2>Budget plan</h2>
          </div>
          {lines.length === 0 ? (
            <p className="small muted">No budget lines. Edit the plan to split the budget into flights, stay, food, activities and so on.</p>
          ) : (
            <div className="stack-sm">
              {lines.map((l) => (
                <div key={l.id} className="row between small">
                  <span>{l.label}</span>
                  <span className="tabular">{fmt(l.planned, trip.currency)}</span>
                </div>
              ))}
              <div className="divider" />
              <div className="row between small">
                <strong>Planned total</strong>
                <strong className="tabular">{fmt(lines.reduce((n, l) => n + l.planned, 0), trip.currency)}</strong>
              </div>
            </div>
          )}
          {goal && (
            <p className="small" style={{ marginTop: 12 }}>
              <Icon name="piggy-bank" size={14} /> Saving for it with the goal <a href="/goals">{goal.name}</a>.
            </p>
          )}
          {trip.participants.length > 0 && <p className="small muted">With: {trip.participants.join(', ')}</p>}
          {trip.notes && <p className="small muted">{trip.notes}</p>}
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Where it went</h2>
          </div>
          {s.byCategory.length === 0 ? (
            <p className="small muted">Link transactions to see spending by category.</p>
          ) : (
            <div className="stack-sm">
              {s.byCategory.map((c) => (
                <div key={c.id ?? 'none'}>
                  <div className="row between small">
                    <span>{c.name}</span>
                    <span className="tabular">{fmt(c.amount, trip.currency)}</span>
                  </div>
                  <Progress value={Math.max(0, c.amount)} max={Math.max(1, s.spent)} label={`${c.name} share of trip spending`} thin />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>Linked transactions</h2>
          <button className="small secondary" onClick={() => setLinkOpen(true)}>
            <Icon name="list-checks" size={16} /> Link existing
          </button>
        </div>
        {s.rows.length === 0 ? (
          <p className="small muted">Nothing linked yet. Add an expense, scan a receipt, or link transactions you&apos;ve already imported.</p>
        ) : (
          <ul className="list">
            {s.rows.map((t) => (
              <li key={t.id} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', gap: 8 }}>
                <button className="link" style={{ textAlign: 'left', minWidth: 0, flex: 1 }} onClick={() => (t.user_id === data.userId ? setEditTxn(t) : undefined)} disabled={t.user_id !== data.userId}>
                  <span className="truncate" style={{ display: 'block' }}>
                    {merchantLabel(t.merchant, t.description)}
                  </span>
                  <span className="xs muted">
                    {fmtDate(t.txn_date)}
                    {t.user_id !== data.userId && ' · shared by a member'}
                  </span>
                </button>
                <span className="tabular small">{fmt(t.kind === 'refund' ? -t.amount : t.amount, t.currency)}</span>
                {t.user_id === data.userId && (
                  <button className="icon-btn" aria-label={`Unlink ${merchantLabel(t.merchant, t.description)}`} onClick={() => unlink(t)}>
                    <Icon name="x" size={16} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <TransactionDrawer open={addOpen} onClose={() => setAddOpen(false)} defaults={{ trip_id: trip.id, txn_date: today >= trip.start_date && today <= trip.end_date ? today : trip.start_date, currency: trip.currency }} />
      <TransactionDrawer open={!!editTxn} onClose={() => setEditTxn(null)} txn={editTxn} />
      <LinkModal open={linkOpen} onClose={() => setLinkOpen(false)} trip={trip} />
      <TripDrawer open={editing !== null} trip={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDeleted={onBack} />
    </>
  );
}

function LinkModal({ open, onClose, trip }: { open: boolean; onClose: () => void; trip: Trip }) {
  const { data, fmt, fmtDate, reload } = useFinance();
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const candidates = data.transactions
    .filter((t) => !t.trip_id && (t.kind === 'expense' || t.kind === 'refund') && t.txn_date >= trip.start_date && t.txn_date <= trip.end_date)
    .sort((a, b) => a.txn_date.localeCompare(b.txn_date));
  useEffect(() => {
    if (open) setPicked(new Set());
  }, [open]);
  async function link() {
    setBusy(true);
    try {
      for (const id of picked) await updateTransaction(id, { trip_id: trip.id });
      toast(`Linked ${picked.size} ${picked.size === 1 ? 'transaction' : 'transactions'}`, 'ok');
      await reload();
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not link.', 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Link transactions"
      wide
      footer={
        <div className="btn-row">
          <button onClick={link} disabled={busy || picked.size === 0}>
            Link {picked.size || ''}
          </button>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      }
    >
      <p className="small muted">Your unlinked spending between {fmtDate(trip.start_date)} and {fmtDate(trip.end_date)}.</p>
      {candidates.length === 0 ? (
        <p className="muted">No unlinked transactions in these dates.</p>
      ) : (
        <ul className="list">
          {candidates.map((t) => (
            <li key={t.id}>
              <label className="row nowrap" style={{ padding: '8px 0', gap: 10, cursor: 'pointer', fontWeight: 400 }}>
                <input
                  type="checkbox"
                  checked={picked.has(t.id)}
                  onChange={(e) =>
                    setPicked((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.add(t.id);
                      else n.delete(t.id);
                      return n;
                    })
                  }
                />
                <span style={{ flex: 1, minWidth: 0 }} className="truncate">
                  {merchantLabel(t.merchant, t.description)}
                  <span className="xs muted" style={{ display: 'block' }}>
                    {fmtDate(t.txn_date)}
                  </span>
                </span>
                <span className="tabular small">{fmt(t.amount, t.currency)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

interface LineDraft {
  id?: string;
  label: string;
  planned: Cents | null;
}

function TripDrawer({ open, trip, onClose, onCreated, onDeleted }: { open: boolean; trip: Trip | null; onClose: () => void; onCreated?: (id: string) => void; onDeleted?: () => void }) {
  const { data, today, currency: mainCurrency, reload } = useFinance();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<TripKind>('trip');
  const [destination, setDestination] = useState('');
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [budget, setBudget] = useState<Cents | null>(null);
  const [cur, setCur] = useState(mainCurrency);
  const [goalId, setGoalId] = useState('');
  const [participants, setParticipants] = useState('');
  const [notes, setNotes] = useState('');
  const [householdId, setHouseholdId] = useState('');
  const [status, setStatus] = useState<Trip['status']>('planning');
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mine = !trip || trip.user_id === data.userId;

  useEffect(() => {
    if (!open) return;
    setName(trip?.name ?? '');
    setKind(trip?.kind ?? 'trip');
    setDestination(trip?.destination ?? '');
    setStart(trip?.start_date ?? today);
    setEnd(trip?.end_date ?? today);
    setBudget(trip?.budget ?? null);
    setCur(trip?.currency ?? mainCurrency);
    setGoalId(trip?.goal_id ?? '');
    setParticipants(trip?.participants.join(', ') ?? '');
    setNotes(trip?.notes ?? '');
    setHouseholdId(trip?.household_id ?? '');
    setStatus(trip?.status ?? 'planning');
    setLines(trip ? data.tripLines.filter((l) => l.trip_id === trip.id).map((l) => ({ id: l.id, label: l.label, planned: l.planned })) : []);
    setError(null);
    setConfirmDelete(false);
  }, [open, trip, today, mainCurrency, data.tripLines]);

  const lineTotal = lines.reduce((n, l) => n + (l.planned ?? 0), 0);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setError('Give it a name.');
    if (end < start) return setError('The end date must be on or after the start date.');
    if (lines.some((l) => !l.label.trim() && l.planned)) return setError('Each budget line needs a label.');
    const people = participants
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 20);
    setBusy(true);
    setError(null);
    const row = {
      name: n.slice(0, 60),
      kind,
      destination: destination.trim() || null,
      start_date: start,
      end_date: end,
      budget: budget ?? 0,
      currency: cur,
      goal_id: goalId || null,
      participants: people,
      notes: notes.trim() || null,
      household_id: householdId || null,
      status,
    };
    try {
      let id = trip?.id;
      if (trip) await updateRow('trips', { id: trip.id }, row);
      else id = (await insertRow<Trip>('trips', row)).id;
      // Budget lines: replace the set.
      const keep = lines.filter((l) => l.label.trim());
      const existing = data.tripLines.filter((l) => l.trip_id === id);
      for (const old of existing) if (!keep.some((l) => l.id === old.id)) await deleteRow('trip_budget_lines', { id: old.id });
      for (const [i, l] of keep.entries()) {
        const body = { trip_id: id, label: l.label.trim().slice(0, 40), planned: l.planned ?? 0, sort_order: i };
        if (l.id) await updateRow('trip_budget_lines', { id: l.id }, body);
        else await insertRow<TripBudgetLine>('trip_budget_lines', body, { withUser: false });
      }
      toast(trip ? 'Plan updated' : `Created ${n}`, 'ok');
      await reload();
      onClose();
      if (!trip && id) onCreated?.(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!trip) return;
    setBusy(true);
    try {
      await deleteRow('trips', { id: trip.id });
      toast('Deleted. Linked transactions were kept.', 'ok');
      await reload();
      onClose();
      onDeleted?.();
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
      title={trip ? 'Edit plan' : 'New trip or occasion'}
      footer={
        <div className="btn-row" style={{ width: '100%' }}>
          <button type="submit" form="trip-form" disabled={busy}>
            {busy ? 'Saving…' : trip ? 'Save changes' : 'Create'}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          {trip && mine && (
            <button type="button" className="ghost danger" style={{ marginLeft: 'auto' }} onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={16} /> Delete
            </button>
          )}
        </div>
      }
    >
      <form id="trip-form" onSubmit={save} className="stack">
        <fieldset className="choices" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 6 }}>What is it?</legend>
          {TRIP_KINDS.map((t) => (
            <button key={t.value} type="button" className="choice" aria-pressed={kind === t.value} onClick={() => setKind(t.value)}>
              <Icon name={t.icon} size={16} /> {t.label}
            </button>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="t-name">Name</label>
          <input id="t-name" required maxLength={60} value={name} placeholder={kind === 'trip' ? 'e.g. Tokyo in spring' : 'e.g. Mum’s birthday'} onChange={(e) => setName(e.target.value)} />
        </div>
        {kind === 'trip' && (
          <div className="field">
            <label htmlFor="t-dest">
              Destination <span className="hint">optional</span>
            </label>
            <input id="t-dest" maxLength={80} value={destination} onChange={(e) => setDestination(e.target.value)} />
          </div>
        )}
        <div className="field-row">
          <div className="field">
            <label htmlFor="t-start">Start</label>
            <input id="t-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="t-end">End</label>
            <input id="t-end" type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="t-budget">Total budget</label>
            <MoneyInput id="t-budget" value={budget} onChange={setBudget} />
          </div>
          <div className="field">
            <label htmlFor="t-cur">Currency</label>
            <CurrencySelect id="t-cur" value={cur} onChange={setCur} />
          </div>
        </div>
        <div>
          <div className="row between">
            <strong className="small">Budget lines</strong>
            <button type="button" className="small ghost" onClick={() => setLines((l) => [...l, { label: '', planned: null }])} disabled={lines.length >= 20}>
              <Icon name="plus" size={14} /> Add line
            </button>
          </div>
          {lines.length === 0 && <p className="hint">Optional — e.g. Flights, Stay, Food, Activities, Gifts.</p>}
          {lines.map((l, i) => (
            <div key={l.id ?? `new-${i}`} className="row nowrap" style={{ gap: 6, marginTop: 6 }}>
              <input aria-label={`Line ${i + 1} label`} maxLength={40} value={l.label} placeholder="Label" onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} style={{ flex: 1 }} />
              <div style={{ width: 120 }}>
                <MoneyInput ariaLabel={`Line ${i + 1} amount`} value={l.planned} onChange={(v) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, planned: v } : x)))} />
              </div>
              <button type="button" className="icon-btn" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
          {lines.length > 0 && (
            <div className="row between small" style={{ marginTop: 6 }}>
              <span className="muted">Lines add up to</span>
              <span>
                {(lineTotal / 100).toFixed(2)} {cur}
                {budget != null && lineTotal !== budget && (
                  <button type="button" className="link small" style={{ marginLeft: 8 }} onClick={() => setBudget(lineTotal)}>
                    Use as budget
                  </button>
                )}
              </span>
            </div>
          )}
        </div>
        {data.goals.length > 0 && (
          <div className="field">
            <label htmlFor="t-goal">
              Saving for it with a goal <span className="hint">optional</span>
            </label>
            <select id="t-goal" value={goalId} onChange={(e) => setGoalId(e.target.value)}>
              <option value="">No goal</option>
              {data.goals
                .filter((g) => g.status !== 'archived')
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="t-people">
            Who&apos;s coming <span className="hint">optional, comma-separated names</span>
          </label>
          <input id="t-people" maxLength={400} value={participants} onChange={(e) => setParticipants(e.target.value)} />
        </div>
        {writableHouseholds.length > 0 && mine && (
          <div className="field">
            <label htmlFor="t-hh">Shared with</label>
            <select id="t-hh" value={householdId} onChange={(e) => setHouseholdId(e.target.value)}>
              <option value="">Just me (private)</option>
              {writableHouseholds.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {trip && (
          <div className="field">
            <label htmlFor="t-status">Status</label>
            <select id="t-status" value={status} onChange={(e) => setStatus(e.target.value as Trip['status'])}>
              <option value="planning">Planning</option>
              <option value="active">Under way</option>
              <option value="completed">Done</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="t-notes">
            Notes <span className="hint">optional</span>
          </label>
          <textarea id="t-notes" maxLength={500} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
      </form>
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this plan?"
        footer={
          <div className="btn-row">
            <button className="danger" onClick={remove} disabled={busy}>
              Delete plan
            </button>
            <button className="secondary" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
          </div>
        }
      >
        <p>The plan and its budget lines are removed. Linked transactions stay in your history, just without the link.</p>
      </Modal>
    </Drawer>
  );
}
