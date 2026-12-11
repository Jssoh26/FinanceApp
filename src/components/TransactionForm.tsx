'use client';

import { useEffect, useState } from 'react';
import { useFinance } from './FinanceProvider';
import { CategoryPicker, defaultCategoryFor, kindFilter, MoneyInput } from './inputs';
import { Alert, Drawer, useToast } from './ui';
import { createTransaction, deleteTransaction, updateTransaction } from '@/lib/data';
import { currencies } from '@/lib/locale';
import { KIND_LABELS, TXN_KINDS, type Transaction, type TxnKind } from '@/lib/types';
import type { Cents } from '@/lib/money';

const PAYMENT_METHODS = ['Card', 'Cash', 'PayNow', 'Bank transfer', 'E-wallet', 'GIRO', 'Other'];

/** Add or edit one transaction. Saved rows keep their own currency; totals convert for display. */
export function TransactionDrawer({ open, onClose, txn, defaults }: { open: boolean; onClose: () => void; txn?: Transaction | null; defaults?: Partial<Transaction> }) {
  const { data, reload, today, currency: mainCurrency } = useFinance();
  const toast = useToast();
  const [date, setDate] = useState(today);
  const [description, setDescription] = useState('');
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState<Cents | null>(null);
  const [currency, setCurrency] = useState(mainCurrency);
  const [kind, setKind] = useState<TxnKind>('expense');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [accountId, setAccountId] = useState('');
  const [tripId, setTripId] = useState('');
  const [householdId, setHouseholdId] = useState('');
  const [method, setMethod] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const t = { ...(defaults ?? {}), ...(txn ?? {}) } as Partial<Transaction>;
    setDate(t.txn_date ?? today);
    setDescription(t.description ?? '');
    setMerchant(t.merchant ?? '');
    setAmount(t.amount ?? null);
    setCurrency(t.currency ?? mainCurrency);
    const k = t.kind ?? 'expense';
    setKind(k);
    setCategoryId(t.category_id !== undefined ? t.category_id : defaultCategoryFor(k, data.categories));
    setAccountId(t.account_id ?? '');
    setTripId(t.trip_id ?? '');
    setHouseholdId(t.household_id ?? '');
    setMethod(t.payment_method ?? '');
    setNote(t.note ?? '');
    setError(null);
  }, [open, txn, defaults, today, mainCurrency, data.categories]);

  const writableHouseholds = data.households.filter((h) => data.members.some((m) => m.household_id === h.id && m.user_id === data.userId && (m.role === 'admin' || m.role === 'adult')));

  function changeKind(k: TxnKind) {
    setKind(k);
    const want = kindFilter(k);
    const cur = data.categories.find((c) => c.id === categoryId);
    if (!want) setCategoryId(null);
    else if (!cur || cur.kind !== want) setCategoryId(defaultCategoryFor(k, data.categories));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Enter a valid date.');
    if (amount == null || amount <= 0) return setError('Enter an amount above zero.');
    const desc = description.trim() || merchant.trim();
    if (!desc) return setError('Enter a description or merchant.');
    if ((kind === 'expense' || kind === 'refund') && !categoryId) return setError('Choose a category.');
    setBusy(true);
    try {
      const fields = {
        txn_date: date,
        description: desc.slice(0, 300),
        merchant: merchant.trim() ? merchant.trim().slice(0, 120) : null,
        amount,
        currency,
        kind,
        category_id: kind === 'transfer' ? null : categoryId,
        note: note.trim() ? note.trim().slice(0, 500) : null,
        payment_method: method || null,
        account_id: accountId || null,
        trip_id: tripId || null,
        household_id: householdId || null,
      };
      if (txn) {
        const direction = txn.source === 'manual' ? (kind === 'income' || kind === 'refund' ? 'credit' : 'debit') : txn.direction;
        await updateTransaction(txn.id, { ...fields, direction, needs_review: false });
      } else {
        await createTransaction(fields);
      }
      await reload();
      toast(txn ? 'Transaction updated.' : 'Transaction added.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!txn || !window.confirm('Delete this transaction? This cannot be undone.')) return;
    setBusy(true);
    try {
      await deleteTransaction(txn.id);
      await reload();
      toast('Transaction deleted.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  }

  const imported = txn && txn.source !== 'manual';
  return (
    <Drawer open={open} onClose={onClose} title={txn ? 'Edit transaction' : 'Quick add'}>
      <form onSubmit={save} noValidate>
        <div className="field">
          <label htmlFor="tx-kind">Type</label>
          <select id="tx-kind" value={kind} onChange={(e) => changeKind(e.target.value as TxnKind)}>
            {TXN_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
          {(kind === 'transfer' || kind === 'savings' || kind === 'debt_payment') && <p className="hint">Not counted as spending.</p>}
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="tx-amount">Amount</label>
            <MoneyInput id="tx-amount" value={amount} onChange={setAmount} allowEmpty={false} />
          </div>
          <div className="field">
            <label htmlFor="tx-cur">Currency</label>
            <select id="tx-cur" value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={!!imported}>
              {currencies().map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="tx-date">Date</label>
          <input id="tx-date" type="date" value={date} max="2100-12-31" onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="tx-merchant">Merchant</label>
          <input id="tx-merchant" value={merchant} maxLength={120} onChange={(e) => setMerchant(e.target.value)} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="tx-desc">Description</label>
          <input id="tx-desc" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} autoComplete="off" />
        </div>
        {kind !== 'transfer' && (
          <div className="field">
            <label htmlFor="tx-cat">Category</label>
            <CategoryPicker id="tx-cat" categories={data.categories} kind={kind} value={categoryId} onChange={setCategoryId} />
          </div>
        )}
        <div className="field-row">
          <div className="field">
            <label htmlFor="tx-method">Paid with</label>
            <select id="tx-method" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">—</option>
              {[...new Set([...PAYMENT_METHODS, ...(method ? [method] : [])])].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          {data.accounts.length > 0 && (
            <div className="field">
              <label htmlFor="tx-acct">Account</label>
              <select id="tx-acct" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">—</option>
                {data.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        {data.trips.length > 0 && (
          <div className="field">
            <label htmlFor="tx-trip">Trip or occasion</label>
            <select id="tx-trip" value={tripId} onChange={(e) => setTripId(e.target.value)}>
              <option value="">None</option>
              {data.trips
                .filter((t) => t.status !== 'cancelled' || t.id === tripId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </div>
        )}
        {writableHouseholds.length > 0 && (
          <div className="field">
            <label htmlFor="tx-joint">Joint expense?</label>
            <select id="tx-joint" value={householdId} onChange={(e) => setHouseholdId(e.target.value)}>
              <option value="">No — private to me</option>
              {writableHouseholds.map((h) => (
                <option key={h.id} value={h.id}>
                  Yes — visible to {h.name}
                </option>
              ))}
            </select>
            <span className="hint">Joint transactions are visible to that household&apos;s members. To split the cost, add it under Together.</span>
          </div>
        )}
        <div className="field">
          <label htmlFor="tx-note">Note</label>
          <textarea id="tx-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </div>
        {imported && <p className="hint">Imported from a statement{txn?.source === 'receipt' ? ' / receipt' : ''}. Currency stays as read from the source.</p>}
        {error && <Alert kind="error">{error}</Alert>}
        <div className="btn-row" style={{ marginTop: 12 }}>
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : txn ? 'Save changes' : 'Add transaction'}
          </button>
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {txn && (
            <button type="button" className="ghost" onClick={remove} disabled={busy} style={{ color: 'var(--bad)', marginLeft: 'auto' }}>
              Delete
            </button>
          )}
        </div>
      </form>
    </Drawer>
  );
}
