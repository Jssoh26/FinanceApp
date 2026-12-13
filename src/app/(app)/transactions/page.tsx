'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { TransactionDrawer } from '@/components/TransactionForm';
import { Alert, EmptyState, PageHead } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { orderedCategories } from '@/components/inputs';
import { addMonths, monthLabel, monthOf } from '@/lib/dates';
import { updateTransaction } from '@/lib/data';
import { categorySpendForMonth, isTransactionCounted, monthsWithData } from '@/lib/summary';
import { merchantLabel } from '@/lib/analytics';
import { KIND_LABELS, TXN_KINDS, type Transaction, type TxnKind } from '@/lib/types';

const PAGE = 50;

function TransactionsInner() {
  const f = useFinance();
  const { data, finance, reload, month, setMonth, fmt, fmtDate, catById, today, currency } = f;
  const params = useSearchParams();
  const router = useRouter();
  const [scope, setScope] = useState<'month' | 'all'>('month');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'' | TxnKind>('');
  const [cat, setCat] = useState('');
  const [onlyReview, setOnlyReview] = useState(params.get('review') === '1');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [adding, setAdding] = useState(params.get('add') === '1');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (params.get('add') === '1') setAdding(true);
  }, [params]);

  const months = useMemo(() => [monthOf(today), ...monthsWithData(finance)], [finance, today]);
  const spendByMonth = useMemo(() => new Map<string, ReturnType<typeof categorySpendForMonth>>(), [finance]); // eslint-disable-line react-hooks/exhaustive-deps
  const spendFor = (m: string) => {
    let s = spendByMonth.get(m);
    if (!s) {
      s = categorySpendForMonth(m, finance);
      spendByMonth.set(m, s);
    }
    return s;
  };

  const q = query.trim().toLowerCase();
  const rows = useMemo(
    () =>
      data.transactions
        .filter(
          (t) =>
            (scope === 'all' || monthOf(t.txn_date) === month) &&
            (!onlyReview || t.needs_review) &&
            (!kind || t.kind === kind) &&
            (!cat || t.category_id === cat || catById.get(t.category_id ?? '')?.parent_id === cat) &&
            (!q || `${t.description} ${t.merchant ?? ''} ${t.note ?? ''}`.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.txn_date.localeCompare(a.txn_date) || b.created_at.localeCompare(a.created_at)),
    [data.transactions, scope, month, onlyReview, kind, cat, q, catById],
  );
  useEffect(() => setPage(0), [scope, month, onlyReview, kind, cat, q]);
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
  const converted = new Map(finance.transactions.map((t) => [t.id, t]));
  const totalOut = rows.reduce((n, t) => n + (t.kind === 'expense' ? (converted.get(t.id)?.amount ?? 0) : t.kind === 'refund' ? -(converted.get(t.id)?.amount ?? 0) : 0), 0);
  const reviewCount = data.transactions.filter((t) => t.needs_review).length;

  async function markOk(t: Transaction) {
    setError(null);
    try {
      await updateTransaction(t.id, { needs_review: false });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  const closeAdd = () => {
    setAdding(false);
    if (params.get('add')) router.replace('/transactions');
  };

  return (
    <div className="stack">
      <PageHead
        title="Transactions"
        subtitle="Everything you've imported, scanned or added. Tap a row to edit; totals update everywhere."
        actions={
          <button onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} /> Quick add
          </button>
        }
      />
      {error && <Alert kind="error">{error}</Alert>}
      {reviewCount > 0 && !onlyReview && (
        <Alert kind="info">
          {reviewCount} transaction{reviewCount === 1 ? '' : 's'} need a quick check.{' '}
          <button className="link" onClick={() => setOnlyReview(true)}>
            Show them
          </button>
        </Alert>
      )}
      {f.missingCurrencies.length > 0 && (
        <Alert kind="warn">
          {f.unconvertedCount} transaction(s) in {f.missingCurrencies.join(', ')} have no exchange rate to {currency} yet, so they are left out of totals.{' '}
          <Link href="/settings/currency">Add a rate</Link>
        </Alert>
      )}

      <div className="card">
        {/* 300px columns: wide enough for the period + month pair on one line, so it never wraps
            and stretches the other filters in its row. */}
        <div className="grid" style={{ gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))' }}>
          <div className="input-group" style={{ gridColumn: '1 / -1' }}>
            <input type="search" placeholder="Search description, merchant or note" aria-label="Search transactions" value={query} onChange={(e) => setQuery(e.target.value)} style={{ paddingLeft: 40 }} />
            <span style={{ position: 'absolute', left: 12, top: 13, color: 'var(--muted)' }} aria-hidden="true">
              <Icon name="search" size={18} />
            </span>
          </div>
          <div className="row">
            <select aria-label="Period" value={scope} onChange={(e) => setScope(e.target.value as 'month' | 'all')} style={{ flex: '0 0 auto', width: 'auto' }}>
              <option value="month">Month</option>
              <option value="all">All loaded</option>
            </select>
            {scope === 'month' && (
              <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ flex: '1 1 11.5em' }}>
                {[...new Set(months)].sort().reverse().map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            )}
          </div>
          <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as TxnKind | '')}>
            <option value="">All types</option>
            {TXN_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <select aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">All categories</option>
            {orderedCategories(data.categories).map(({ cat: c, depth }) => (
              <option key={c.id} value={c.id}>
                {depth ? `   ↳ ${c.name}` : c.name}
              </option>
            ))}
          </select>
          <label className="checkbox" style={{ margin: 0 }}>
            <input type="checkbox" checked={onlyReview} onChange={(e) => setOnlyReview(e.target.checked)} />
            Needs review only
          </label>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <span className="muted small">
            {rows.length} transaction{rows.length === 1 ? '' : 's'} · spending {fmt(totalOut)}
            {f.hasEstimates && ' (includes converted amounts — estimates)'}
          </span>
          {!f.allHistoryLoaded && scope === 'all' && (
            <button className="small secondary" onClick={() => f.loadAllHistory()}>
              Load history before {monthLabel(addMonths(monthOf(data.historyFrom ?? today), 0))}
            </button>
          )}
        </div>
        {rows.length === 0 ? (
          <EmptyState
            title={data.transactions.length ? 'No matching transactions' : 'No transactions yet'}
            body={data.transactions.length ? 'Try another month or clear the filters.' : 'Import a statement, scan a receipt or add one by hand.'}
            action={
              data.transactions.length ? undefined : (
                <>
                  <Link className="button" href="/import">
                    Import a statement
                  </Link>
                  <button className="secondary" onClick={() => setAdding(true)}>
                    Quick add
                  </button>
                </>
              )
            }
          />
        ) : (
          <ul className="list">
            {shown.map((t) => {
              const c = catById.get(t.category_id ?? '');
              const counted = isTransactionCounted(converted.get(t.id) ?? t, spendFor(monthOf(t.txn_date)));
              const inflow = t.direction === 'credit';
              return (
                <li key={t.id}>
                  <button className="list-button" onClick={() => setEditing(t)} aria-label={`Edit ${merchantLabel(t.merchant, t.description)}, ${fmt(t.amount, t.currency)}`}>
                    <span className="cat-icon" style={{ background: c?.color ?? 'var(--surface-3)' }}>
                      <Icon name={t.kind === 'transfer' ? 'refresh' : (c?.icon ?? 'circle-ellipsis')} size={17} />
                    </span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="truncate" style={{ display: 'block', fontWeight: 650 }}>
                        {merchantLabel(t.merchant, t.description)}
                      </span>
                      <span className="small muted truncate" style={{ display: 'block' }}>
                        {fmtDate(t.txn_date)} · {t.kind === 'expense' ? (c?.name ?? 'Uncategorised') : KIND_LABELS[t.kind]}
                        {t.source === 'receipt' ? ' · receipt' : ''}
                        {(t.kind === 'expense' || t.kind === 'refund') && !counted.counted ? ` · ${counted.why}` : ''}
                      </span>
                    </span>
                    <span style={{ textAlign: 'right' }}>
                      <span className="num" style={{ display: 'block', fontWeight: 700, color: inflow ? 'var(--good)' : undefined }}>
                        {inflow ? '+' : '−'}
                        {fmt(t.amount, t.currency)}
                      </span>
                      {t.needs_review && <span className="badge warn">Check</span>}
                    </span>
                  </button>
                  {t.needs_review && (
                    <button className="small secondary" onClick={() => markOk(t)} aria-label={`Mark ${merchantLabel(t.merchant, t.description)} as checked`}>
                      <Icon name="check" size={16} />
                      <span className="hide-sm">Looks right</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {rows.length > PAGE && (
          <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
            <button className="secondary small" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              Previous
            </button>
            <span className="small muted">
              Page {page + 1} of {Math.ceil(rows.length / PAGE)}
            </span>
            <button className="secondary small" disabled={(page + 1) * PAGE >= rows.length} onClick={() => setPage((p) => p + 1)}>
              Next
            </button>
          </div>
        )}
      </div>

      <TransactionDrawer open={adding} onClose={closeAdd} />
      <TransactionDrawer open={!!editing} txn={editing} onClose={() => setEditing(null)} />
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
