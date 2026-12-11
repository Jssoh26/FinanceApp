'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { CategoryPicker, defaultCategoryFor, kindFilter, MoneyInput } from '@/components/inputs';
import { Alert, PageHead, Progress, Segmented, useToast } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { importKind, ocrStatementImage, ocrStatementPdf, parseStatementFile, readTableFile } from '@/lib/parser/browser';
import { StatementError, type ParseResult } from '@/lib/parser/ocbc';
import { FIELD_LABELS, tableToStatement, type DetectedTable, type Mapping } from '@/lib/parser/csv';
import { balanceMismatches, buildReview, buildSavePayload, rowErrors, type ReviewRow, type ReviewState } from '@/lib/review';
import { addMerchantRules, findImportByFingerprint, saveImport, savedSourceHashes } from '@/lib/data';
import { suggestPattern, type UserRule } from '@/lib/rules';
import { currencies } from '@/lib/locale';
import { KIND_LABELS, TXN_KINDS, type TxnKind } from '@/lib/types';
import { addDays } from '@/lib/dates';
import type { DateOrder } from '@/lib/parser/generic';

type Source = ReviewState['sourceType'];
type Phase =
  | { name: 'pick' }
  | { name: 'reading'; label: string; progress: number | null }
  | { name: 'scanned'; file: File }
  | { name: 'map'; table: DetectedTable; mapping: Mapping; source: 'csv' | 'xlsx'; fileName: string }
  | { name: 'review'; state: ReviewState; alreadySaved: string | null }
  | { name: 'saved'; count: number; source: Source };

const DATE_ORDERS: { value: 'auto' | DateOrder; label: string }[] = [
  { value: 'auto', label: 'Detect' },
  { value: 'DMY', label: 'Day/Month' },
  { value: 'MDY', label: 'Month/Day' },
];

const SOURCE_LABEL: Record<Source, string> = { pdf: 'PDF', pdf_ocr: 'scanned PDF / image (OCR)', csv: 'CSV', xlsx: 'Excel' };

export default function ImportPage() {
  const { data, reload, currency: mainCurrency, today, fmt } = useFinance();
  const toast = useToast();
  const [phase, setPhase] = useState<Phase>({ name: 'pick' });
  const [error, setError] = useState<string | null>(null);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [currency, setCurrency] = useState(mainCurrency);
  const [dateOrder, setDateOrder] = useState<'auto' | DateOrder>('auto');
  const [accountId, setAccountId] = useState<string>('');
  const [cardExport, setCardExport] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const original = useRef<Map<number, { kind: TxnKind; categoryId: string | null }>>(new Map());
  const ticketRef = useRef(0);

  const userRules: UserRule[] = useMemo(() => {
    const names = new Map(data.categories.map((c) => [c.id, c.name]));
    return data.rules.map((r) => ({ pattern: r.pattern, kind: r.kind, category: r.category_id ? (names.get(r.category_id) ?? null) : null }));
  }, [data.categories, data.rules]);

  const parseOpts = { defaultCurrency: currency, dateOrder: dateOrder === 'auto' ? undefined : dateOrder, today };

  async function toReview(parsed: ParseResult, source: Source, ticket: number) {
    const dates = parsed.rows.map((r) => r.txnDate).filter((d): d is string => !!d).sort();
    const saved = await savedSourceHashes(dates[0] ? addDays(dates[0], -1) : parsed.periodStart, dates.at(-1) ? addDays(dates.at(-1)!, 1) : parsed.periodEnd);
    const state = await buildReview(parsed, data.categories, userRules, saved, { sourceType: source });
    original.current = new Map(state.rows.map((r) => [r.index, { kind: r.kind, categoryId: r.categoryId }]));
    const existing = await findImportByFingerprint(state.fingerprint);
    if (ticket !== ticketRef.current) return;
    setPhase({ name: 'review', state, alreadySaved: existing ? existing.created_at : null });
  }

  function fail(e: unknown, ticket: number) {
    if (ticket !== ticketRef.current) return;
    setPhase({ name: 'pick' });
    setError(e instanceof StatementError || e instanceof Error ? e.message : 'The file could not be read.');
  }

  async function runOcr(file: File) {
    const ticket = ++ticketRef.current;
    setError(null);
    setPhase({ name: 'reading', label: 'Recognising text on this device…', progress: 0 });
    const onProgress = (f: number) => ticket === ticketRef.current && setPhase({ name: 'reading', label: 'Recognising text on this device…', progress: f });
    try {
      const parsed = importKind(file) === 'pdf' ? await ocrStatementPdf(file, parseOpts, onProgress) : await ocrStatementImage(file, parseOpts, onProgress);
      await toReview(parsed, 'pdf_ocr', ticket);
    } catch (e) {
      fail(e, ticket);
    }
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    const ticket = ++ticketRef.current; // ignore results from a file the user has since replaced
    setError(null);
    setSaveErrors([]);
    const kind = importKind(file);
    try {
      if (kind === 'pdf') {
        setPhase({ name: 'reading', label: 'Reading statement…', progress: null });
        try {
          await toReview(await parseStatementFile(file, parseOpts), 'pdf', ticket);
        } catch (e) {
          if (e instanceof StatementError && e.code === 'scanned' && ticket === ticketRef.current) {
            setPhase({ name: 'scanned', file });
            return;
          }
          throw e;
        }
      } else if (kind === 'image') {
        await runOcr(file);
      } else if (kind === 'csv' || kind === 'xlsx') {
        setPhase({ name: 'reading', label: 'Reading file…', progress: null });
        const table = await readTableFile(file);
        if (ticket !== ticketRef.current) return;
        setPhase({ name: 'map', table, mapping: table.mapping, source: kind, fileName: file.name });
      } else {
        throw new Error('Choose a PDF, a photo or screenshot (PNG, JPG, WebP), a CSV file or an Excel (.xlsx) file.');
      }
    } catch (e) {
      fail(e, ticket);
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function confirmMapping() {
    if (phase.name !== 'map') return;
    const ticket = ++ticketRef.current;
    setError(null);
    try {
      const parsed = tableToStatement(phase.table, phase.mapping, {
        currency,
        dateOrder: dateOrder === 'auto' ? undefined : dateOrder,
        docType: cardExport ? 'card' : 'bank',
        bank: phase.fileName.replace(/\.[^.]+$/, '').slice(0, 40) || 'CSV',
        today,
      });
      await toReview(parsed, phase.source, ticket);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The file could not be read with this column setup.');
    }
  }

  function updateRow(index: number, patch: Partial<ReviewRow>) {
    setPhase((p) => {
      if (p.name !== 'review') return p;
      const rows = p.state.rows.map((r) => {
        if (r.index !== index) return r;
        const next = { ...r, ...patch };
        if (patch.kind) {
          const want = kindFilter(patch.kind);
          const cur = data.categories.find((c) => c.id === next.categoryId);
          if (!want) next.categoryId = null;
          else if (!cur || cur.kind !== want) next.categoryId = defaultCategoryFor(patch.kind, data.categories);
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
    const { payload, errors } = buildSavePayload(phase.state, { accountId: accountId || null });
    if (errors.length) return setSaveErrors(errors.map((e) => `Row ${e.index + 1}: ${e.message}`));
    if (payload.transactions.length === 0) return setSaveErrors(['No rows are included. Tick at least one row to save.']);
    setBusy(true);
    try {
      await saveImport(payload);
      const rules = phase.state.rows
        .filter((r) => r.include && r.remember)
        .map((r) => ({ pattern: suggestPattern(r.description, r.type), kind: r.kind, category_id: r.kind === 'transfer' ? null : r.categoryId }))
        .filter((r) => r.pattern.length >= 2);
      await addMerchantRules(rules).catch(() => undefined);
      await reload();
      toast(`Saved ${payload.transactions.length} transactions.`);
      setPhase({ name: 'saved', count: payload.transactions.length, source: phase.state.sourceType });
    } catch (e) {
      setSaveErrors([e instanceof Error ? e.message : 'Could not save.']);
    } finally {
      setBusy(false);
    }
  }

  if (phase.name === 'saved') {
    return (
      <div className="stack">
        <PageHead title="Import statement" />
        <Alert kind="ok" role="status">
          Saved {phase.count} transaction{phase.count === 1 ? '' : 's'}. The original {SOURCE_LABEL[phase.source]} was read on this device and was not uploaded or stored.
        </Alert>
        <div className="btn-row">
          <Link className="button" href="/transactions">
            View transactions
          </Link>
          <button className="secondary" onClick={() => setPhase({ name: 'pick' })}>
            Import another file
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <PageHead
        title="Import statement"
        subtitle="Bank, card and e-wallet statements as PDF, scanned PDF, screenshot or photo, CSV or Excel. Files are read on this device and never uploaded — only rows you confirm are saved."
        actions={
          <Link href="/manual" className="button secondary small">
            Enter monthly totals instead
          </Link>
        }
      />

      {(phase.name === 'pick' || phase.name === 'reading') && (
        <>
          <div className="card">
            <div className="field-row">
              <div className="field">
                <label htmlFor="cur">
                  Statement currency <span className="hint">used when the file doesn&apos;t say</span>
                </label>
                <select id="cur" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {currencies().map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <span id="order-label" style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 6 }}>
                  Dates like 03/04 are
                </span>
                <Segmented label="Date order" options={DATE_ORDERS} value={dateOrder} onChange={setDateOrder} />
              </div>
              <div className="field">
                <label htmlFor="acct">
                  Account <span className="hint">optional</span>
                </label>
                <select id="acct" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  <option value="">Not specified</option>
                  {data.accounts
                    .filter((a) => !a.archived)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          </div>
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
            <Icon name="upload" size={30} />
            <p>
              <strong>Drop a statement here</strong> or
            </p>
            <label className="button" style={{ cursor: 'pointer' }}>
              Choose file
              <input
                ref={fileInput}
                className="sr-only"
                type="file"
                accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,.csv,.tsv,.txt,text/csv,.xlsx"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </label>
            <p className="hint">PDF · PNG/JPG/WebP · CSV · XLSX — up to 15 MB</p>
            {phase.name === 'reading' && (
              <div aria-live="polite" style={{ maxWidth: 360, margin: '12px auto 0' }}>
                <p className="muted small">{phase.label}</p>
                {phase.progress != null && <Progress value={phase.progress} max={1} label="Text recognition progress" />}
              </div>
            )}
          </div>
        </>
      )}

      {phase.name === 'scanned' && (
        <div className="card stack-sm">
          <h2>This PDF has no text layer</h2>
          <p className="muted">
            It looks scanned. StashIt can recognise the text on this device (nothing is uploaded). It takes a little longer and every row will be marked for you to check.
          </p>
          <div className="btn-row">
            <button onClick={() => runOcr(phase.file)}>
              <Icon name="scan" size={18} /> Read with text recognition
            </button>
            <button className="secondary" onClick={() => setPhase({ name: 'pick' })}>
              Choose another file
            </button>
          </div>
        </div>
      )}

      {phase.name === 'map' && (
        <MapColumns
          phase={phase}
          setMapping={(m) => setPhase({ ...phase, mapping: m })}
          cardExport={cardExport}
          setCardExport={setCardExport}
          onCancel={() => setPhase({ name: 'pick' })}
          onConfirm={confirmMapping}
        />
      )}

      {error && <Alert kind="error">{error}</Alert>}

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
          fmt={fmt}
        />
      )}
    </div>
  );
}

const MAP_FIELDS: (keyof Mapping)[] = ['date', 'description', 'merchant', 'amount', 'debit', 'credit', 'direction', 'currency', 'balance', 'reference'];

function MapColumns({
  phase,
  setMapping,
  cardExport,
  setCardExport,
  onCancel,
  onConfirm,
}: {
  phase: Extract<Phase, { name: 'map' }>;
  setMapping: (m: Mapping) => void;
  cardExport: boolean;
  setCardExport: (v: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { table, mapping } = phase;
  const cols = table.headers.map((h, i) => ({ i, label: h || `Column ${i + 1}` }));
  const preview = table.rows.slice(0, 6);
  const set = (f: keyof Mapping, v: string) => {
    const n = v === '' ? null : Number(v);
    if (f === 'description') setMapping({ ...mapping, description: n == null ? [] : [n] });
    else setMapping({ ...mapping, [f]: n });
  };
  const val = (f: keyof Mapping) => {
    const v = mapping[f];
    return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
  };
  return (
    <div className="card stack">
      <div>
        <h2>Match the columns</h2>
        <p className="muted small">
          {phase.fileName}: {table.rows.length} data rows{table.headerRow >= 0 ? `, header on line ${table.headerRow + 1}` : ', no header row found'}. Use either one signed{' '}
          <em>Amount</em> column or separate <em>Money out</em> / <em>Money in</em> columns.
        </p>
      </div>
      <div className="grid grid-3">
        {MAP_FIELDS.map((f) => (
          <div className="field" key={f} style={{ marginBottom: 0 }}>
            <label htmlFor={`map-${f}`}>{FIELD_LABELS[f as keyof typeof FIELD_LABELS]}</label>
            <select id={`map-${f}`} value={String(val(f))} onChange={(e) => set(f, e.target.value)}>
              <option value="">— not in file —</option>
              {cols.map((c) => (
                <option key={c.i} value={c.i}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={cardExport} onChange={(e) => setCardExport(e.target.checked)} />
        This is a credit card export (positive amounts are charges)
      </label>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.i}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.map((r, ri) => (
              <tr key={ri}>
                {cols.map((c) => (
                  <td key={c.i} className="small">
                    {r[c.i]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="btn-row">
        <button onClick={onConfirm}>Continue to review</button>
        <button className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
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
  fmt,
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
  fmt: ReturnType<typeof useFinance>['fmt'];
}) {
  const { state, alreadySaved } = phase;
  const mismatches = balanceMismatches(state);
  const hasBalances = state.rows.some((r) => r.balance != null);
  const included = state.rows.filter((r) => r.include);
  const totalDebit = included.reduce((n, r) => n + (r.debit ?? 0), 0);
  const totalCredit = included.reduce((n, r) => n + (r.credit ?? 0), 0);
  const needsReview = state.rows.filter((r) => r.include && r.needsReview).length;
  const duplicates = state.rows.filter((r) => r.possibleDuplicate).length;
  const unreadable = state.rows.filter((r) => r.parserIssues.some((i) => i !== 'balance_mismatch' && i !== 'uncertain_direction')).length;
  const otherCurrencies = [...new Set(state.rows.map((r) => r.currency))].filter((c) => c !== state.currency);

  const attention = (r: ReviewRow) => r.needsReview || r.possibleDuplicate || mismatches.has(r.index) || rowErrors(r).length > 0 || r.parserIssues.length > 0;
  const visible = onlyAttention ? state.rows.filter(attention) : state.rows;

  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h2 style={{ marginBottom: 4 }}>Review before saving</h2>
            <p className="muted small" style={{ margin: 0 }}>
              {state.bankName} · {state.docType === 'card' ? 'card statement' : state.docType === 'wallet' ? 'e-wallet' : 'account'} · {SOURCE_LABEL[state.sourceType]} · {state.periodStart ?? '?'} to{' '}
              {state.periodEnd ?? '?'} · {state.rows.length} rows read · {state.currency}
            </p>
          </div>
        </div>
        <div className="stats">
          <div className="stat">
            <div className="label">Included</div>
            <div className="value">{included.length}</div>
          </div>
          <div className="stat">
            <div className="label">Money out</div>
            <div className="value">{fmt(totalDebit, state.currency)}</div>
          </div>
          <div className="stat">
            <div className="label">Money in</div>
            <div className="value">{fmt(totalCredit, state.currency)}</div>
          </div>
        </div>
        <div className="stack-sm" style={{ marginTop: 12 }}>
          {alreadySaved && (
            <Alert kind="error">
              This statement was already saved on {alreadySaved.slice(0, 10)}. Saving it again is blocked so totals aren&apos;t doubled. Delete the earlier import on the{' '}
              <Link href="/data">Data page</Link> first if you want to re-import it.
            </Alert>
          )}
          {hasBalances &&
            (mismatches.size === 0 ? (
              <Alert kind="ok">Running balance check: every printed balance matches.</Alert>
            ) : (
              <Alert kind="warn">
                Running balance check: {mismatches.size} row{mismatches.size === 1 ? '' : 's'} don&apos;t match the printed balance. Check the highlighted amounts.
              </Alert>
            ))}
          {state.warnings.map((w) => (
            <Alert key={w} kind="warn">
              {w}
            </Alert>
          ))}
          {otherCurrencies.length > 0 && <Alert kind="info">Some rows are in {otherCurrencies.join(', ')}. They are saved in their own currency and converted for totals with a stored rate.</Alert>}
          {unreadable > 0 && <Alert kind="warn">{unreadable} row(s) could not be read completely and are excluded until you fix them.</Alert>}
          {duplicates > 0 && <Alert kind="warn">{duplicates} row(s) match transactions you already saved and are excluded. Tick them if they really are separate purchases.</Alert>}
          {needsReview > 0 && <Alert kind="info">{needsReview} included row(s) need a quick check — the type, direction or text was uncertain.</Alert>}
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
                <th className="num">Out</th>
                <th className="num">In</th>
                {hasBalances && <th className="num hide-sm">Balance</th>}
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
                      <input
                        aria-label={`Row ${r.index + 1} merchant`}
                        value={r.merchant}
                        maxLength={120}
                        placeholder="Merchant"
                        style={{ marginTop: 4 }}
                        onChange={(e) => updateRow(r.index, { merchant: e.target.value })}
                      />
                      {(r.originalAmount != null || r.currency !== state.currency) && (
                        <div className="small muted">
                          {r.currency !== state.currency && `${r.currency} `}
                          {r.originalAmount != null && r.originalCurrency && `· original ${fmt(r.originalAmount, r.originalCurrency)}`}
                        </div>
                      )}
                      <details>
                        <summary className="small muted">Original text</summary>
                        <div className="raw">{r.rawText}</div>
                      </details>
                    </td>
                    <td className="amt">
                      <MoneyInput ariaLabel={`Row ${r.index + 1} money out`} value={r.debit} onChange={(v) => updateRow(r.index, { debit: v })} />
                    </td>
                    <td className="amt">
                      <MoneyInput ariaLabel={`Row ${r.index + 1} money in`} value={r.credit} onChange={(v) => updateRow(r.index, { credit: v })} />
                    </td>
                    {hasBalances && <td className="num hide-sm">{r.balance == null ? '—' : fmt(r.balance, r.currency)}</td>}
                    <td>
                      <select aria-label={`Row ${r.index + 1} type`} value={r.kind} onChange={(e) => updateRow(r.index, { kind: e.target.value as TxnKind })}>
                        {TXN_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {KIND_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <CategoryPicker
                        ariaLabel={`Row ${r.index + 1} category`}
                        categories={categories}
                        kind={r.kind}
                        value={r.categoryId}
                        disabled={r.kind === 'transfer'}
                        allowNone={r.kind === 'transfer' ? '—' : undefined}
                        onChange={(id) => updateRow(r.index, { categoryId: id })}
                      />
                      {changed && r.include && (
                        <label className="checkbox small" style={{ marginTop: 4, fontWeight: 400 }}>
                          <input type="checkbox" checked={r.remember} onChange={(e) => updateRow(r.index, { remember: e.target.checked })} />
                          Remember for this merchant
                        </label>
                      )}
                    </td>
                    <td style={{ minWidth: 140 }}>
                      <div className="row" style={{ gap: 4 }}>
                        {r.needsReview && (
                          <span className="badge warn" title={r.reason}>
                            Check
                          </span>
                        )}
                        {r.confidence != null && r.confidence < 0.7 && <span className="badge warn">Low confidence</span>}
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
        <Alert kind="error">
          <strong>Fix these before saving:</strong>
          <ul style={{ margin: '4px 0 0' }}>
            {saveErrors.slice(0, 10).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Alert>
      )}
      <div className="btn-row">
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
