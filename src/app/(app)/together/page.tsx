'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, Drawer, EmptyState, Modal, PageHead, Segmented, StatCard, Toggle, useToast } from '@/components/ui';
import { CurrencySelect, MoneyInput } from '@/components/inputs';
import { Icon } from '@/components/Icon';
import { MascotTip } from '@/components/brand';
import { useQueryFlag } from '@/components/useQueryFlag';
import { createHousehold, deleteRow, insertRow, inviteToHousehold, respondToInvitation, rpc, saveSharedExpense, updateRow } from '@/lib/data';
import { monthOf } from '@/lib/dates';
import { spendValue } from '@/lib/analytics';
import { computeSplit, householdBalances, suggestTransfers, type SplitMember } from '@/lib/splits';
import { ROLE_LABELS, SPLIT_LABELS } from '@/lib/labels';
import type { Cents } from '@/lib/money';
import type { Household, HouseholdRole, SharedExpense, ShareScope, SharingSettings, SplitMethod } from '@/lib/types';

type Tab = 'overview' | 'expenses' | 'members' | 'privacy';

export default function TogetherPage() {
  const { data } = useFinance();
  const [hhId, setHhId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [expenseOpen, setExpenseOpen] = useState<SharedExpense | 'new' | null>(null);
  const [expenseFlag, clearExpense] = useQueryFlag('expense');
  const household = data.households.find((h) => h.id === hhId) ?? data.households[0] ?? null;

  useEffect(() => {
    if (expenseFlag && household) {
      setExpenseOpen('new');
      clearExpense();
    }
  }, [expenseFlag, clearExpense, household]);

  return (
    <>
      <PageHead
        title="Together"
        subtitle="Share what you choose with a partner or family — and keep the rest private."
        actions={
          household && (
            <button onClick={() => setExpenseOpen('new')} disabled={!canWrite(household, data)}>
              <Icon name="plus" size={18} /> Shared expense
            </button>
          )
        }
      />
      <PendingInvitations />
      {!household ? (
        <CreateHousehold />
      ) : (
        <>
          {data.households.length > 1 && (
            <div className="field" style={{ maxWidth: 320 }}>
              <label htmlFor="hh-pick">Household</label>
              <select id="hh-pick" value={household.id} onChange={(e) => setHhId(e.target.value)}>
                {data.households.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div style={{ marginBottom: 12 }}>
            <Segmented<Tab>
              label="Section"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'overview', label: 'Overview' },
                { value: 'expenses', label: 'Expenses' },
                { value: 'members', label: 'Members' },
                { value: 'privacy', label: 'Privacy' },
              ]}
            />
          </div>
          {tab === 'overview' && <Overview household={household} onAdd={() => setExpenseOpen('new')} />}
          {tab === 'expenses' && <ExpenseList household={household} onEdit={(e) => setExpenseOpen(e)} onAdd={() => setExpenseOpen('new')} />}
          {tab === 'members' && <Members household={household} />}
          {tab === 'privacy' && <Privacy household={household} />}
          <ExpenseDrawer open={expenseOpen !== null} household={household} expense={expenseOpen === 'new' ? null : expenseOpen} onClose={() => setExpenseOpen(null)} />
        </>
      )}
    </>
  );
}

function myRole(h: Household, data: ReturnType<typeof useFinance>['data']): HouseholdRole | null {
  return data.members.find((m) => m.household_id === h.id && m.user_id === data.userId)?.role ?? null;
}
function canWrite(h: Household, data: ReturnType<typeof useFinance>['data']) {
  const r = myRole(h, data);
  return r === 'admin' || r === 'adult';
}

function PendingInvitations() {
  const { data, reload, fmtDate } = useFinance();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!data.pendingInvitations.length) return null;
  async function respond(id: string, accept: boolean) {
    setBusy(id);
    try {
      await respondToInvitation({ invitationId: id, accept, displayName: data.profile.display_name || data.profile.first_name || '' });
      toast(accept ? 'Joined. Your personal finances stay private until you choose to share.' : 'Invitation declined', 'ok');
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not respond.', 'error');
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="card tint" style={{ marginBottom: 16 }}>
      <h2 style={{ marginTop: 0 }}>Invitations for you</h2>
      <ul className="list">
        {data.pendingInvitations.map((i) => (
          <li key={i.invitation_id} className="row between" style={{ padding: '8px 0', gap: 8 }}>
            <span style={{ minWidth: 0 }}>
              <strong>{i.household_name}</strong>
              <span className="xs muted" style={{ display: 'block' }}>
                {i.invited_by_name ?? 'Someone'} invited you as {ROLE_LABELS[i.role].label.toLowerCase()} · expires {fmtDate(i.expires_at.slice(0, 10))}
              </span>
            </span>
            <span className="btn-row">
              <button className="small" disabled={busy === i.invitation_id} onClick={() => respond(i.invitation_id, true)}>
                Accept
              </button>
              <button className="small secondary" disabled={busy === i.invitation_id} onClick={() => respond(i.invitation_id, false)}>
                Decline
              </button>
            </span>
          </li>
        ))}
      </ul>
      <p className="xs muted" style={{ marginBottom: 0 }}>
        Accepting shares nothing personal. You decide what to share afterwards under Privacy.
      </p>
    </section>
  );
}

function CreateHousehold() {
  const { data, reload } = useFinance();
  const toast = useToast();
  const [kind, setKind] = useState<'couple' | 'family'>('couple');
  const [name, setName] = useState('');
  const [me, setMe] = useState(data.profile.display_name || data.profile.first_name || '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!me.trim()) return setError('Enter the name others will see.');
    setBusy(true);
    setError(null);
    try {
      await createHousehold(name.trim() || (kind === 'couple' ? 'Us' : 'Our family'), kind, me.trim().slice(0, 40));
      toast('Created. Now invite your partner or family from Members.', 'ok');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create it.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="card">
        <EmptyState title="Better together" body="Split bills fairly, see who owes whom, save towards joint goals and plan trips — without handing over your whole financial history." mood="wave" />
        <ul className="small stack-sm" style={{ paddingLeft: 18 }}>
          <li>Nobody is linked automatically — not by email, phone or relationship status. Every member accepts an invitation.</li>
          <li>Joining shares nothing personal. By default members see only shared expenses and items marked as joint.</li>
          <li>You can widen or narrow what you share any time, and leave whenever you like.</li>
        </ul>
      </div>
      <form className="card stack" onSubmit={create}>
        <h2 style={{ margin: 0 }}>Create a shared space</h2>
        <Segmented
          label="Type"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'couple', label: 'Couple' },
            { value: 'family', label: 'Family' },
          ]}
        />
        <div className="field">
          <label htmlFor="hh-n">Name</label>
          <input id="hh-n" maxLength={60} value={name} placeholder={kind === 'couple' ? 'Us' : 'Our family'} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="hh-me">Your name in this space</label>
          <input id="hh-me" maxLength={40} value={me} onChange={(e) => setMe(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
        <button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create'}
        </button>
      </form>
    </div>
  );
}

/** Balances are worked out per currency so amounts in different currencies never get mixed. */
function useBalances(household: Household) {
  const { data } = useFinance();
  return useMemo(() => {
    const members = data.members.filter((m) => m.household_id === household.id).map((m) => m.user_id);
    const expenses = data.sharedExpenses.filter((e) => e.household_id === household.id);
    const settlements = data.settlements.filter((s) => s.household_id === household.id);
    const currencies = [...new Set([...expenses.map((e) => e.currency), ...settlements.map((s) => s.currency)])].sort();
    return currencies.map((cur) => {
      const ex = expenses.filter((e) => e.currency === cur);
      const st = settlements.filter((s) => s.currency === cur);
      const balances = householdBalances(members, ex, data.splits, st);
      return { currency: cur, balances, transfers: suggestTransfers(balances) };
    });
  }, [data, household.id]);
}

function Overview({ household, onAdd }: { household: Household; onAdd: () => void }) {
  const { data, today, fmt, fmtDate, memberName, reload, sharedLedger } = useFinance();
  const toast = useToast();
  const byCurrency = useBalances(household);
  const [settle, setSettle] = useState<{ from: string; to: string; amount: Cents; currency: string } | null>(null);
  const month = monthOf(today);
  const expenses = data.sharedExpenses.filter((e) => e.household_id === household.id);
  const thisMonth = expenses.filter((e) => monthOf(e.expense_date) === month);
  const pending = data.settlements.filter((s) => s.household_id === household.id && s.status === 'pending');
  const memberIds = useMemo(() => new Set(data.members.filter((m) => m.household_id === household.id).map((m) => m.user_id)), [data.members, household.id]);
  const sharedByMember = useMemo(() => {
    const m = new Map<string, Cents>();
    for (const r of sharedLedger) if (memberIds.has(r.ownerId) && monthOf(r.date) === month) m.set(r.ownerId, (m.get(r.ownerId) ?? 0) + spendValue(r));
    return m;
  }, [sharedLedger, memberIds, month]);
  const mineInvolved = byCurrency.flatMap((c) => c.transfers.filter((t) => t.from === data.userId || t.to === data.userId).map((t) => ({ ...t, currency: c.currency })));

  async function confirm(id: string) {
    try {
      await updateRow('settlements', { id }, { status: 'confirmed' });
      toast('Confirmed', 'ok');
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not confirm.', 'error');
    }
  }
  async function cancel(id: string) {
    try {
      await deleteRow('settlements', { id });
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove.', 'error');
    }
  }

  return (
    <>
      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        {mineInvolved.length === 0 ? (
          <StatCard label="Your balance" icon="heart-handshake" value="All square" sub={expenses.length ? 'Nobody owes anybody right now' : 'Add a shared expense to start'} tone="good" />
        ) : (
          mineInvolved.slice(0, 1).map((t) => (
            <StatCard
              key="me"
              label="Your balance"
              icon="heart-handshake"
              value={t.from === data.userId ? `You owe ${fmt(t.amount, t.currency)}` : `You're owed ${fmt(t.amount, t.currency)}`}
              sub={t.from === data.userId ? `to ${memberName(t.to)}` : `by ${memberName(t.from)}`}
              tone={t.from === data.userId ? 'warn' : 'good'}
            />
          ))
        )}
        <StatCard label="Shared this month" icon="receipt" value={thisMonth.length ? [...new Set(thisMonth.map((e) => e.currency))].map((c) => fmt(thisMonth.filter((e) => e.currency === c).reduce((n, e) => n + e.amount, 0), c)).join(' + ') : fmt(0)} sub={`${thisMonth.length} expenses`} />
        <StatCard label="Members" icon="users" value={memberIds.size} sub={household.kind === 'couple' ? 'Couple space' : 'Family space'} />
      </div>

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <section className="card">
          <div className="card-head">
            <h2>Who owes whom</h2>
          </div>
          {byCurrency.every((c) => c.transfers.length === 0) ? (
            <p className="small muted">Everyone is settled up.</p>
          ) : (
            <ul className="list">
              {byCurrency.flatMap((c) =>
                c.transfers.map((t) => (
                  <li key={c.currency + t.from + t.to} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', gap: 8 }}>
                    <span>
                      <strong>{memberName(t.from)}</strong> → <strong>{memberName(t.to)}</strong>
                      <span className="tabular" style={{ display: 'block' }}>
                        {fmt(t.amount, c.currency)}
                      </span>
                    </span>
                    {(t.from === data.userId || t.to === data.userId) && canWrite(household, data) && (
                      <button className="small secondary" onClick={() => setSettle({ ...t, currency: c.currency })}>
                        Record payment
                      </button>
                    )}
                  </li>
                )),
              )}
            </ul>
          )}
          {pending.length > 0 && (
            <>
              <h3>Waiting for confirmation</h3>
              <ul className="list">
                {pending.map((s) => (
                  <li key={s.id} className="row between small" style={{ padding: '6px 0', gap: 8 }}>
                    <span>
                      {memberName(s.from_user)} paid {memberName(s.to_user)} {fmt(s.amount, s.currency)} · {fmtDate(s.settled_on)}
                    </span>
                    <span className="btn-row">
                      {s.created_by !== data.userId && (s.to_user === data.userId || s.from_user === data.userId) && (
                        <button className="small" onClick={() => confirm(s.id)}>
                          Confirm
                        </button>
                      )}
                      {s.created_by === data.userId && (
                        <button className="small ghost" onClick={() => cancel(s.id)}>
                          Cancel
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="xs muted">A payment counts once the other person confirms it.</p>
            </>
          )}
          <p className="xs muted" style={{ marginBottom: 0 }}>
            StashIt doesn&apos;t move money. Pay each other however you usually do, then record it here.
          </p>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Recent shared expenses</h2>
            {canWrite(household, data) && (
              <button className="small ghost" onClick={onAdd}>
                <Icon name="plus" size={14} /> Add
              </button>
            )}
          </div>
          {expenses.length === 0 ? (
            <p className="small muted">Nothing yet. Add rent, groceries or a dinner you split.</p>
          ) : (
            <ul className="list">
              {[...expenses]
                .sort((a, b) => b.expense_date.localeCompare(a.expense_date))
                .slice(0, 6)
                .map((e) => (
                  <li key={e.id} className="row between small" style={{ padding: '7px 0', borderBottom: '1px solid var(--border)' }}>
                    <span className="truncate">
                      {e.description}
                      <span className="xs muted" style={{ display: 'block' }}>
                        {fmtDate(e.expense_date)} · paid by {memberName(e.paid_by)}
                      </span>
                    </span>
                    <span className="tabular">{fmt(e.amount, e.currency)}</span>
                  </li>
                ))}
            </ul>
          )}
        </section>
      </div>

      {sharedByMember.size > 0 && (
        <section className="card" style={{ marginTop: 16 }}>
          <h2 style={{ marginTop: 0 }}>Spending members share with you this month</h2>
          <ul className="list">
            {[...sharedByMember.entries()].map(([id, amt]) => (
              <li key={id} className="row between small" style={{ padding: '6px 0' }}>
                <span>{memberName(id)}</span>
                <span className="tabular">{fmt(amt)}</span>
              </li>
            ))}
          </ul>
          <p className="xs muted" style={{ marginBottom: 0 }}>
            Only what each person chose to share. The Home page can show it next to yours with the &ldquo;With shared&rdquo; toggle.
          </p>
        </section>
      )}

      <div style={{ marginTop: 16 }}>
        <MascotTip mood="calm">Fair splits keep things friendly. Try &ldquo;By income ratio&rdquo; when incomes differ a lot — you agree the numbers together; StashIt never reads anyone&apos;s income.</MascotTip>
      </div>

      <SettleModal household={household} draft={settle} onClose={() => setSettle(null)} />
    </>
  );
}

function SettleModal({ household, draft, onClose }: { household: Household; draft: { from: string; to: string; amount: Cents; currency: string } | null; onClose: () => void }) {
  const { today, memberName, reload } = useFinance();
  const toast = useToast();
  const [amount, setAmount] = useState<Cents | null>(null);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (draft) {
      setAmount(draft.amount);
      setDate(today);
      setNote('');
      setError(null);
    }
  }, [draft, today]);
  if (!draft) return null;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    if (!amount || amount <= 0) return setError('Enter an amount above zero.');
    setBusy(true);
    try {
      await insertRow('settlements', { household_id: household.id, from_user: draft.from, to_user: draft.to, amount, currency: draft.currency, settled_on: date, note: note.trim() || null }, { withUser: false });
      toast('Recorded. It counts once the other person confirms.', 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={!!draft} onClose={onClose} title="Record a payment">
      <form onSubmit={save} className="stack">
        <p style={{ margin: 0 }}>
          <strong>{memberName(draft.from)}</strong> paid <strong>{memberName(draft.to)}</strong>
        </p>
        <div className="field-row">
          <div className="field">
            <label htmlFor="s-amt">Amount ({draft.currency})</label>
            <MoneyInput id="s-amt" value={amount} onChange={setAmount} />
          </div>
          <div className="field">
            <label htmlFor="s-date">Date</label>
            <input id="s-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="s-note">
            Note <span className="hint">optional</span>
          </label>
          <input id="s-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="btn-row">
          <button type="submit" disabled={busy}>
            Record
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ExpenseList({ household, onEdit, onAdd }: { household: Household; onEdit: (e: SharedExpense) => void; onAdd: () => void }) {
  const { data, fmt, fmtDate, memberName } = useFinance();
  const expenses = data.sharedExpenses.filter((e) => e.household_id === household.id).sort((a, b) => b.expense_date.localeCompare(a.expense_date));
  const writable = canWrite(household, data);
  if (!expenses.length)
    return (
      <div className="card">
        <EmptyState title="No shared expenses yet" body="Add something you split — StashIt works out each person's share." action={writable ? <button onClick={onAdd}>Add a shared expense</button> : undefined} mascot={false} icon="receipt" />
      </div>
    );
  return (
    <div className="card">
      <ul className="list">
        {expenses.map((e) => {
          const splits = data.splits.filter((s) => s.shared_expense_id === e.id);
          const mine = splits.find((s) => s.user_id === data.userId);
          const editable = writable && (e.created_by === data.userId || myRole(household, data) === 'admin');
          return (
            <li key={e.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
              <div className="row between" style={{ gap: 8 }}>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <strong className="truncate" style={{ display: 'block' }}>
                    {e.description}
                  </strong>
                  <span className="xs muted">
                    {fmtDate(e.expense_date)} · paid by {memberName(e.paid_by)} · {SPLIT_LABELS[e.split_method].toLowerCase()}
                    {e.category_label && ` · ${e.category_label}`}
                  </span>
                </span>
                <span style={{ textAlign: 'right' }}>
                  <span className="tabular" style={{ display: 'block', fontWeight: 700 }}>
                    {fmt(e.amount, e.currency)}
                  </span>
                  {mine && <span className="xs muted">your share {fmt(mine.share, e.currency)}</span>}
                </span>
                {editable && (
                  <button className="icon-btn" aria-label={`Edit ${e.description}`} onClick={() => onEdit(e)}>
                    <Icon name="pencil" size={16} />
                  </button>
                )}
              </div>
              <div className="xs muted" style={{ marginTop: 4 }}>
                {splits.map((s) => `${memberName(s.user_id)} ${fmt(s.share, e.currency)}`).join(' · ')}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ExpenseDrawer({ open, household, expense, onClose }: { open: boolean; household: Household; expense: SharedExpense | null; onClose: () => void }) {
  const { data, today, fmt, currency: mainCurrency, memberName, reload } = useFinance();
  const toast = useToast();
  const members = data.members.filter((m) => m.household_id === household.id);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState<Cents | null>(null);
  const [cur, setCur] = useState(mainCurrency);
  const [date, setDate] = useState(today);
  const [paidBy, setPaidBy] = useState(data.userId);
  const [label, setLabel] = useState('');
  const [method, setMethod] = useState<SplitMethod>('equal');
  const [included, setIncluded] = useState<Set<string>>(new Set());
  const [percent, setPercent] = useState<Record<string, string>>({});
  const [custom, setCustom] = useState<Record<string, Cents | null>>({});
  const [income, setIncome] = useState<Record<string, Cents | null>>({});
  const [tripId, setTripId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    const splits = expense ? data.splits.filter((s) => s.shared_expense_id === expense.id) : [];
    setDescription(expense?.description ?? '');
    setAmount(expense?.amount ?? null);
    setCur(expense?.currency ?? mainCurrency);
    setDate(expense?.expense_date ?? today);
    setPaidBy(expense?.paid_by ?? data.userId);
    setLabel(expense?.category_label ?? '');
    setMethod(expense?.split_method ?? 'equal');
    setIncluded(new Set(expense ? splits.map((s) => s.user_id) : members.filter((m) => m.role !== 'dependent').map((m) => m.user_id)));
    setPercent(Object.fromEntries(splits.filter((s) => s.percent != null).map((s) => [s.user_id, String(s.percent)])));
    setCustom(Object.fromEntries(splits.map((s) => [s.user_id, s.share])));
    setIncome({});
    setTripId(expense?.trip_id ?? '');
    setNote(expense?.note ?? '');
    setError(null);
    setConfirmDelete(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, expense]);

  const people = members.filter((m) => included.has(m.user_id));
  const splitInput: SplitMember[] = people.map((m) => ({ userId: m.user_id, percent: Number(percent[m.user_id] ?? 0), custom: custom[m.user_id] ?? 0, income: income[m.user_id] ?? 0 }));
  const preview = amount && amount > 0 && people.length ? computeSplit(amount, method, splitInput) : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim()) return setError('Describe the expense.');
    if (!amount || amount <= 0) return setError('Enter an amount above zero.');
    if (!people.length) return setError('Choose at least one person to share it.');
    const result = computeSplit(amount, method, splitInput);
    if (!result.ok) return setError(result.error ?? 'Check the split.');
    setBusy(true);
    setError(null);
    try {
      await saveSharedExpense({
        id: expense?.id,
        household_id: household.id,
        paid_by: paidBy || null,
        description: description.trim().slice(0, 120),
        amount,
        currency: cur,
        expense_date: date,
        category_label: label.trim() || null,
        split_method: method,
        trip_id: tripId || null,
        transaction_id: expense?.transaction_id ?? null,
        note: note.trim() || null,
        splits: result.shares.map((s) => ({ user_id: s.userId, share: s.share, percent: s.percent })),
      });
      toast(expense ? 'Updated' : 'Shared expense added', 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!expense) return;
    setBusy(true);
    try {
      await deleteRow('shared_expenses', { id: expense.id });
      toast('Deleted', 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  }

  const trips = data.trips.filter((t) => t.household_id === household.id || t.user_id === data.userId);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={expense ? 'Edit shared expense' : 'Add a shared expense'}
      footer={
        <div className="btn-row" style={{ width: '100%' }}>
          <button type="submit" form="se-form" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          {expense && (
            <button type="button" className="ghost danger" style={{ marginLeft: 'auto' }} onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={16} /> Delete
            </button>
          )}
        </div>
      }
    >
      <form id="se-form" onSubmit={save} className="stack">
        <div className="field">
          <label htmlFor="se-desc">What was it?</label>
          <input id="se-desc" maxLength={120} value={description} placeholder="e.g. Groceries, Rent, Dinner" onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="se-amt">Amount</label>
            <MoneyInput id="se-amt" value={amount} onChange={setAmount} />
          </div>
          <div className="field">
            <label htmlFor="se-cur">Currency</label>
            <CurrencySelect id="se-cur" value={cur} onChange={setCur} />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="se-date">Date</label>
            <input id="se-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="se-paid">Paid by</label>
            <select id="se-paid" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {memberName(m.user_id)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="se-label">
            Category <span className="hint">optional label, e.g. Groceries</span>
          </label>
          <input id="se-label" maxLength={40} value={label} list="se-cats" onChange={(e) => setLabel(e.target.value)} />
          <datalist id="se-cats">
            {data.categories
              .filter((c) => c.kind === 'expense' && !c.parent_id && !c.archived)
              .map((c) => (
                <option key={c.id} value={c.name} />
              ))}
          </datalist>
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 6 }}>Split between</legend>
          {members.map((m) => (
            <label key={m.user_id} className="row nowrap" style={{ gap: 8, fontWeight: 400, padding: '4px 0' }}>
              <input
                type="checkbox"
                checked={included.has(m.user_id)}
                onChange={(e) =>
                  setIncluded((s) => {
                    const n = new Set(s);
                    if (e.target.checked) n.add(m.user_id);
                    else n.delete(m.user_id);
                    return n;
                  })
                }
              />
              <span style={{ flex: 1 }}>{memberName(m.user_id)}</span>
              {included.has(m.user_id) && method === 'percentage' && (
                <span className="input-group" style={{ width: 110 }}>
                  <input aria-label={`${memberName(m.user_id)} percent`} inputMode="decimal" value={percent[m.user_id] ?? ''} onChange={(e) => setPercent((p) => ({ ...p, [m.user_id]: e.target.value }))} />
                  <span className="input-addon">%</span>
                </span>
              )}
              {included.has(m.user_id) && method === 'custom' && (
                <span style={{ width: 120 }}>
                  <MoneyInput ariaLabel={`${memberName(m.user_id)} amount`} value={custom[m.user_id] ?? null} onChange={(v) => setCustom((c) => ({ ...c, [m.user_id]: v }))} />
                </span>
              )}
              {included.has(m.user_id) && method === 'income_ratio' && (
                <span style={{ width: 120 }}>
                  <MoneyInput ariaLabel={`${memberName(m.user_id)} monthly income`} value={income[m.user_id] ?? null} onChange={(v) => setIncome((c) => ({ ...c, [m.user_id]: v }))} placeholder="Income" />
                </span>
              )}
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="se-method">How to split</label>
          <select id="se-method" value={method} onChange={(e) => setMethod(e.target.value as SplitMethod)}>
            {(Object.keys(SPLIT_LABELS) as SplitMethod[]).map((k) => (
              <option key={k} value={k}>
                {SPLIT_LABELS[k]}
              </option>
            ))}
          </select>
          {method === 'income_ratio' && <span className="hint">Enter the monthly incomes you&apos;ve agreed to use. They&apos;re only used for this split and aren&apos;t saved.</span>}
        </div>
        {preview && (
          <div className="card flat tint small" aria-live="polite">
            {preview.ok ? (
              preview.shares.map((s) => (
                <div key={s.userId} className="row between">
                  <span>{memberName(s.userId)}</span>
                  <span className="tabular">
                    {fmt(s.share, cur)}
                    {s.percent != null && <span className="muted"> ({s.percent}%)</span>}
                  </span>
                </div>
              ))
            ) : (
              <span style={{ color: 'var(--bad)' }}>{preview.error}</span>
            )}
          </div>
        )}
        {trips.length > 0 && (
          <div className="field">
            <label htmlFor="se-trip">
              Trip or occasion <span className="hint">optional</span>
            </label>
            <select id="se-trip" value={tripId} onChange={(e) => setTripId(e.target.value)}>
              <option value="">None</option>
              {trips.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="se-note">
            Note <span className="hint">optional</span>
          </label>
          <input id="se-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
      </form>
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this shared expense?"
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
        <p>Everyone&apos;s balances are recalculated without it.</p>
      </Modal>
    </Drawer>
  );
}

function Members({ household }: { household: Household }) {
  const { data, fmtDate, memberName, reload } = useFinance();
  const toast = useToast();
  const role = myRole(household, data);
  const isAdmin = role === 'admin';
  const members = data.members.filter((m) => m.household_id === household.id);
  const invites = data.invitations.filter((i) => i.household_id === household.id && i.status === 'pending');
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<HouseholdRole>('adult');
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const full = household.kind === 'couple' && members.length >= 2;

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLink(null);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setError('Enter a valid email address.');
    setBusy(true);
    try {
      const token = await inviteToHousehold(household.id, email.trim(), household.kind === 'couple' ? 'adult' : inviteRole);
      setLink(`${window.location.origin}/invite?token=${encodeURIComponent(token)}`);
      setEmail('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the invitation.');
    } finally {
      setBusy(false);
    }
  }
  async function act(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      toast(ok, 'ok');
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Something went wrong.', 'error');
    }
  }

  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Members</h2>
        <ul className="list">
          {members.map((m) => (
            <li key={m.user_id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <div className="row between" style={{ gap: 8 }}>
                <span>
                  <strong>{memberName(m.user_id)}</strong>
                  {m.user_id === data.userId && <span className="muted"> ({m.display_name})</span>}
                  <span className="xs muted" style={{ display: 'block' }}>
                    {ROLE_LABELS[m.role].label} · joined {fmtDate(m.joined_at.slice(0, 10))}
                  </span>
                </span>
                {isAdmin && m.user_id !== data.userId && (
                  <span className="btn-row">
                    {household.kind === 'family' && (
                      <select aria-label={`Role for ${memberName(m.user_id)}`} value={m.role} onChange={(e) => act(() => rpc('set_household_member_role', { p_household: household.id, p_user: m.user_id, p_role: e.target.value }), 'Role updated')} style={{ width: 'auto' }}>
                        {(Object.keys(ROLE_LABELS) as HouseholdRole[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r].label}
                          </option>
                        ))}
                      </select>
                    )}
                    <button className="small ghost danger" onClick={() => setRemoving(m.user_id)}>
                      Remove
                    </button>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
        <button className="small ghost danger" style={{ marginTop: 12 }} onClick={() => setConfirmLeave(true)}>
          <Icon name="log-out" size={14} /> Leave {household.name}
        </button>
        {household.kind === 'family' && (
          <div className="stack-sm small" style={{ marginTop: 12 }}>
            {(Object.keys(ROLE_LABELS) as HouseholdRole[]).map((r) => (
              <div key={r}>
                <strong>{ROLE_LABELS[r].label}:</strong> <span className="muted">{ROLE_LABELS[r].detail}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2 style={{ marginTop: 0 }}>Invite someone</h2>
        {!isAdmin ? (
          <p className="small muted">Only an admin can invite people.</p>
        ) : full ? (
          <p className="small muted">A couple space has room for two people.</p>
        ) : (
          <form onSubmit={invite} className="stack">
            <div className="field">
              <label htmlFor="inv-email">Their email</label>
              <input id="inv-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
              <span className="hint">They must sign in with this exact, verified email to accept.</span>
            </div>
            {household.kind === 'family' && (
              <div className="field">
                <label htmlFor="inv-role">Role</label>
                <select id="inv-role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as HouseholdRole)}>
                  {(Object.keys(ROLE_LABELS) as HouseholdRole[]).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r].label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {error && <Alert kind="error">{error}</Alert>}
            <button type="submit" disabled={busy}>
              {busy ? 'Creating…' : 'Create invitation link'}
            </button>
          </form>
        )}
        {link && (
          <div style={{ marginTop: 12 }}>
            <Alert kind="ok">
              Share this private link with them — StashIt doesn&apos;t send emails on your behalf. It works once and expires in 7 days.
              <div className="row nowrap" style={{ marginTop: 6 }}>
                <input readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.target.select()} />
                <button
                  type="button"
                  className="small secondary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(link);
                      toast('Link copied', 'ok');
                    } catch {
                      toast('Copy failed — select the link and copy it manually.', 'error');
                    }
                  }}
                >
                  <Icon name="copy" size={16} /> Copy
                </button>
              </div>
            </Alert>
          </div>
        )}
        {invites.length > 0 && (
          <>
            <h3>Pending invitations</h3>
            <ul className="list">
              {invites.map((i) => (
                <li key={i.id} className="row between small" style={{ padding: '6px 0', gap: 8 }}>
                  <span className="truncate">
                    {i.email}
                    <span className="xs muted" style={{ display: 'block' }}>
                      {ROLE_LABELS[i.role].label} · expires {fmtDate(i.expires_at.slice(0, 10))}
                    </span>
                  </span>
                  {isAdmin && (
                    <button className="small ghost" onClick={() => act(() => rpc('revoke_household_invitation', { p_invitation_id: i.id }), 'Invitation withdrawn')}>
                      Withdraw
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <Modal
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        title={`Leave ${household.name}?`}
        footer={
          <div className="btn-row">
            <button className="danger" onClick={() => act(() => rpc('leave_household', { p_household: household.id }), 'You left the household').then(() => setConfirmLeave(false))}>
              Leave
            </button>
            <button className="secondary" onClick={() => setConfirmLeave(false)}>
              Stay
            </button>
          </div>
        }
      >
        <p>Members immediately stop seeing anything you shared. Shared expenses you were part of stay in the household&apos;s history so balances remain correct.</p>
      </Modal>
      <Modal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing ? memberName(removing) : ''}?`}
        footer={
          <div className="btn-row">
            <button className="danger" onClick={() => removing && act(() => rpc('remove_household_member', { p_household: household.id, p_user: removing }), 'Member removed').then(() => setRemoving(null))}>
              Remove
            </button>
            <button className="secondary" onClick={() => setRemoving(null)}>
              Cancel
            </button>
          </div>
        }
      >
        <p>They lose access straight away. Their own finances were never shared unless they chose to, and stay with them.</p>
      </Modal>
    </div>
  );
}

const SCOPES: { value: ShareScope; label: string; detail: string }[] = [
  { value: 'none', label: 'Nothing', detail: 'Only shared expenses you add together.' },
  { value: 'joint_only', label: 'Joint items only', detail: 'Transactions you mark as joint, plus shared expenses, joint goals and trips. (Default)' },
  { value: 'selected_categories', label: 'Selected categories', detail: 'Joint items plus your spending in the categories you pick.' },
  { value: 'all', label: 'All my spending', detail: 'Every expense you record. Income stays private unless you also turn it on below.' },
];

function Privacy({ household }: { household: Household }) {
  const { data, memberName, reload } = useFinance();
  const toast = useToast();
  const mine = data.sharing.find((s) => s.household_id === household.id && s.user_id === data.userId);
  const [draft, setDraft] = useState<SharingSettings | null>(mine ?? null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(mine ?? null), [mine]);
  const others = data.sharing.filter((s) => s.household_id === household.id && s.user_id !== data.userId);
  const dependent = myRole(household, data) === 'dependent';
  if (!draft) return <Alert kind="warn">Your sharing settings couldn&apos;t be loaded. Reload the page.</Alert>;

  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      await updateRow('sharing_settings', { household_id: household.id, user_id: data.userId }, { share_scope: draft.share_scope, category_ids: draft.share_scope === 'selected_categories' ? draft.category_ids : [], share_income: draft.share_income, share_goals: draft.share_goals, share_budget: draft.share_budget });
      toast('Sharing updated', 'ok');
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  }
  const cats = data.categories.filter((c) => c.kind === 'expense' && !c.parent_id && !c.archived);
  const scopeLabel = (s: ShareScope) => SCOPES.find((x) => x.value === s)?.label ?? s;

  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <section className="card stack">
        <h2 style={{ margin: 0 }}>What you share with {household.name}</h2>
        {dependent && <Alert>As a dependent, only joint items are ever shared from your account.</Alert>}
        <fieldset style={{ border: 0, padding: 0, margin: 0 }} disabled={dependent}>
          <legend className="sr-only">Spending you share</legend>
          {SCOPES.map((s) => (
            <label key={s.value} className="row nowrap" style={{ alignItems: 'flex-start', gap: 10, padding: '6px 0', fontWeight: 400 }}>
              <input type="radio" name="scope" checked={draft.share_scope === s.value} onChange={() => setDraft({ ...draft, share_scope: s.value })} style={{ marginTop: 4 }} />
              <span>
                <strong>{s.label}</strong>
                <span className="xs muted" style={{ display: 'block' }}>
                  {s.detail}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        {draft.share_scope === 'selected_categories' && (
          <div className="choices" role="group" aria-label="Categories to share">
            {cats.map((c) => {
              const on = draft.category_ids.includes(c.id);
              return (
                <button key={c.id} type="button" className="choice" aria-pressed={on} onClick={() => setDraft({ ...draft, category_ids: on ? draft.category_ids.filter((x) => x !== c.id) : [...draft.category_ids, c.id] })}>
                  {c.name}
                </button>
              );
            })}
          </div>
        )}
        <Toggle checked={draft.share_income} onChange={(v) => setDraft({ ...draft, share_income: v })} label="Share my income" disabled={dependent} />
        <Toggle checked={draft.share_goals} onChange={(v) => setDraft({ ...draft, share_goals: v })} label="Share my personal goals" hint="Joint goals are always visible to members." disabled={dependent} />
        <Toggle checked={draft.share_budget} onChange={(v) => setDraft({ ...draft, share_budget: v })} label="Share my category budgets" disabled={dependent} />
        <button onClick={save} disabled={busy || dependent}>
          {busy ? 'Saving…' : 'Save sharing settings'}
        </button>
        <p className="xs muted" style={{ margin: 0 }}>
          Enforced by the database (row-level security), not just hidden in the app. Changes are recorded in your account&apos;s audit log.
        </p>
      </section>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>What others share with you</h2>
        {others.length === 0 ? (
          <p className="small muted">No other members yet.</p>
        ) : (
          <ul className="list">
            {others.map((s) => (
              <li key={s.user_id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                <strong>{memberName(s.user_id)}</strong>
                <div className="xs muted">
                  {scopeLabel(s.share_scope)}
                  {s.share_scope === 'selected_categories' && ` (${s.category_ids.length})`}
                  {s.share_income && ' · income'}
                  {s.share_goals && ' · goals'}
                  {s.share_budget && ' · budgets'}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
