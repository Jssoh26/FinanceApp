'use client';

import { useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { CategoryChip, CategoryPicker, MoneyInput } from '@/components/inputs';
import { SourceChoice } from '@/components/SourceChoice';
import { isMonthKey, monthLabel, monthOf } from '@/lib/dates';
import { deleteManualEntry, saveManualEntry } from '@/lib/data';
import type { Cents } from '@/lib/money';
import { categorySpendForMonth } from '@/lib/summary';
import type { ManualEntry } from '@/lib/types';

export default function ManualPage() {
  const { data, finance, reload, today, fmt, currency } = useFinance();
  const formatSGD = (c: Cents) => fmt(c);
  const [editing, setEditing] = useState<ManualEntry | null>(null);
  const [month, setMonth] = useState(monthOf(today));
  const [categoryId, setCategoryId] = useState<string | null>(data.categories.find((c) => c.kind === 'expense' && !c.archived)?.id ?? null);
  const [amount, setAmount] = useState<Cents | null>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const cats = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);
  const entries = [...data.manualEntries].sort((a, b) => b.month.localeCompare(a.month) || (cats.get(a.category_id)?.sort_order ?? 0) - (cats.get(b.category_id)?.sort_order ?? 0));

  function startEdit(e: ManualEntry) {
    setEditing(e);
    setMonth(e.month);
    setCategoryId(e.category_id);
    setAmount(e.amount);
    setNote(e.note ?? '');
    setMsg(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function reset() {
    setEditing(null);
    setAmount(null);
    setNote('');
  }

  async function onSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    setMsg(null);
    if (!isMonthKey(month)) return setMsg({ kind: 'error', text: 'Choose a month.' });
    if (!categoryId) return setMsg({ kind: 'error', text: 'Choose a category.' });
    if (amount == null || amount < 0) return setMsg({ kind: 'error', text: 'Enter the amount spent (0 or more).' });
    setBusy(true);
    try {
      await saveManualEntry({ id: editing?.id, month, category_id: categoryId, amount, note: note.trim() || null });
      await reload();
      setMsg({ kind: 'ok', text: editing ? 'Entry updated.' : `Saved ${formatSGD(amount)} for ${cats.get(categoryId)?.name} in ${monthLabel(month)}.` });
      reset();
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(e: ManualEntry) {
    if (!window.confirm(`Delete the ${cats.get(e.category_id)?.name} total for ${monthLabel(e.month)}?`)) return;
    try {
      await deleteManualEntry(e.id);
      if (editing?.id === e.id) reset();
      await reload();
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Could not delete.' });
    }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Manual entry</h1>
          <p className="muted" style={{ margin: 0 }}>
            Type in how much you spent in a category for a whole month — useful for cash, other banks, or months without a statement.
          </p>
        </div>
      </div>

      <form className="card" onSubmit={onSubmit}>
        <h2>{editing ? 'Edit monthly total' : 'Add a monthly total'}</h2>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}>
          <div className="field">
            <label htmlFor="month">Month</label>
            <input id="month" type="month" required value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="category">Category</label>
            <CategoryPicker id="category" categories={data.categories} kind="expense" value={categoryId} onChange={setCategoryId} />
          </div>
          <div className="field">
            <label htmlFor="amount">Amount spent ({currency})</label>
            <MoneyInput id="amount" value={amount} onChange={setAmount} allowEmpty={false} />
          </div>
          <div className="field">
            <label htmlFor="note">
              Note <span className="hint">optional</span>
            </label>
            <input id="note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        {msg && (
          <p className={`alert ${msg.kind}`} role={msg.kind === 'error' ? 'alert' : 'status'}>
            {msg.text}
          </p>
        )}
        <div className="row">
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Update' : 'Save'}
          </button>
          {editing && (
            <button type="button" className="secondary" onClick={reset}>
              Cancel edit
            </button>
          )}
        </div>
      </form>

      <div className="card">
        <h2>Saved monthly totals</h2>
        {entries.length === 0 ? (
          <p className="muted">No manual totals yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Category</th>
                  <th className="num">Amount</th>
                  <th>Note</th>
                  <th>Counts in totals</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => {
                  const cat = cats.get(e.category_id);
                  const spend = categorySpendForMonth(e.month, finance).get(e.category_id);
                  return (
                    <tr key={e.id}>
                      <td>{monthLabel(e.month)}</td>
                      <td>{cat && <CategoryChip name={cat.name} color={cat.color} />}</td>
                      <td className="num">{formatSGD(e.amount)}</td>
                      <td>{e.note}</td>
                      <td>
                        {spend?.overlap ? (
                          <SourceChoice month={e.month} categoryId={e.category_id} spend={spend} />
                        ) : (
                          <span className="badge good">Yes</span>
                        )}
                      </td>
                      <td>
                        <div className="row" style={{ flexWrap: 'nowrap' }}>
                          <button className="small secondary" onClick={() => startEdit(e)}>
                            Edit
                          </button>
                          <button className="small secondary" onClick={() => onDelete(e)}>
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
