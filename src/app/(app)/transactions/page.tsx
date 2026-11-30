'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { CategorySelect, MonthSelect } from '@/components/inputs';
import { currentMonthSG, monthLabel, monthOf } from '@/lib/dates';
import { deleteTransaction, updateTransaction } from '@/lib/data';
import { formatSGD } from '@/lib/money';
import { categorySpendForMonth, isTransactionCounted, monthsWithData } from '@/lib/summary';
import { TXN_KINDS, type Transaction, type TxnKind } from '@/lib/types';

function TransactionsInner() {
  const { data, finance, reload, month, setMonth } = useFinance();
  const params = useSearchParams();
  const [onlyReview, setOnlyReview] = useState(params.get('review') === '1');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const months = useMemo(() => [currentMonthSG(), ...monthsWithData(finance)], [finance]);
  const spend = useMemo(() => categorySpendForMonth(month, finance), [month, finance]);
  const rows = data.transactions
    .filter((t) => monthOf(t.txn_date) === month && (!onlyReview || t.needs_review))
    .sort((a, b) => a.txn_date.localeCompare(b.txn_date));

  async function patch(t: Transaction, p: Parameters<typeof updateTransaction>[1]) {
    setBusy(t.id);
    setError(null);
    try {
      const next = { ...p };
      if (next.kind && (next.kind === 'expense' || next.kind === 'refund') && !t.category_id) {
        next.category_id = data.categories.find((c) => c.name === 'Other')?.id ?? null;
      }
      await updateTransaction(t.id, next);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  async function remove(t: Transaction) {
    if (!window.confirm('Delete this transaction?')) return;
    setBusy(t.id);
    try {
      await deleteTransaction(t.id);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Transactions</h1>
          <p className="muted" style={{ margin: 0 }}>
            Saved rows from imported statements. Change the type or category any time; totals update everywhere.
          </p>
        </div>
        <MonthSelect months={months} value={month} onChange={setMonth} />
      </div>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <div className="card">
        <label className="checkbox" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={onlyReview} onChange={(e) => setOnlyReview(e.target.checked)} />
          Only rows that need review
        </label>
        {rows.length === 0 ? (
          <p className="muted">No {onlyReview ? 'rows needing review' : 'transactions'} in {monthLabel(month)}.</p>
        ) : (
          <div className="table-wrap">
            <table className="review-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th className="num">Amount</th>
                  <th>Type</th>
                  <th>Category</th>
                  <th>Counted</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const counted = isTransactionCounted(t, spend);
                  return (
                    <tr key={t.id} className={t.needs_review ? 'flagged' : ''}>
                      <td style={{ whiteSpace: 'nowrap' }}>{t.txn_date}</td>
                      <td>
                        {t.description}
                        {t.note && <div className="small muted">{t.note}</div>}
                      </td>
                      <td className="num">
                        {t.direction === 'credit' ? '+' : '−'}
                        {formatSGD(t.amount)}
                      </td>
                      <td>
                        <select aria-label="Type" value={t.kind} disabled={busy === t.id} onChange={(e) => patch(t, { kind: e.target.value as TxnKind, needs_review: false })}>
                          {TXN_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {k[0].toUpperCase() + k.slice(1)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <CategorySelect
                          ariaLabel="Category"
                          categories={data.categories}
                          value={t.category_id}
                          disabled={busy === t.id || t.kind === 'income' || t.kind === 'transfer'}
                          allowNone="—"
                          onChange={(id) => patch(t, { category_id: id, needs_review: false })}
                        />
                      </td>
                      <td className="small">{counted.counted ? <span className="badge good">{counted.why}</span> : <span className="muted">{counted.why}</span>}</td>
                      <td>
                        <div className="row" style={{ flexWrap: 'nowrap' }}>
                          {t.needs_review && (
                            <button className="small secondary" disabled={busy === t.id} onClick={() => patch(t, { needs_review: false })}>
                              Looks right
                            </button>
                          )}
                          <button className="small secondary" disabled={busy === t.id} onClick={() => remove(t)} aria-label="Delete transaction">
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

export default function TransactionsPage() {
  return (
    <Suspense>
      <TransactionsInner />
    </Suspense>
  );
}
