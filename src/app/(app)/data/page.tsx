'use client';

import { useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { clearAllData, deleteImport, deleteMerchantRule } from '@/lib/data';

function fmtDate(iso: string) {
  return new Date(iso).toLocaleString('en-SG', { timeZone: 'Asia/Singapore', dateStyle: 'medium', timeStyle: 'short' });
}

export default function DataPage() {
  const { data, reload } = useFinance();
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
          <h1>Your data</h1>
          <p className="muted" style={{ margin: 0 }}>
            What&apos;s stored: confirmed transactions (date, description, amount, type, category, note), monthly totals, budget settings and merchant rules. Statement PDFs, account
            numbers and balances are never stored.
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
                      OCBC FRANK · {i.period_start ?? '?'} to {i.period_end ?? '?'}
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
                    <td>{r.kind}</td>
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
          Permanently deletes every imported statement, transaction, manual total, monthly target/carryover, merchant rule and your budget settings. Your account and category
          names stay. This cannot be undone.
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
