'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { CategorySelect, MoneyInput } from '@/components/inputs';
import { parseStatementFile } from '@/lib/parser/browser';
import { StatementError } from '@/lib/parser/ocbc';
import { balanceMismatches, buildReview, buildSavePayload, rowErrors, type ReviewRow, type ReviewState } from '@/lib/review';
import { addMerchantRules, findImportByFingerprint, saveImport, savedSourceHashes } from '@/lib/data';
import { suggestPattern, type UserRule } from '@/lib/rules';
import { formatSGD } from '@/lib/money';
import { TXN_KINDS, type TxnKind } from '@/lib/types';
import { addDays } from '@/lib/dates';

const KIND_LABEL: Record<TxnKind, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer', refund: 'Refund' };

type Phase = { name: 'pick' } | { name: 'reading' } | { name: 'review'; state: ReviewState; alreadySaved: string | null } | { name: 'saved'; count: number };

export default function ImportPage() {
  const { data, reload } = useFinance();
  const [phase, setPhase] = useState<Phase>({ name: 'pick' });
  const [error, setError] = useState<string | null>(null);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const original = useRef<Map<number, { kind: TxnKind; categoryId: string | null }>>(new Map());
  const latestFile = useRef(0);

  const userRules: UserRule[] = useMemo(() => {
    const names = new Map(data.categories.map((c) => [c.id, c.name]));
    return data.rules.map((r) => ({ pattern: r.pattern, kind: r.kind, category: r.category_id ? (names.get(r.category_id) ?? null) : null }));
  }, [data.categories, data.rules]);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    const ticket = ++latestFile.current; // ignore results from a file the user has since replaced
    setError(null);
    setSaveErrors([]);
    setPhase({ name: 'reading' });
    try {
      const parsed = await parseStatementFile(file);
      const dates = parsed.rows.map((r) => r.txnDate).filter((d): d is string => !!d).sort();
      const saved = await savedSourceHashes(dates[0] ? addDays(dates[0], -1) : parsed.periodStart, dates.at(-1) ? addDays(dates.at(-1)!, 1) : parsed.periodEnd);
      const state = await buildReview(parsed, data.categories, userRules, saved);
      original.current = new Map(state.rows.map((r) => [r.index, { kind: r.kind, categoryId: r.categoryId }]));
      const existing = await findImportByFingerprint(state.fingerprint);
      if (ticket !== latestFile.current) return;
      setPhase({ name: 'review', state, alreadySaved: existing ? existing.created_at : null });
    } catch (e) {
      if (ticket !== latestFile.current) return;
      setPhase({ name: 'pick' });
      setError(e instanceof StatementError ? e.message : e instanceof Error ? e.message : 'The PDF could not be read.');
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  function updateRow(index: number, patch: Partial<ReviewRow>) {
    setPhase((p) => {
      if (p.name !== 'review') return p;
      const rows = p.state.rows.map((r) => {
        if (r.index !== index) return r;
        const next = { ...r, ...patch };
        if (patch.kind) {
          if (patch.kind === 'income' || patch.kind === 'transfer') next.categoryId = null;
          else if (!next.categoryId) next.categoryId = data.categories.find((c) => c.name === 'Other')?.id ?? data.categories[0]?.id ?? null;
        }
        if (patch.kind !== undefined || patch.categoryId !== undefined) next.needsReview = false;
        return next;
      });
      return { ...p, state: { ...p.state, rows } };
    });
  }

  function setAllIncluded(include: boolean) {
    setPhase((p) => (p.name === 'review' ? { ...p, state: { ...p.state, rows: p.state.rows.map((r) => ({ ...r, include })) } } : p));
  }

  async function onSave() {
    if (phase.name !== 'review') return;
    setSaveErrors([]);
    const { payload, errors } = buildSavePayload(phase.state);
    if (errors.length) {
      setSaveErrors(errors.map((e) => `Row ${e.index + 1}: ${e.message}`));
      return;
    }
    if (payload.transactions.length === 0) {
      setSaveErrors(['No rows are included. Tick at least one row to save.']);
      return;
    }
    setBusy(true);
    try {
      await saveImport(payload);
      const rules = phase.state.rows
        .filter((r) => r.include && r.remember)
        .map((r) => ({ pattern: suggestPattern(r.description, r.type), kind: r.kind, category_id: r.kind === 'expense' || r.kind === 'refund' ? r.categoryId : null }))
        .filter((r) => r.pattern.length >= 2);
      await addMerchantRules(rules).catch(() => undefined);
      await reload();
      setPhase({ name: 'saved', count: payload.transactions.length });
    } catch (e) {
      setSaveErrors([e instanceof Error ? e.message : 'Could not save.']);
    } finally {
      setBusy(false);
    }
  }

  if (phase.name === 'saved') {
    return (
      <div className="stack">
        <h1>Import PDF</h1>
        <div className="alert ok" role="status">
          Saved {phase.count} transaction{phase.count === 1 ? '' : 's'}. The PDF itself was not uploaded or stored.
        </div>
        <div className="row">
          <Link className="button" href="/dashboard">
            View dashboard
          </Link>
          <button className="secondary" onClick={() => setPhase({ name: 'pick' })}>
            Import another statement
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Import PDF</h1>
          <p className="muted" style={{ margin: 0 }}>
            OCBC FRANK e-statements (text PDF). The file is read in your browser and never uploaded — only the rows you confirm are saved.
          </p>
        </div>
        <Link href="/manual" className="small">
          No PDF? Enter monthly totals manually →
        </Link>
      </div>

      {phase.name !== 'review' && (
        <div
          className={`dropzone${drag ? ' active' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            handleFile(e.dataTransfer.files[0]);
          }}
        >
          <p style={{ marginTop: 0 }}>
            <strong>Drop your statement PDF here</strong> or
          </p>
          <label className="button" style={{ display: 'inline-flex', cursor: 'pointer' }}>
            Choose PDF
            <input ref={fileInput} className="sr-only" type="file" accept="application/pdf,.pdf" onChange={(e) => handleFile(e.target.files?.[0])} />
          </label>
          {phase.name === 'reading' && (
            <p aria-live="polite" className="muted">
              Reading statement…
            </p>
          )}
        </div>
      )}
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      {phase.name === 'review' && (
        <Review
          phase={phase}
          categories={data.categories}
          onlyAttention={onlyAttention}
          setOnlyAttention={setOnlyAttention}
          updateRow={updateRow}
          setAllIncluded={setAllIncluded}
          original={original.current}
          onCancel={() => setPhase({ name: 'pick' })}
          onSave={onSave}
          busy={busy}
          saveErrors={saveErrors}
        />
      )}
    </div>
  );
}

function Review({
  phase,
  categories,
  onlyAttention,
  setOnlyAttention,
  updateRow,
  setAllIncluded,
  original,
  onCancel,
  onSave,
  busy,
  saveErrors,
}: {
  phase: Extract<Phase, { name: 'review' }>;
  categories: ReturnType<typeof useFinance>['data']['categories'];
  onlyAttention: boolean;
  setOnlyAttention: (v: boolean) => void;
  updateRow: (i: number, p: Partial<ReviewRow>) => void;
  setAllIncluded: (v: boolean) => void;
  original: Map<number, { kind: TxnKind; categoryId: string | null }>;
  onCancel: () => void;
  onSave: () => void;
  busy: boolean;
  saveErrors: string[];
}) {
  const { state, alreadySaved } = phase;
  const mismatches = balanceMismatches(state);
  const included = state.rows.filter((r) => r.include);
  const totalDebit = included.reduce((n, r) => n + (r.debit ?? 0), 0);
  const totalCredit = included.reduce((n, r) => n + (r.credit ?? 0), 0);
  const needsReview = state.rows.filter((r) => r.include && r.needsReview).length;
  const duplicates = state.rows.filter((r) => r.possibleDuplicate).length;
  const unreadable = state.rows.filter((r) => r.parserIssues.some((i) => i !== 'balance_mismatch')).length;

  const attention = (r: ReviewRow) => r.needsReview || r.possibleDuplicate || mismatches.has(r.index) || rowErrors(r).length > 0 || r.parserIssues.length > 0;
  const visible = onlyAttention ? state.rows.filter(attention) : state.rows;

  return (
    <>
      <div className="card">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div>
            <h2 style={{ marginBottom: 4 }}>Review before saving</h2>
            <p className="muted small" style={{ margin: 0 }}>
              OCBC FRANK · {state.periodStart ?? '?'} to {state.periodEnd ?? '?'} · {state.rows.length} rows read
            </p>
          </div>
          <span className="spacer" />
          <div className="stats" style={{ minWidth: 280, flex: '1 1 420px' }}>
            <div className="stat">
              <div className="label">Included</div>
              <div className="value">{included.length}</div>
            </div>
            <div className="stat">
              <div className="label">Debits</div>
              <div className="value">{formatSGD(totalDebit)}</div>
            </div>
            <div className="stat">
              <div className="label">Credits</div>
              <div className="value">{formatSGD(totalCredit)}</div>
            </div>
          </div>
        </div>
        <div className="stack" style={{ marginTop: 12 }}>
          {alreadySaved && (
            <p className="alert error" role="alert">
              This statement was already saved on {new Date(alreadySaved).toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore' })}. Saving it again is blocked so totals aren&apos;t doubled. Delete the earlier import on the{' '}
              <Link href="/data">Data page</Link> first if you want to re-import it.
            </p>
          )}
          {mismatches.size === 0 ? (
            <p className="alert ok">Running balance check: every printed balance matches.</p>
          ) : (
            <p className="alert warn">
              Running balance check: {mismatches.size} row{mismatches.size === 1 ? '' : 's'} don&apos;t match the printed balance. Check the highlighted amounts.
            </p>
          )}
          {state.warnings.map((w) => (
            <p key={w} className="alert warn">
              {w}
            </p>
          ))}
          {unreadable > 0 && <p className="alert warn">{unreadable} row(s) could not be read completely and are excluded until you fix them.</p>}
          {duplicates > 0 && (
            <p className="alert warn">
              {duplicates} row(s) match transactions already saved from another statement and are excluded. Tick them if they really are separate purchases.
            </p>
          )}
          {needsReview > 0 && <p className="alert info">{needsReview} included row(s) need review — usually PayNow transfers. Pick a type and category.</p>}
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}>
          <label className="checkbox" style={{ margin: 0 }}>
            <input type="checkbox" checked={onlyAttention} onChange={(e) => setOnlyAttention(e.target.checked)} />
            Only rows needing attention
          </label>
          <span className="spacer" />
          <button className="small secondary" onClick={() => setAllIncluded(true)}>
            Include all
          </button>
          <button className="small secondary" onClick={() => setAllIncluded(false)}>
            Exclude all
          </button>
        </div>
        <div className="table-wrap">
          <table className="review-table">
            <thead>
              <tr>
                <th>Save</th>
                <th>Date</th>
                <th>Description</th>
                <th className="num">Debit</th>
                <th className="num">Credit</th>
                <th className="num hide-sm">Balance</th>
                <th>Type</th>
                <th>Category</th>
                <th>Flags</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const errs = r.include ? rowErrors(r) : [];
                const mismatch = mismatches.has(r.index);
                const changed = original.get(r.index)?.kind !== r.kind || original.get(r.index)?.categoryId !== r.categoryId;
                const flagged = r.needsReview || mismatch || errs.length > 0 || r.possibleDuplicate;
                return (
                  <tr key={r.index} className={`${r.include ? '' : 'excluded'} ${flagged ? 'flagged' : ''}`}>
                    <td>
                      <input type="checkbox" aria-label={`Save row ${r.index + 1}`} checked={r.include} onChange={(e) => updateRow(r.index, { include: e.target.checked })} />
                    </td>
                    <td className="date">
                      <input type="date" aria-label={`Row ${r.index + 1} date`} value={r.txnDate} onChange={(e) => updateRow(r.index, { txnDate: e.target.value })} />
                    </td>
                    <td className="desc">
                      <input aria-label={`Row ${r.index + 1} description`} value={r.description} maxLength={300} onChange={(e) => updateRow(r.index, { description: e.target.value })} />
                      <details>
                        <summary className="small muted">Original text</summary>
                        <div className="raw">{r.rawText}</div>
                      </details>
                    </td>
                    <td className="amt">
                      <MoneyInput ariaLabel={`Row ${r.index + 1} debit`} value={r.debit} onChange={(v) => updateRow(r.index, { debit: v })} />
                    </td>
                    <td className="amt">
                      <MoneyInput ariaLabel={`Row ${r.index + 1} credit`} value={r.credit} onChange={(v) => updateRow(r.index, { credit: v })} />
                    </td>
                    <td className="num hide-sm">{r.balance == null ? '—' : formatSGD(r.balance)}</td>
                    <td>
                      <select aria-label={`Row ${r.index + 1} type`} value={r.kind} onChange={(e) => updateRow(r.index, { kind: e.target.value as TxnKind })}>
                        {TXN_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <CategorySelect
                        ariaLabel={`Row ${r.index + 1} category`}
                        categories={categories}
                        value={r.categoryId}
                        disabled={r.kind === 'income' || r.kind === 'transfer'}
                        allowNone={r.kind === 'income' || r.kind === 'transfer' ? '—' : 'Choose…'}
                        onChange={(id) => updateRow(r.index, { categoryId: id })}
                      />
                      {changed && r.include && (
                        <label className="checkbox small" style={{ marginTop: 4, fontWeight: 400 }}>
                          <input type="checkbox" checked={r.remember} onChange={(e) => updateRow(r.index, { remember: e.target.checked })} />
                          Remember for this merchant
                        </label>
                      )}
                    </td>
                    <td style={{ minWidth: 130 }}>
                      <div className="row" style={{ gap: 4 }}>
                        {r.needsReview && (
                          <span className="badge warn" title={r.reason}>
                            Needs review
                          </span>
                        )}
                        {r.possibleDuplicate && <span className="badge warn">Possible duplicate</span>}
                        {mismatch && <span className="badge bad">Balance mismatch</span>}
                        {r.parserIssues.includes('missing_amount') && <span className="badge bad">Unreadable amount</span>}
                        {r.parserIssues.includes('unreadable_date') && <span className="badge bad">Unreadable date</span>}
                        {r.parserIssues.includes('both_amounts') && <span className="badge bad">Two amounts</span>}
                      </div>
                      {r.needsReview && <div className="small muted">{r.reason}</div>}
                      {errs.map((e) => (
                        <div key={e} className="small" style={{ color: 'var(--bad)' }}>
                          {e}
                        </div>
                      ))}
                    </td>
                    <td>
                      <input aria-label={`Row ${r.index + 1} note`} value={r.note} maxLength={500} onChange={(e) => updateRow(r.index, { note: e.target.value })} />
                    </td>
                  </tr>
                );
              })}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={10} className="muted">
                    Nothing needs attention.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {saveErrors.length > 0 && (
        <div className="alert error" role="alert">
          <strong>Fix these before saving:</strong>
          <ul style={{ margin: '4px 0 0' }}>
            {saveErrors.slice(0, 10).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="row">
        <button onClick={onSave} disabled={busy || !!alreadySaved}>
          {busy ? 'Saving…' : `Save ${included.length} transaction${included.length === 1 ? '' : 's'}`}
        </button>
        <button className="secondary" onClick={onCancel} disabled={busy}>
          Discard
        </button>
      </div>
    </>
  );
}
