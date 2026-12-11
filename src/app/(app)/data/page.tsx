'use client';

import { useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import Link from 'next/link';
import { clearAllData, deleteAllReceiptImages, deleteImport, deleteMerchantRule } from '@/lib/data';
import { KIND_LABELS } from '@/lib/types';

export default function DataPage() {
  const { data, reload } = useFinance();
  const tz = data.profile.time_zone;
  const fmtDate = (iso: string) => new Date(iso).toLocaleString('en-SG', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' });
  const [busy, setBusy] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const cats = new Map(data.categories.map((c) => [c.id, c.name]));

  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      await reload();
      setMsg({ kind: 'ok', text: ok });
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Something went wrong.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Imports &amp; data</h1>
          <p className="muted" style={{ margin: 0 }}>
            What&apos;s stored: confirmed transactions (date, description, merchant, amount, currency, type, category, note), monthly totals, budgets, goals, plans and merchant
            rules. Statement files, account numbers and printed balances are never stored. Download everything from{' '}
            <Link href="/settings/privacy">Settings → Privacy &amp; data</Link>.
          </p>
        </div>
      </div>
      {msg && (
        <p className={`alert ${msg.kind}`} role={msg.kind === 'error' ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}

      <div className="card">
        <h2>Imported statements</h2>
        {data.imports.length === 0 ? (
          <p className="muted">No statements imported.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Statement period</th>
                  <th className="num">Rows saved</th>
                  <th>Imported</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.imports.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {i.bank.replace(/_/g, ' ')} · {i.period_start ?? '?'} to {i.period_end ?? '?'} <span className="badge">{i.source_type}</span>
                    </td>
                    <td className="num">{i.row_count}</td>
                    <td>{fmtDate(i.created_at)}</td>
                    <td>
                      <button
                        className="small secondary"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`Delete this import and its ${i.row_count} transactions?`)) run(() => deleteImport(i.id), 'Import and its transactions deleted.');
                        }}
                      >
                        Delete import
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Merchant rules</h2>
        {data.rules.length === 0 ? (
          <p className="muted">No saved rules. Tick &quot;Remember for this merchant&quot; when reviewing an import to add one.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Description contains</th>
                  <th>Type</th>
                  <th>Category</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.rules.map((r) => (
                  <tr key={r.id}>
                    <td>{r.pattern}</td>
                    <td>{KIND_LABELS[r.kind]}</td>
                    <td>{r.category_id ? cats.get(r.category_id) : '—'}</td>
                    <td>
                      <button className="small secondary" disabled={busy} onClick={() => run(() => deleteMerchantRule(r.id), 'Rule deleted.')}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card" style={{ borderColor: 'var(--bad)' }}>
        <h2>Clear all saved financial data</h2>
        <p>
          Permanently deletes every import, transaction, receipt (and saved receipt image), manual total, monthly target, merchant rule, budget, goal, trip, bill, debt,
          asset and reward record you own. Your account, profile, categories and household memberships stay. Shared expenses you recorded in a household stay with that
          household. This cannot be undone.
        </p>
        <div className="field" style={{ maxWidth: 320 }}>
          <label htmlFor="confirm">
            Type <strong>DELETE</strong> to confirm
          </label>
          <input id="confirm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
        </div>
        <button
          className="danger"
          disabled={busy || confirmText !== 'DELETE'}
          onClick={() =>
            run(async () => {
              await deleteAllReceiptImages();
              await clearAllData();
              setConfirmText('');
            }, 'All saved financial data was deleted.')
          }
        >
          Delete everything
        </button>
      </div>
    </div>
  );
}
