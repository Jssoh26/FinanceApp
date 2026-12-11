'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, Drawer, EmptyState, Modal, PageHead, Segmented, StatCard, useToast } from '@/components/ui';
import { CategoryPicker, CurrencySelect, MoneyInput } from '@/components/inputs';
import { Icon } from '@/components/Icon';
import { TransactionDrawer } from '@/components/TransactionForm';
import { useQueryFlag } from '@/components/useQueryFlag';
import { deleteRow, insertRow, updateRow } from '@/lib/data';
import { addDays, daysBetween } from '@/lib/dates';
import { annualEquivalent, FREQUENCY_LABELS, monthlyEquivalent, nextOccurrence, upcoming } from '@/lib/planning';
import { detectRecurring, type RecurringCandidate } from '@/lib/recurringDetect';
import { merchantLabel } from '@/lib/analytics';
import { RECURRING_KINDS, recurringKindInfo } from '@/lib/labels';
import type { Cents } from '@/lib/money';
import type { RecurringFrequency, RecurringItem, Transaction } from '@/lib/types';

type View = 'bills' | 'income' | 'inactive';
const FREQS = Object.keys(FREQUENCY_LABELS) as RecurringFrequency[];

export default function RecurringPage() {
  const { data, today, fmt, fmtDate, toDisplay, reload } = useFinance();
  const toast = useToast();
  const [editing, setEditing] = useState<RecurringItem | 'new' | null>(null);
  const [prefill, setPrefill] = useState<Partial<RecurringItem> | null>(null);
  const [view, setView] = useState<View>('bills');
  const [logFor, setLogFor] = useState<RecurringItem | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [newFlag, clearNew] = useQueryFlag('new');
  useEffect(() => {
    if (newFlag) {
      setEditing('new');
      clearNew();
    }
  }, [newFlag, clearNew]);

  const items = data.recurring;
  const live = items.filter((r) => r.status === 'active' || r.status === 'cancel_planned');
  const bills = live.filter((r) => r.direction === 'out');
  const income = live.filter((r) => r.direction === 'in');
  const inactive = items.filter((r) => r.status === 'paused' || r.status === 'cancelled');
  const shown = (view === 'bills' ? bills : view === 'income' ? income : inactive).sort((a, b) => a.next_due.localeCompare(b.next_due));

  const monthlyOut = bills.reduce((n, r) => n + (toDisplay(monthlyEquivalent(r), r.currency) ?? 0), 0);
  const monthlyIn = income.reduce((n, r) => n + (toDisplay(monthlyEquivalent(r), r.currency) ?? 0), 0);
  const subs = bills.filter((r) => r.kind === 'subscription' || r.kind === 'software' || r.kind === 'gym');
  const subsYear = subs.reduce((n, r) => n + (toDisplay(annualEquivalent(r), r.currency) ?? 0), 0);
  const next30 = useMemo(
    () =>
      live
        .flatMap((r) => upcoming(r, today, addDays(today, 30)).filter((d) => d >= r.next_due).map((d) => ({ r, d })))
        .sort((a, b) => a.d.localeCompare(b.d))
        .slice(0, 12),
    [live, today],
  );

  const candidates = useMemo(() => {
    const rows = data.transactions.map((t) => ({ date: t.txn_date, merchant: merchantLabel(t.merchant, t.description), amount: t.amount, currency: t.currency, kind: t.kind, categoryId: t.category_id }));
    return detectRecurring(rows, items.map((i) => i.name), today);
  }, [data.transactions, items, today]);
  const suggestions = candidates.filter((c) => !dismissed.has(c.merchant)).slice(0, 6);

  async function markPaid(r: RecurringItem) {
    try {
      await updateRow('recurring_items', { id: r.id }, { next_due: nextOccurrence(r.next_due, r.frequency, Number(r.next_due.slice(8, 10))) });
      toast(`${r.name}: next due ${fmtDate(nextOccurrence(r.next_due, r.frequency))}`, 'ok');
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update.', 'error');
    }
  }

  return (
    <>
      <PageHead
        title="Bills & subscriptions"
        subtitle="Know what's coming before it lands. StashIt reminds you — it never pays, charges or cancels anything for you."
        actions={
          <button onClick={() => setEditing('new')}>
            <Icon name="plus" size={18} /> Add
          </button>
        }
      />

      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <StatCard label="Bills per month" icon="repeat" value={fmt(monthlyOut)} sub={`${bills.length} active · weekly/yearly items averaged`} />
        <StatCard label="Subscriptions per year" icon="tv" value={fmt(subsYear)} sub={`${subs.length} subscriptions`} />
        <StatCard label="Regular income per month" icon="banknote" value={fmt(monthlyIn)} sub={income.length ? `${income.length} sources` : 'Add your salary to plan ahead'} />
      </div>

      {suggestions.length > 0 && (
        <section className="card tint" style={{ marginBottom: 16 }}>
          <div className="card-head">
            <h2>
              <Icon name="sparkles" size={18} /> Looks like a repeating charge
            </h2>
          </div>
          <p className="small muted" style={{ marginTop: 0 }}>
            Found in your transactions. Nothing is added unless you choose to track it.
          </p>
          <ul className="list">
            {suggestions.map((c) => (
              <SuggestionRow
                key={c.merchant}
                c={c}
                onTrack={() => {
                  setPrefill({ name: c.merchant.slice(0, 80), amount: c.amount, currency: c.currency, frequency: c.frequency, next_due: c.nextDue < today ? today : c.nextDue, category_id: c.categoryId, kind: 'subscription', direction: 'out' });
                  setEditing('new');
                }}
                onDismiss={() => setDismissed((s) => new Set(s).add(c.merchant))}
              />
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <section>
          <div style={{ marginBottom: 12 }}>
            <Segmented<View>
              label="Show"
              value={view}
              onChange={setView}
              options={[
                { value: 'bills', label: `Bills (${bills.length})` },
                { value: 'income', label: `Income (${income.length})` },
                { value: 'inactive', label: `Paused & cancelled (${inactive.length})` },
              ]}
            />
          </div>
          {items.length === 0 ? (
            <div className="card">
              <EmptyState
                title="No bills tracked yet"
                body="Add rent, phone, insurance and subscriptions. They show up in your calendar and can be counted in your daily allowance."
                action={
                  <button onClick={() => setEditing('new')}>
                    <Icon name="plus" size={18} /> Add a bill
                  </button>
                }
              />
            </div>
          ) : shown.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                Nothing here.
              </p>
            </div>
          ) : (
            <div className="stack-sm">
              {shown.map((r) => {
                const k = recurringKindInfo(r.kind);
                const days = daysBetween(today, r.next_due);
                const overdue = days < 0 && (r.status === 'active' || r.status === 'cancel_planned');
                return (
                  <article key={r.id} className="card" style={{ padding: 14 }}>
                    <div className="row nowrap" style={{ gap: 12 }}>
                      <span className="cat-icon">
                        <Icon name={k.icon} size={18} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <strong className="truncate">{r.name}</strong>
                          {r.status === 'cancel_planned' && <span className="badge warn">Cancel by {r.cancel_by ? fmtDate(r.cancel_by) : 'soon'}</span>}
                          {r.status === 'paused' && <span className="badge">Paused</span>}
                          {r.status === 'cancelled' && <span className="badge">Cancelled</span>}
                          {r.household_id && <span className="badge info">Shared</span>}
                        </div>
                        <div className="xs muted">
                          {FREQUENCY_LABELS[r.frequency]} · {k.label}
                          {(r.status === 'active' || r.status === 'cancel_planned') && (
                            <>
                              {' '}
                              · <span style={overdue ? { color: 'var(--bad)' } : undefined}>{overdue ? `was due ${fmtDate(r.next_due)}` : days === 0 ? 'due today' : `due ${fmtDate(r.next_due)} (${days}d)`}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="tabular" style={{ fontWeight: 700, color: r.direction === 'in' ? 'var(--good)' : undefined }}>
                          {fmt(r.amount, r.currency)}
                        </div>
                        {r.frequency !== 'monthly' && <div className="xs muted">≈ {fmt(monthlyEquivalent(r), r.currency)}/mo</div>}
                      </div>
                    </div>
                    <div className="btn-row" style={{ marginTop: 10 }}>
                      {(r.status === 'active' || r.status === 'cancel_planned') && (
                        <>
                          <button className="small secondary" onClick={() => markPaid(r)} title="Moves the next due date forward; no money is moved">
                            <Icon name="check" size={14} /> {r.direction === 'in' ? 'Received' : 'Paid'}
                          </button>
                          <button className="small ghost" onClick={() => setLogFor(r)}>
                            Log as transaction
                          </button>
                        </>
                      )}
                      <button className="small ghost" onClick={() => setEditing(r)}>
                        <Icon name="pencil" size={14} /> Edit
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Next 30 days</h2>
            <a className="small" href="/calendar">
              Calendar
            </a>
          </div>
          {next30.length === 0 ? (
            <p className="small muted">Nothing due in the next 30 days.</p>
          ) : (
            <ul className="list">
              {next30.map(({ r, d }) => (
                <li key={r.id + d} className="row between small" style={{ padding: '7px 0', borderBottom: '1px solid var(--border)' }}>
                  <span className="truncate">
                    <span className="muted tabular">{fmtDate(d)}</span> · {r.name}
                  </span>
                  <span className="tabular" style={{ color: r.direction === 'in' ? 'var(--good)' : undefined }}>
                    {r.direction === 'in' ? '+' : ''}
                    {fmt(r.amount, r.currency)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="xs muted" style={{ marginBottom: 0 }}>
            Projected from each item&apos;s next due date and frequency. Turn on &ldquo;include bills&rdquo; in Budget to subtract them from your daily allowance.
          </p>
        </section>
      </div>

      <RecurringDrawer
        open={editing !== null}
        item={editing === 'new' ? null : editing}
        prefill={editing === 'new' ? prefill : null}
        onClose={() => {
          setEditing(null);
          setPrefill(null);
        }}
      />
      <TransactionDrawer
        open={!!logFor}
        onClose={() => setLogFor(null)}
        defaults={
          logFor
            ? ({
                txn_date: logFor.next_due <= today ? logFor.next_due : today,
                description: logFor.name,
                merchant: logFor.name,
                amount: logFor.amount,
                currency: logFor.currency,
                kind: logFor.direction === 'in' ? 'income' : logFor.kind === 'loan' ? 'debt_payment' : 'expense',
                category_id: logFor.category_id,
              } as Partial<Transaction>)
            : undefined
        }
      />
    </>
  );
}

function SuggestionRow({ c, onTrack, onDismiss }: { c: RecurringCandidate; onTrack: () => void; onDismiss: () => void }) {
  const { fmt, fmtDate } = useFinance();
  return (
    <li className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', gap: 8 }}>
      <span style={{ minWidth: 0, flex: 1 }}>
        <strong className="truncate" style={{ display: 'block' }}>
          {c.merchant}
        </strong>
        <span className="xs muted">
          {fmt(c.amount, c.currency)} · {FREQUENCY_LABELS[c.frequency].toLowerCase()} · {c.occurrences} charges, last {fmtDate(c.lastDate)}
        </span>
      </span>
      <span className="btn-row">
        <button className="small" onClick={onTrack}>
          Track
        </button>
        <button className="small ghost" onClick={onDismiss} aria-label={`Not a bill: ${c.merchant}`}>
          Not a bill
        </button>
      </span>
    </li>
  );
}

function RecurringDrawer({ open, item, prefill, onClose }: { open: boolean; item: RecurringItem | null; prefill: Partial<RecurringItem> | null; onClose: () => void }) {
  const { data, today, currency: mainCurrency, reload } = useFinance();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<RecurringItem['kind']>('subscription');
  const [amount, setAmount] = useState<Cents | null>(null);
  const [cur, setCur] = useState(mainCurrency);
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [nextDue, setNextDue] = useState(today);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [status, setStatus] = useState<RecurringItem['status']>('active');
  const [cancelBy, setCancelBy] = useState('');
  const [reminder, setReminder] = useState(3);
  const [notes, setNotes] = useState('');
  const [householdId, setHouseholdId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const direction: 'in' | 'out' = kind === 'income' ? 'in' : 'out';
  const mine = !item || item.user_id === data.userId;

  useEffect(() => {
    if (!open) return;
    const src = { ...(prefill ?? {}), ...(item ?? {}) } as Partial<RecurringItem>;
    setName(src.name ?? '');
    setKind(src.kind ?? 'subscription');
    setAmount(src.amount ?? null);
    setCur(src.currency ?? mainCurrency);
    setFrequency(src.frequency ?? 'monthly');
    setNextDue(src.next_due ?? today);
    setCategoryId(src.category_id ?? null);
    setStatus(src.status ?? 'active');
    setCancelBy(src.cancel_by ?? '');
    setReminder(src.reminder_days ?? 3);
    setNotes(src.notes ?? '');
    setHouseholdId(src.household_id ?? '');
    setError(null);
    setConfirmDelete(false);
  }, [open, item, prefill, mainCurrency, today]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setError('Give it a name.');
    if (!amount || amount <= 0) return setError('Enter an amount above zero.');
    if (status === 'cancel_planned' && !cancelBy) return setError('Choose the date you plan to cancel by, so StashIt can remind you.');
    setBusy(true);
    setError(null);
    const row = {
      name: n.slice(0, 80),
      kind,
      direction,
      amount,
      currency: cur,
      frequency,
      next_due: nextDue,
      category_id: categoryId,
      status,
      cancel_by: status === 'cancel_planned' ? cancelBy : null,
      reminder_days: reminder,
      notes: notes.trim() || null,
      household_id: householdId || null,
    };
    try {
      if (item) await updateRow('recurring_items', { id: item.id }, row);
      else await insertRow('recurring_items', row);
      toast(item ? 'Saved' : `Tracking ${n}`, 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!item) return;
    setBusy(true);
    try {
      await deleteRow('recurring_items', { id: item.id });
      toast('Removed', 'ok');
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
      title={item ? 'Edit' : 'Track a bill or income'}
      footer={
        <div className="btn-row" style={{ width: '100%' }}>
          <button type="submit" form="rec-form" disabled={busy || !mine}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          {item && mine && (
            <button type="button" className="ghost danger" style={{ marginLeft: 'auto' }} onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={16} /> Delete
            </button>
          )}
        </div>
      }
    >
      <form id="rec-form" onSubmit={save} className="stack">
        {!mine && <Alert>Shared by another member — only they can change it.</Alert>}
        <div className="field">
          <label htmlFor="r-kind">Type</label>
          <select id="r-kind" value={kind} onChange={(e) => setKind(e.target.value as RecurringItem['kind'])}>
            {RECURRING_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="r-name">Name</label>
          <input id="r-name" required maxLength={80} value={name} placeholder={kind === 'income' ? 'e.g. Salary' : 'e.g. Phone plan'} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="r-amt">Amount</label>
            <MoneyInput id="r-amt" value={amount} onChange={setAmount} />
          </div>
          <div className="field">
            <label htmlFor="r-cur">Currency</label>
            <CurrencySelect id="r-cur" value={cur} onChange={setCur} />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="r-freq">How often</label>
            <select id="r-freq" value={frequency} onChange={(e) => setFrequency(e.target.value as RecurringFrequency)}>
              {FREQS.map((f) => (
                <option key={f} value={f}>
                  {FREQUENCY_LABELS[f]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="r-next">Next due</label>
            <input id="r-next" type="date" value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="r-cat">Category</label>
          <CategoryPicker id="r-cat" categories={data.categories} value={categoryId} onChange={setCategoryId} kind={direction === 'in' ? 'income' : kind === 'loan' ? 'debt_payment' : 'expense'} allowNone="No category" />
        </div>
        <div className="field">
          <label htmlFor="r-remind">Remind me</label>
          <select id="r-remind" value={reminder} onChange={(e) => setReminder(Number(e.target.value))}>
            {[0, 1, 2, 3, 5, 7, 14].map((d) => (
              <option key={d} value={d}>
                {d === 0 ? 'On the day' : `${d} ${d === 1 ? 'day' : 'days'} before`}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="r-status">Status</label>
          <select id="r-status" value={status} onChange={(e) => setStatus(e.target.value as RecurringItem['status'])}>
            <option value="active">Active</option>
            <option value="cancel_planned">I plan to cancel it</option>
            <option value="paused">Paused</option>
            <option value="cancelled">Cancelled</option>
          </select>
          {(status === 'cancel_planned' || status === 'cancelled') && (
            <span className="hint">StashIt only tracks this. Cancel with the provider yourself — nothing is cancelled automatically.</span>
          )}
        </div>
        {status === 'cancel_planned' && (
          <div className="field">
            <label htmlFor="r-cancel">Cancel by</label>
            <input id="r-cancel" type="date" value={cancelBy} min={today} onChange={(e) => setCancelBy(e.target.value)} />
          </div>
        )}
        {writableHouseholds.length > 0 && mine && (
          <div className="field">
            <label htmlFor="r-hh">Shared with</label>
            <select id="r-hh" value={householdId} onChange={(e) => setHouseholdId(e.target.value)}>
              <option value="">Just me (private)</option>
              {writableHouseholds.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="r-notes">
            Notes <span className="hint">optional</span>
          </label>
          <textarea id="r-notes" rows={2} maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
      </form>
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Stop tracking this?"
        footer={
          <div className="btn-row">
            <button className="danger" onClick={remove} disabled={busy}>
              Delete
            </button>
            <button className="secondary" onClick={() => setConfirmDelete(false)}>
              Keep
            </button>
          </div>
        }
      >
        <p>This only removes it from StashIt. It doesn&apos;t cancel anything with the provider.</p>
      </Modal>
    </Drawer>
  );
}
