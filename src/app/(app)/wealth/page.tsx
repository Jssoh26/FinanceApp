'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, Drawer, EmptyState, Modal, PageHead, Progress, Segmented, StatCard, Toggle, useToast } from '@/components/ui';
import { CurrencySelect, MoneyInput } from '@/components/inputs';
import { Icon } from '@/components/Icon';
import { TrendBars } from '@/components/charts';
import { deleteRow, insertRow, updateRow, upsertRow } from '@/lib/data';
import { addMonths, monthLabel, monthOf } from '@/lib/dates';
import { liabilityToPlanInput, planDebts, type DebtStrategy } from '@/lib/planning';
import { ASSET_KINDS, LIABILITY_KINDS } from '@/lib/labels';
import type { Cents } from '@/lib/money';
import type { Asset, Liability } from '@/lib/types';

type Tab = 'overview' | 'debts';

export default function WealthPage() {
  const { data, today, fmt, fmtDate, currency, toDisplay, reload } = useFinance();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('overview');
  const [assetEdit, setAssetEdit] = useState<Asset | 'new' | null>(null);
  const [debtEdit, setDebtEdit] = useState<Liability | 'new' | null>(null);
  const [payFor, setPayFor] = useState<Liability | null>(null);

  const conv = (c: Cents, cur: string) => toDisplay(c, cur, today);
  const assetTotal = data.assets.reduce((n, a) => n + (conv(a.value, a.currency) ?? 0), 0);
  const debtTotal = data.liabilities.reduce((n, l) => n + (conv(l.balance, l.currency) ?? 0), 0);
  const unconverted = [...data.assets.map((a) => a.currency), ...data.liabilities.map((l) => l.currency)].filter((c) => conv(100, c) == null).length;
  const anyEstimate = data.assets.some((a) => a.is_estimate) || data.liabilities.some((l) => l.is_estimate);
  const net = assetTotal - debtTotal;
  const snaps = data.snapshots.filter((s) => s.currency === currency);
  const todaySnap = snaps.find((s) => s.snapshot_date === today);

  async function recordSnapshot() {
    try {
      await upsertRow('net_worth_snapshots', { snapshot_date: today, currency, assets: assetTotal, liabilities: debtTotal }, 'user_id,snapshot_date');
      toast('Net worth recorded for today', 'ok');
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    }
  }

  // Last snapshot of each month for the trend.
  const trend = useMemo(() => {
    const byMonth = new Map<string, { key: string; value: Cents }>();
    for (const s of snaps) byMonth.set(monthOf(s.snapshot_date), { key: monthOf(s.snapshot_date), value: s.assets - s.liabilities });
    return [...byMonth.values()].sort((a, b) => a.key.localeCompare(b.key)).slice(-12);
  }, [snaps]);

  return (
    <>
      <PageHead
        title="Net worth & debts"
        subtitle="What you own, what you owe, and a plan to pay it down."
        actions={
          <>
            <button className="secondary" onClick={() => setDebtEdit('new')}>
              <Icon name="landmark" size={18} /> Add debt
            </button>
            <button onClick={() => setAssetEdit('new')}>
              <Icon name="plus" size={18} /> Add asset
            </button>
          </>
        }
      />
      <div style={{ marginBottom: 12 }}>
        <Segmented<Tab>
          label="Section"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'debts', label: `Debt plan (${data.liabilities.filter((l) => l.balance > 0).length})` },
          ]}
        />
      </div>
      {unconverted > 0 && (
        <div style={{ marginBottom: 12 }}>
          <Alert kind="warn">
            {unconverted} {unconverted === 1 ? 'item uses' : 'items use'} a currency without a stored rate to {currency} and {unconverted === 1 ? 'is' : 'are'} left out of the totals. Add a rate in <a href="/settings/currency">Settings → Currency</a>.
          </Alert>
        </div>
      )}

      {tab === 'overview' ? (
        <>
          <div className="grid grid-3" style={{ marginBottom: 16 }}>
            <StatCard label="Net worth" icon="gauge" value={fmt(net)} tone={net < 0 ? 'bad' : undefined} estimate={anyEstimate} sub={anyEstimate ? 'Includes values you marked as estimates' : 'From the values you entered'} />
            <StatCard label="Assets" icon="trending-up" value={fmt(assetTotal)} sub={`${data.assets.length} items`} />
            <StatCard label="Debts" icon="landmark" value={fmt(debtTotal)} sub={`${data.liabilities.filter((l) => l.balance > 0).length} open`} tone={debtTotal > 0 ? 'warn' : undefined} />
          </div>

          <div className="grid grid-2" style={{ alignItems: 'start' }}>
            <section className="card">
              <div className="card-head">
                <h2>Assets</h2>
                <button className="small ghost" onClick={() => setAssetEdit('new')}>
                  <Icon name="plus" size={14} /> Add
                </button>
              </div>
              {data.assets.length === 0 ? (
                <p className="small muted">Add savings, investments, CPF or property values. You enter them — StashIt doesn&apos;t connect to your bank.</p>
              ) : (
                <ul className="list">
                  {data.assets.map((a) => {
                    const k = ASSET_KINDS.find((x) => x.value === a.kind) ?? ASSET_KINDS[ASSET_KINDS.length - 1];
                    return (
                      <li key={a.id}>
                        <button className="list-button" onClick={() => setAssetEdit(a)}>
                          <span className="cat-icon">
                            <Icon name={k.icon} size={18} />
                          </span>
                          <span style={{ flex: 1, minWidth: 0 }}>
                            <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>
                              {a.name}
                            </span>
                            <span className="xs muted">
                              {k.label} · as of {fmtDate(a.as_of)}
                            </span>
                          </span>
                          <span style={{ textAlign: 'right' }}>
                            <span className="tabular" style={{ display: 'block', fontWeight: 700 }}>
                              {fmt(a.value, a.currency)}
                            </span>
                            {a.is_estimate && <span className="badge estimate">estimate</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
            <section className="card">
              <div className="card-head">
                <h2>Debts</h2>
                <button className="small ghost" onClick={() => setDebtEdit('new')}>
                  <Icon name="plus" size={14} /> Add
                </button>
              </div>
              {data.liabilities.length === 0 ? (
                <p className="small muted">Credit cards, loans and buy-now-pay-later balances go here. Add them to get a payoff plan.</p>
              ) : (
                <ul className="list">
                  {data.liabilities.map((l) => (
                    <DebtRow key={l.id} l={l} onEdit={() => setDebtEdit(l)} onPay={() => setPayFor(l)} />
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="card" style={{ marginTop: 16 }}>
            <div className="card-head">
              <h2>Net worth over time</h2>
              <button className="small secondary" onClick={recordSnapshot} disabled={!data.assets.length && !data.liabilities.length}>
                <Icon name="calendar-check" size={14} /> {todaySnap ? "Update today's record" : "Record today's net worth"}
              </button>
            </div>
            {trend.length < 2 ? (
              <p className="small muted">Record your net worth now and again next month to see the trend. Snapshots save the totals only, in {currency}.</p>
            ) : (
              <TrendBars points={trend} fmt={(c) => fmt(c, currency, { compact: true })} label="Net worth" xFmt={(k) => monthLabel(k).slice(0, 3)} />
            )}
            {trend.length >= 2 && (
              <p className="xs muted" style={{ marginBottom: 0 }}>
                Last recorded value in each month. {trend.length < 12 && `Showing ${trend.length} months since ${monthLabel(trend[0].key)}.`}
              </p>
            )}
          </section>
        </>
      ) : (
        <DebtPlanner onAdd={() => setDebtEdit('new')} />
      )}

      <AssetDrawer open={assetEdit !== null} asset={assetEdit === 'new' ? null : assetEdit} onClose={() => setAssetEdit(null)} />
      <DebtDrawer open={debtEdit !== null} debt={debtEdit === 'new' ? null : debtEdit} onClose={() => setDebtEdit(null)} />
      <PaymentModal debt={payFor} onClose={() => setPayFor(null)} />
    </>
  );
}

function DebtRow({ l, onEdit, onPay }: { l: Liability; onEdit: () => void; onPay: () => void }) {
  const { fmt } = useFinance();
  const k = LIABILITY_KINDS.find((x) => x.value === l.kind) ?? LIABILITY_KINDS[LIABILITY_KINDS.length - 1];
  const paidPct = l.original_balance && l.original_balance > 0 ? 1 - l.balance / l.original_balance : null;
  return (
    <li style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
      <div className="row nowrap" style={{ gap: 10 }}>
        <span className="cat-icon">
          <Icon name={k.icon} size={18} />
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>
            {l.name}
          </span>
          <span className="xs muted">
            {k.label}
            {l.interest_rate != null && ` · ${l.interest_rate}% a year`}
            {l.min_payment != null && ` · min ${fmt(l.min_payment, l.currency)}`}
          </span>
        </span>
        <span style={{ textAlign: 'right' }}>
          <span className="tabular" style={{ display: 'block', fontWeight: 700 }}>
            {fmt(l.balance, l.currency)}
          </span>
          {l.is_estimate && <span className="badge estimate">estimate</span>}
        </span>
      </div>
      {paidPct != null && (
        <div style={{ marginTop: 6 }}>
          <Progress value={Math.max(0, paidPct * 100)} max={100} label={`${l.name} paid off`} thin />
          <span className="xs muted">{Math.round(Math.max(0, paidPct) * 100)}% paid off</span>
        </div>
      )}
      <div className="btn-row" style={{ marginTop: 6 }}>
        {l.balance > 0 && (
          <button className="small secondary" onClick={onPay}>
            Record payment
          </button>
        )}
        <button className="small ghost" onClick={onEdit}>
          <Icon name="pencil" size={14} /> Edit
        </button>
      </div>
    </li>
  );
}

function DebtPlanner({ onAdd }: { onAdd: () => void }) {
  const { data, today, fmt, currency, toDisplay } = useFinance();
  const [extra, setExtra] = useState<Cents | null>(10000);
  const open = data.liabilities.filter((l) => l.balance > 0);
  const inputs = open
    .map((l) => {
      const bal = toDisplay(l.balance, l.currency, today);
      const min = l.min_payment != null ? toDisplay(l.min_payment, l.currency, today) : null;
      if (bal == null) return null;
      const base = liabilityToPlanInput({ ...l, balance: bal, min_payment: min });
      return { ...base, assumedMin: l.min_payment == null, assumedRate: l.interest_rate == null };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const plans = useMemo(() => {
    const out = {} as Record<DebtStrategy, ReturnType<typeof planDebts>>;
    for (const s of ['minimum', 'snowball', 'avalanche'] as DebtStrategy[]) out[s] = planDebts(inputs, extra ?? 0, s);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(inputs), extra]);

  if (!open.length)
    return (
      <div className="card">
        <EmptyState title="No open debts" body="Add a credit card or loan balance to compare payoff strategies." mood="cheer" action={<button onClick={onAdd}>Add a debt</button>} />
      </div>
    );

  const dateAfter = (months: number) => monthLabel(addMonths(monthOf(today), months));
  const best = plans.avalanche.feasible && plans.snowball.feasible ? (plans.avalanche.totalInterest <= plans.snowball.totalInterest ? 'avalanche' : 'snowball') : null;
  const totalMin = inputs.reduce((n, d) => n + d.minPayment, 0);

  return (
    <>
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="field" style={{ maxWidth: 360 }}>
          <label htmlFor="extra">Extra you can pay each month, on top of minimums ({currency})</label>
          <MoneyInput id="extra" value={extra} onChange={setExtra} />
          <span className="hint">Minimum payments add up to {fmt(totalMin)} a month.</span>
        </div>
        {inputs.some((d) => d.assumedMin || d.assumedRate) && (
          <Alert kind="warn">
            Some debts have no {inputs.some((d) => d.assumedRate) ? 'interest rate' : ''}
            {inputs.some((d) => d.assumedRate) && inputs.some((d) => d.assumedMin) ? ' or ' : ''}
            {inputs.some((d) => d.assumedMin) ? 'minimum payment' : ''}. The plan assumes 0% interest and a minimum of 3% of the balance (at least {fmt(2500)}) for those — add the real figures for an accurate plan.
          </Alert>
        )}
      </section>
      <div className="grid grid-3">
        {(
          [
            ['avalanche', 'Avalanche', 'Highest interest first. Usually the least interest paid.'],
            ['snowball', 'Snowball', 'Smallest balance first. Quick wins keep you going.'],
            ['minimum', 'Minimums only', 'For comparison: only the minimum on each debt.'],
          ] as [DebtStrategy, string, string][]
        ).map(([key, title, blurb]) => {
          const p = plans[key];
          return (
            <section key={key} className={`card${best === key ? ' tint' : ''}`}>
              <div className="row between">
                <h3 style={{ margin: 0 }}>{title}</h3>
                {best === key && <span className="badge primary">Least interest</span>}
              </div>
              <p className="xs muted">{blurb}</p>
              {p.feasible ? (
                <>
                  <div className="hero-figure" style={{ fontSize: '1.4rem' }}>
                    {p.months} {p.months === 1 ? 'month' : 'months'}
                  </div>
                  <div className="small muted">Debt-free around {dateAfter(p.months)}</div>
                  <div className="small" style={{ marginTop: 6 }}>
                    Interest: <strong>{fmt(p.totalInterest)}</strong>
                  </div>
                  <ol className="small" style={{ paddingLeft: 18, margin: '8px 0 0' }}>
                    {p.order.map((o) => (
                      <li key={o.id}>
                        {o.name} <span className="muted">— month {o.paidOffMonth}</span>
                      </li>
                    ))}
                  </ol>
                </>
              ) : (
                <Alert kind="error">{p.reason}</Alert>
              )}
            </section>
          );
        })}
      </div>
      <p className="xs muted" style={{ marginTop: 12 }}>
        Estimates: interest is applied monthly at each debt&apos;s yearly rate ÷ 12, and payments are assumed on time. Real statements (fees, rate changes, compounding rules) will differ. Not financial advice.
      </p>
    </>
  );
}

function PaymentModal({ debt, onClose }: { debt: Liability | null; onClose: () => void }) {
  const { today, fmt, reload } = useFinance();
  const toast = useToast();
  const [amount, setAmount] = useState<Cents | null>(null);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!debt) return;
    setAmount(debt.min_payment);
    setDate(today);
    setNote('');
    setError(null);
  }, [debt, today]);
  if (!debt) return null;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!debt) return;
    if (!amount || amount <= 0) return setError('Enter an amount above zero.');
    setBusy(true);
    try {
      await insertRow('liability_payments', { liability_id: debt.id, paid_on: date, amount, note: note.trim() || null });
      toast(amount >= debt.balance ? `${debt.name} is paid off!` : `Payment recorded. ${fmt(Math.max(0, debt.balance - amount), debt.currency)} to go.`, 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={!!debt} onClose={onClose} title={`Payment to ${debt.name}`}>
      <form onSubmit={save} className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          Lowers the balance you track here. To count it in your cash flow, the repayment should also appear as a &ldquo;Debt repayment&rdquo; transaction (imports detect most card payments).
        </p>
        <div className="field-row">
          <div className="field">
            <label htmlFor="p-amt">Amount ({debt.currency})</label>
            <MoneyInput id="p-amt" value={amount} onChange={setAmount} />
          </div>
          <div className="field">
            <label htmlFor="p-date">Date</label>
            <input id="p-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="p-note">
            Note <span className="hint">optional</span>
          </label>
          <input id="p-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="btn-row">
          <button type="submit" disabled={busy}>
            Record payment
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AssetDrawer({ open, asset, onClose }: { open: boolean; asset: Asset | null; onClose: () => void }) {
  const { today, currency: mainCurrency, reload } = useFinance();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Asset['kind']>('savings');
  const [value, setValue] = useState<Cents | null>(null);
  const [cur, setCur] = useState(mainCurrency);
  const [estimate, setEstimate] = useState(false);
  const [asOf, setAsOf] = useState(today);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(asset?.name ?? '');
    setKind(asset?.kind ?? 'savings');
    setValue(asset?.value ?? null);
    setCur(asset?.currency ?? mainCurrency);
    setEstimate(asset?.is_estimate ?? false);
    setAsOf(asset?.as_of ?? today);
    setNotes(asset?.notes ?? '');
    setError(null);
  }, [open, asset, mainCurrency, today]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError('Give it a name.');
    if (value == null || value < 0) return setError('Enter the current value.');
    setBusy(true);
    const row = { name: name.trim().slice(0, 60), kind, value, currency: cur, is_estimate: estimate, as_of: asOf, notes: notes.trim() || null };
    try {
      if (asset) await updateRow('assets', { id: asset.id }, row);
      else await insertRow('assets', row);
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!asset) return;
    setBusy(true);
    try {
      await deleteRow('assets', { id: asset.id });
      toast('Removed', 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={asset ? 'Edit asset' : 'Add an asset'}
      footer={
        <div className="btn-row" style={{ width: '100%' }}>
          <button type="submit" form="asset-form" disabled={busy}>
            Save
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          {asset && (
            <button type="button" className="ghost danger" style={{ marginLeft: 'auto' }} onClick={remove} disabled={busy}>
              <Icon name="trash" size={16} /> Delete
            </button>
          )}
        </div>
      }
    >
      <form id="asset-form" onSubmit={save} className="stack">
        <div className="field">
          <label htmlFor="a-kind">Type</label>
          <select id="a-kind" value={kind} onChange={(e) => setKind(e.target.value as Asset['kind'])}>
            {ASSET_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="a-name">Name</label>
          <input id="a-name" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="a-val">Current value</label>
            <MoneyInput id="a-val" value={value} onChange={setValue} />
          </div>
          <div className="field">
            <label htmlFor="a-cur">Currency</label>
            <CurrencySelect id="a-cur" value={cur} onChange={setCur} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="a-asof">Value as of</label>
          <input id="a-asof" type="date" value={asOf} max={today} onChange={(e) => setAsOf(e.target.value)} />
        </div>
        <Toggle checked={estimate} onChange={setEstimate} label="This is an estimate" hint="e.g. a property or car valuation. Estimates are labelled wherever they're counted." />
        <div className="field">
          <label htmlFor="a-notes">
            Notes <span className="hint">optional</span>
          </label>
          <textarea id="a-notes" rows={2} maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
      </form>
    </Drawer>
  );
}

function DebtDrawer({ open, debt, onClose }: { open: boolean; debt: Liability | null; onClose: () => void }) {
  const { currency: mainCurrency, reload } = useFinance();
  const toast = useToast();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Liability['kind']>('credit_card');
  const [balance, setBalance] = useState<Cents | null>(null);
  const [original, setOriginal] = useState<Cents | null>(null);
  const [cur, setCur] = useState(mainCurrency);
  const [rate, setRate] = useState('');
  const [min, setMin] = useState<Cents | null>(null);
  const [dueDay, setDueDay] = useState('');
  const [estimate, setEstimate] = useState(true);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(debt?.name ?? '');
    setKind(debt?.kind ?? 'credit_card');
    setBalance(debt?.balance ?? null);
    setOriginal(debt?.original_balance ?? null);
    setCur(debt?.currency ?? mainCurrency);
    setRate(debt?.interest_rate != null ? String(debt.interest_rate) : '');
    setMin(debt?.min_payment ?? null);
    setDueDay(debt?.due_day != null ? String(debt.due_day) : '');
    setEstimate(debt?.is_estimate ?? true);
    setNotes(debt?.notes ?? '');
    setError(null);
  }, [open, debt, mainCurrency]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError('Give it a name.');
    if (balance == null || balance < 0) return setError('Enter the current balance.');
    const r = rate.trim() === '' ? null : Number(rate);
    if (r != null && (!Number.isFinite(r) || r < 0 || r > 100)) return setError('Interest rate must be between 0 and 100%.');
    const d = dueDay.trim() === '' ? null : Number(dueDay);
    if (d != null && (!Number.isInteger(d) || d < 1 || d > 31)) return setError('Due day must be 1–31.');
    setBusy(true);
    const row = { name: name.trim().slice(0, 60), kind, balance, original_balance: original ?? (debt ? debt.original_balance : balance), currency: cur, interest_rate: r, min_payment: min, due_day: d, is_estimate: estimate, notes: notes.trim() || null };
    try {
      if (debt) await updateRow('liabilities', { id: debt.id }, row);
      else await insertRow('liabilities', row);
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!debt) return;
    setBusy(true);
    try {
      await deleteRow('liabilities', { id: debt.id });
      toast('Removed', 'ok');
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={debt ? 'Edit debt' : 'Add a debt'}
      footer={
        <div className="btn-row" style={{ width: '100%' }}>
          <button type="submit" form="debt-form" disabled={busy}>
            Save
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          {debt && (
            <button type="button" className="ghost danger" style={{ marginLeft: 'auto' }} onClick={remove} disabled={busy}>
              <Icon name="trash" size={16} /> Delete
            </button>
          )}
        </div>
      }
    >
      <form id="debt-form" onSubmit={save} className="stack">
        <div className="field">
          <label htmlFor="d-kind">Type</label>
          <select id="d-kind" value={kind} onChange={(e) => setKind(e.target.value as Liability['kind'])}>
            {LIABILITY_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="d-name">Name</label>
          <input id="d-name" maxLength={60} required value={name} placeholder="e.g. Visa card" onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="d-bal">Balance owed now</label>
            <MoneyInput id="d-bal" value={balance} onChange={setBalance} />
          </div>
          <div className="field">
            <label htmlFor="d-cur">Currency</label>
            <CurrencySelect id="d-cur" value={cur} onChange={setCur} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="d-orig">
            Original amount <span className="hint">optional — shows progress</span>
          </label>
          <MoneyInput id="d-orig" value={original} onChange={setOriginal} />
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="d-rate">Interest rate (% a year)</label>
            <input id="d-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 26.9" />
          </div>
          <div className="field">
            <label htmlFor="d-min">Minimum monthly payment</label>
            <MoneyInput id="d-min" value={min} onChange={setMin} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="d-due">
            Due day of month <span className="hint">optional</span>
          </label>
          <input id="d-due" inputMode="numeric" value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
        </div>
        <Toggle checked={estimate} onChange={setEstimate} label="Balance is an estimate" hint="Turn off once it matches your latest statement." />
        <div className="field">
          <label htmlFor="d-notes">
            Notes <span className="hint">optional</span>
          </label>
          <textarea id="d-notes" rows={2} maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {error && <Alert kind="error">{error}</Alert>}
      </form>
    </Drawer>
  );
}
