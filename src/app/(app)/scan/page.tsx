'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, Field, PageHead, Progress, Segmented, Toggle, useToast } from '@/components/ui';
import { Mascot, useMascotEnabled } from '@/components/brand';
import { CategoryPicker, CurrencySelect, MoneyInput, defaultCategoryFor } from '@/components/inputs';
import { Icon } from '@/components/Icon';
import { useQueryFlag } from '@/components/useQueryFlag';
import { readability, recognizeImage, type OcrResult } from '@/lib/ocr';
import { parseReceiptText, type ParsedReceipt } from '@/lib/receipt';
import { MERCHANT_SURE } from '@/lib/receiptMerchant';
import { matchKnownName, merchantKey } from '@/lib/merchant';
import { PAYMENT_METHODS, paymentMethodFromReceipt } from '@/lib/labels';
import { captureFrame, loadImage, NO_ADJUSTMENTS, renderAdjusted, toJpeg, type Adjustments, type ImageSource } from '@/lib/image';
import { categorise, type UserRule } from '@/lib/rules';
import { resolveCategory } from '@/lib/review';
import { attachReceipt, removeReceiptImage, saveReceipt, uploadReceiptImage, type ReceiptPayload } from '@/lib/data';
import { addDays } from '@/lib/dates';
import type { Cents } from '@/lib/money';
import type { Transaction } from '@/lib/types';

type Phase = { name: 'pick' } | { name: 'camera' } | { name: 'adjust' } | { name: 'reading'; progress: number; status: string } | { name: 'review' };

interface ItemDraft {
  key: number;
  name: string;
  quantity: number;
  total: Cents | null;
  categoryId: string | null;
}

interface Draft {
  merchant: string;
  date: string;
  total: Cents | null;
  currency: string;
  kind: 'expense' | 'refund';
  categoryId: string | null;
  paymentMethod: string;
  note: string;
  tripId: string;
  householdId: string;
  items: ItemDraft[];
  subtotal: Cents | null;
  serviceCharge: Cents | null;
  tax: Cents | null;
  taxLabel: string;
  taxInclusive: boolean;
  discount: Cents | null;
  rounding: Cents | null;
}

let itemKey = 1;

export default function ScanPage() {
  const { data, currency, today, fmt, reload } = useFinance();
  const router = useRouter();
  const toast = useToast();
  const hazel = useMascotEnabled();
  const [tripParam] = useQueryFlag('trip');
  const [phase, setPhase] = useState<Phase>({ name: 'pick' });
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<ImageSource | null>(null);
  const [adj, setAdj] = useState<Adjustments>(NO_ADJUSTMENTS);
  const [processed, setProcessed] = useState<HTMLCanvasElement | null>(null);
  const [parsed, setParsed] = useState<ParsedReceipt | null>(null);
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null);
  const [rawText, setRawText] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [keepImage, setKeepImage] = useState(data.profile.receipt_retention === 'keep');
  const [saving, setSaving] = useState(false);
  const [attachTo, setAttachTo] = useState<string>('');
  const [confirmDifferent, setConfirmDifferent] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const userRules: UserRule[] = useMemo(() => {
    const names = new Map(data.categories.map((c) => [c.id, c.name]));
    return data.rules.map((r) => ({ pattern: r.pattern, kind: r.kind, category: r.category_id ? (names.get(r.category_id) ?? null) : null }));
  }, [data.categories, data.rules]);

  // The user's own merchant names, newest first: receipts are matched to these so one shop keeps one
  // name across statements, receipts and analytics.
  const knownMerchants = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of [...data.transactions].sort((a, b) => (a.txn_date < b.txn_date ? 1 : -1))) {
      const name = t.merchant?.trim();
      if (!name) continue;
      const k = merchantKey(name);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(name);
      if (out.length >= 400) break;
    }
    return out;
  }, [data.transactions]);

  const writableHouseholds = data.households.filter((h) => data.members.some((m) => m.household_id === h.id && m.user_id === data.userId && (m.role === 'admin' || m.role === 'adult')));
  const trips = data.trips.filter((t) => t.status !== 'cancelled');

  const reset = useCallback(() => {
    setPhase({ name: 'pick' });
    setSource(null);
    setProcessed(null);
    setParsed(null);
    setDraft(null);
    setRawText('');
    setError(null);
    setAttachTo('');
    setConfirmDifferent(false);
    setAdj(NO_ADJUSTMENTS);
  }, []);

  async function onFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Choose a photo (JPG, PNG, HEIC or WebP). For PDF statements use Import instead.');
      return;
    }
    try {
      setSource(await loadImage(file));
      setAdj(NO_ADJUSTMENTS);
      setPhase({ name: 'adjust' });
    } catch {
      setError("That photo couldn't be opened in this browser. Try a JPG or PNG.");
    }
  }

  async function read() {
    if (!source) return;
    setError(null);
    setPhase({ name: 'reading', progress: 0, status: 'Preparing' });
    try {
      let used = adj;
      let canvas = renderAdjusted(source, used, 'ocr');
      let result: OcrResult = await recognizeImage(canvas, (f, s) => setPhase({ name: 'reading', progress: f * 0.9, status: s }));
      // Hardly anything readable: the photo may be sideways or upside down. Try the likely turns once.
      if (readability(result) < 6) {
        // A wide picture is most likely turned a quarter; a tall one upside down. Try those first and
        // stop as soon as one reads clearly.
        const turns = (canvas.width > canvas.height ? [90, 270, 180] : [180, 90, 270]) as Adjustments['rotation'][];
        for (const turn of turns) {
          if (readability(result) >= 12) break;
          setPhase({ name: 'reading', progress: 0.92, status: 'Trying another angle' });
          const tryAdj: Adjustments = { ...adj, rotation: ((adj.rotation + turn) % 360) as Adjustments['rotation'] };
          const c = renderAdjusted(source, tryAdj, 'ocr');
          const r = await recognizeImage(c);
          if (readability(r) > readability(result) * 1.5 + 2) {
            result = r;
            canvas = c;
            used = tryAdj;
          }
        }
        if (used !== adj) setAdj(used);
      }
      setProcessed(canvas);
      const p = parseReceiptText(result.text, { currency, today, lines: result.lines, knownMerchants });
      setRawText(result.text);
      setOcrConfidence(result.confidence / 100);
      setParsed(p);
      setDraft(toDraft(p));
      setPhase({ name: 'review' });
    } catch (e) {
      setError(
        e instanceof Error && e.message === 'ocr-timeout'
          ? 'Reading the receipt took too long. Try cropping it closer, or enter it by hand with Add transaction.'
          : 'Text recognition failed on this device. Try again, or enter the receipt by hand with Add transaction.',
      );
      setPhase({ name: 'adjust' });
    }
  }

  /** Category for a merchant: your own rule, then what you chose for this shop before, then keywords. */
  function categoryFor(merchant: string): string | null {
    if (!merchant) return defaultCategoryFor('expense', data.categories);
    const rule = categorise({ type: '', description: merchant, direction: 'debit' }, userRules);
    if (rule.reason?.startsWith('Your rule')) return resolveCategory(rule.category, data.categories) ?? defaultCategoryFor('expense', data.categories);
    const key = merchantKey(merchant);
    const previous = data.transactions
      .filter((t) => t.kind === 'expense' && t.category_id && t.merchant && merchantKey(t.merchant) === key)
      .sort((a, b) => (a.txn_date < b.txn_date ? 1 : -1))[0];
    if (previous?.category_id && data.categories.some((c) => c.id === previous.category_id)) return previous.category_id;
    return resolveCategory(rule.category, data.categories) ?? defaultCategoryFor('expense', data.categories);
  }

  function toDraft(p: ParsedReceipt): Draft {
    // Keep the user's own spelling for a shop they have recorded before.
    const merchant = p.merchant ? (matchKnownName(p.merchant, knownMerchants) ?? p.merchant) : '';
    const categoryId = categoryFor(merchant);
    const trip = tripParam && data.trips.some((t) => t.id === tripParam) ? tripParam : '';
    return {
      merchant,
      date: p.date ?? '',
      total: p.total,
      currency: p.currency,
      kind: 'expense',
      categoryId,
      paymentMethod: paymentMethodFromReceipt(p.paymentMethod),
      note: '',
      tripId: trip,
      householdId: '',
      items: p.items.map((i) => ({ key: itemKey++, name: i.name.slice(0, 120), quantity: i.quantity, total: i.total, categoryId: null })),
      subtotal: p.subtotal,
      serviceCharge: p.serviceCharge,
      tax: p.tax,
      taxLabel: p.taxLabel ?? 'Tax',
      taxInclusive: p.taxInclusive,
      discount: p.discount,
      rounding: p.rounding,
    };
  }

  // Possible duplicates: the same amount on or near this date already saved (e.g. from a statement).
  const duplicates: Transaction[] = useMemo(() => {
    if (!draft?.total || !draft.date) return [];
    const from = addDays(draft.date, -3);
    const to = addDays(draft.date, 3);
    return data.transactions.filter((t) => t.amount === draft.total && t.currency === draft.currency && t.txn_date >= from && t.txn_date <= to && t.kind === 'expense').slice(0, 5);
  }, [draft?.total, draft?.date, draft?.currency, data.transactions]);
  // The same receipt saved before: same shop, same day, same amount, and it came from a receipt.
  const sameReceipt = useMemo(() => {
    if (!draft?.merchant.trim()) return null;
    const key = merchantKey(draft.merchant);
    return duplicates.find((t) => t.source === 'receipt' && t.txn_date === draft.date && t.merchant && merchantKey(t.merchant) === key) ?? null;
  }, [duplicates, draft?.merchant, draft?.date]);

  if (phase.name === 'camera') return <CameraView onCancel={() => setPhase({ name: 'pick' })} onCapture={(c) => (setSource(c), setAdj(NO_ADJUSTMENTS), setPhase({ name: 'adjust' }))} onFallback={() => (setPhase({ name: 'pick' }), fileRef.current?.click())} />;

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  // One-tap corrections when the shop name was hard to read.
  const merchantChoices =
    parsed && draft && (!parsed.merchant || parsed.merchantConfidence < MERCHANT_SURE)
      ? [...new Set([parsed.merchant, ...parsed.merchantAlternatives].filter((m): m is string => !!m).map((m) => matchKnownName(m, knownMerchants) ?? m))].slice(0, 4)
      : [];
  function pickMerchant(m: string) {
    setDraft((d) => (d ? { ...d, merchant: m, categoryId: categoryFor(m) } : d));
  }
  const itemsTotal = draft ? draft.items.reduce((n, i) => n + (i.total ?? 0), 0) : 0;
  const extras = draft ? (draft.serviceCharge ?? 0) + (draft.taxInclusive ? 0 : (draft.tax ?? 0)) - (draft.discount ?? 0) + (draft.rounding ?? 0) : 0;
  const errors = draft ? validate(draft) : [];
  const blockedAsDuplicate = !!sameReceipt && !attachTo && !confirmDifferent;

  async function save() {
    if (!draft || errors.length || saving || blockedAsDuplicate) return;
    setSaving(true);
    setError(null);
    let imagePath: string | null = null;
    try {
      if (keepImage && processed) {
        const unenhanced = source ? renderAdjusted(source, { ...adj, enhance: false }, 2000) : processed;
        imagePath = await uploadReceiptImage(await toJpeg(unenhanced));
      }
      const payload = buildPayload(draft, ocrConfidence, parsed, imagePath, parsed?.paymentMethod ?? null);
      if (attachTo) await attachReceipt(attachTo, payload);
      else await saveReceipt(payload);
      await reload();
      toast(attachTo ? 'Receipt added to the existing transaction.' : 'Receipt saved.', 'ok');
      if (tripParam && draft.tripId === tripParam) router.push(`/trips?open=${tripParam}`);
      else reset();
    } catch (e) {
      if (imagePath) await removeReceiptImage(imagePath).catch(() => {});
      setError(e instanceof Error ? e.message : 'The receipt could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHead
        title="Scan a receipt"
        subtitle="Text is read on this device. Nothing is saved until you check the details and press Save."
        actions={
          phase.name !== 'pick' ? (
            <button type="button" className="secondary" onClick={reset}>
              Start over
            </button>
          ) : undefined
        }
      />
      {error && <Alert kind="error">{error}</Alert>}

      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (void onFile(e.target.files?.[0]), (e.target.value = ''))} />

      {phase.name === 'pick' && (
        <div className="grid grid-2">
          <button type="button" className="card pick-card" onClick={() => setPhase({ name: 'camera' })}>
            <Icon name="camera" size={28} />
            <strong>Use the camera</strong>
            <span className="muted small">Line the receipt up in the frame and take a photo.</span>
          </button>
          <button type="button" className="card pick-card" onClick={() => fileRef.current?.click()}>
            <Icon name="image" size={28} />
            <strong>Choose a photo</strong>
            <span className="muted small">A photo or screenshot of a receipt from this device.</span>
          </button>
          <p className="muted small" style={{ gridColumn: '1 / -1', margin: 0 }}>
            {data.profile.receipt_retention === 'keep'
              ? 'Your settings keep a copy of receipt photos in private storage. You can change that for each receipt.'
              : 'Photos are not stored: they are discarded after the text is read. You can choose to keep a copy for each receipt, or change the default in Settings → Privacy.'}
          </p>
        </div>
      )}

      {phase.name === 'adjust' && source && <AdjustView source={source} adj={adj} onChange={setAdj} onRead={() => void read()} />}

      {phase.name === 'reading' && (
        <div className="card row nowrap" style={{ gap: 14, alignItems: 'center' }}>
          {hazel && <Mascot size={72} mood="thinking" busy />}
          <div className="stack-sm grow" role="status" aria-live="polite" style={{ minWidth: 0 }}>
            <strong>Reading the receipt…</strong>
            <Progress value={phase.progress} max={1} label="Text recognition progress" />
            <span className="muted small">{phase.status ? phase.status[0].toUpperCase() + phase.status.slice(1) : 'Working'} · this happens on your device</span>
          </div>
        </div>
      )}

      {phase.name === 'review' && draft && parsed && (
        <form
          className="main-aside"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="stack">
            {parsed.warnings.length > 0 && (
              <Alert kind="warn">
                <strong>Please check:</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {parsed.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <section className="card stack" aria-labelledby="rc-details">
              <h2 id="rc-details" className="card-title">
                Details
              </h2>
              <div className="grid grid-2">
                <Field
                  label={
                    <>
                      Shop or merchant{' '}
                      {parsed.merchant && parsed.merchantConfidence < MERCHANT_SURE && draft.merchant === parsed.merchant && <span className="badge warn">Check this</span>}
                    </>
                  }
                  htmlFor="rc-merchant"
                  hint={knownMerchants.includes(draft.merchant) ? 'Matches a shop you have saved before.' : undefined}
                >
                  <input id="rc-merchant" value={draft.merchant} maxLength={120} required placeholder="e.g. KOI Thé" onChange={(e) => set('merchant', e.target.value)} />
                  {merchantChoices.length > 0 && (
                    <div className="choices suggest-row" role="group" aria-label="Suggested shop names">
                      <span className="small muted">Did you mean</span>
                      {merchantChoices.map((m) => (
                        <button key={m} type="button" className="choice small" aria-pressed={draft.merchant === m} onClick={() => pickMerchant(m)}>
                          {m}
                        </button>
                      ))}
                    </div>
                  )}
                </Field>
                <Field label="Date" htmlFor="rc-date">
                  <input id="rc-date" type="date" value={draft.date} max={today} required onChange={(e) => set('date', e.target.value)} />
                </Field>
                <Field label={`Total${parsed.totalEstimated ? ' (added up — check it)' : ''}`} htmlFor="rc-total">
                  <MoneyInput id="rc-total" value={draft.total} onChange={(v) => set('total', v)} />
                </Field>
                <Field label="Currency" htmlFor="rc-cur">
                  <CurrencySelect id="rc-cur" value={draft.currency} onChange={(v) => set('currency', v)} />
                </Field>
                <Field label="Category" htmlFor="rc-cat">
                  <CategoryPicker id="rc-cat" categories={data.categories} kind="expense" value={draft.categoryId} onChange={(v) => set('categoryId', v)} />
                </Field>
                <Field label="Paid with" htmlFor="rc-pay">
                  <select id="rc-pay" value={draft.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value)}>
                    <option value="">Not recorded</option>
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {(parsed.time || parsed.reference || parsed.paymentMethod) && (
                <p className="small muted receipt-facts">
                  {parsed.time && <span>Time on receipt {parsed.time}</span>}
                  {parsed.reference && <span>Receipt no. {parsed.reference}</span>}
                  {parsed.paymentMethod && <span>Paid by {parsed.paymentMethod}</span>}
                </p>
              )}
              <Segmented
                label="Type"
                value={draft.kind}
                onChange={(v) => set('kind', v)}
                options={[
                  { value: 'expense', label: 'Purchase' },
                  { value: 'refund', label: 'Refund' },
                ]}
              />
              <div className="grid grid-2">
                {trips.length > 0 && (
                  <Field label="Part of a trip?" htmlFor="rc-trip">
                    <select id="rc-trip" value={draft.tripId} onChange={(e) => set('tripId', e.target.value)}>
                      <option value="">No trip</option>
                      {trips.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {writableHouseholds.length > 0 && !attachTo && (
                  <Field label="Joint expense?" htmlFor="rc-joint" hint="Joint expenses are visible to the members of that space.">
                    <select id="rc-joint" value={draft.householdId} onChange={(e) => set('householdId', e.target.value)}>
                      <option value="">No — just mine</option>
                      {writableHouseholds.map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
              <Field label="Note (optional)" htmlFor="rc-note">
                <input id="rc-note" value={draft.note} maxLength={500} onChange={(e) => set('note', e.target.value)} />
              </Field>
            </section>

            <section className="card stack" aria-labelledby="rc-items">
              <div className="row between">
                <h2 id="rc-items" className="card-title">
                  Items ({draft.items.length})
                </h2>
                <button type="button" className="secondary small" onClick={() => set('items', [...draft.items, { key: itemKey++, name: '', quantity: 1, total: null, categoryId: null }])}>
                  <Icon name="plus" size={16} /> Add item
                </button>
              </div>
              {draft.items.length === 0 && <p className="muted small">No item lines were recognised. You can add them, or save the total on its own.</p>}
              <ul className="item-list">
                {draft.items.map((it, idx) => (
                  <li key={it.key} className="item-row">
                    <input aria-label={`Item ${idx + 1} name`} value={it.name} maxLength={120} placeholder="Item" onChange={(e) => set('items', draft.items.map((x) => (x.key === it.key ? { ...x, name: e.target.value } : x)))} />
                    <input
                      aria-label={`Item ${idx + 1} quantity`}
                      type="number"
                      min={1}
                      step="any"
                      inputMode="decimal"
                      className="qty"
                      value={it.quantity}
                      onChange={(e) => set('items', draft.items.map((x) => (x.key === it.key ? { ...x, quantity: Number(e.target.value) || 1 } : x)))}
                    />
                    <MoneyInput ariaLabel={`Item ${idx + 1} amount`} className="amt" value={it.total} allowNegative onChange={(v) => set('items', draft.items.map((x) => (x.key === it.key ? { ...x, total: v } : x)))} />
                    <CategoryPicker ariaLabel={`Item ${idx + 1} category`} categories={data.categories} kind="expense" allowNone="Same as receipt" value={it.categoryId} onChange={(v) => set('items', draft.items.map((x) => (x.key === it.key ? { ...x, categoryId: v } : x)))} />
                    <button type="button" className="ghost danger icon-btn" aria-label={`Remove item ${idx + 1}`} onClick={() => set('items', draft.items.filter((x) => x.key !== it.key))}>
                      <Icon name="trash" size={16} />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="grid grid-2">
                <Field label="Service charge" htmlFor="rc-svc">
                  <MoneyInput id="rc-svc" value={draft.serviceCharge} onChange={(v) => set('serviceCharge', v)} />
                </Field>
                <Field label={draft.taxLabel || 'Tax'} htmlFor="rc-tax">
                  <MoneyInput id="rc-tax" value={draft.tax} onChange={(v) => set('tax', v)} />
                </Field>
                <Field label="Discount on the bill" htmlFor="rc-disc">
                  <MoneyInput id="rc-disc" value={draft.discount} onChange={(v) => set('discount', v)} />
                </Field>
                <Field label="Rounding" htmlFor="rc-round">
                  <MoneyInput id="rc-round" value={draft.rounding} allowNegative onChange={(v) => set('rounding', v)} />
                </Field>
              </div>
              <Toggle checked={draft.taxInclusive} onChange={(v) => set('taxInclusive', v)} label={`Prices already include ${draft.taxLabel || 'tax'}`} />
              {draft.items.length > 0 && draft.total != null && (
                <p className={`small ${itemsTotal + extras === draft.total ? 'muted' : ''}`} role="status">
                  Items {fmt(itemsTotal, draft.currency)}
                  {extras !== 0 && ` + charges, tax and adjustments ${fmt(extras, draft.currency, { sign: true })}`} = {fmt(itemsTotal + extras, draft.currency)}.{' '}
                  {itemsTotal + extras === draft.total ? (
                    <span className="badge good">Matches the total</span>
                  ) : (
                    <span className="badge warn">{fmt(draft.total - itemsTotal - extras, draft.currency, { sign: true })} different from the total</span>
                  )}
                </p>
              )}
            </section>
          </div>

          <aside className="stack">
            {processed && <ReceiptPreview canvas={processed} />}
            <section className="card stack-sm">
              <h2 className="card-title">Confidence</h2>
              <Progress value={parsed.confidence} max={1} tone={parsed.confidence < 0.6 ? 'warn' : undefined} label="Receipt reading confidence" />
              <p className="small muted" style={{ margin: 0 }}>
                {Math.round(parsed.confidence * 100)}% — based on whether a date, shop and printed total were found and the figures add up.
              </p>
              <details>
                <summary className="small">Recognised text</summary>
                <pre className="code-preview">{rawText}</pre>
              </details>
            </section>
            {sameReceipt && !attachTo && (
              <Alert kind="warn">
                <strong>You may have saved this receipt already.</strong> “{sameReceipt.merchant}” on {sameReceipt.txn_date} for {fmt(sameReceipt.amount, sameReceipt.currency)} came from a receipt too.
                <label className="checkbox" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={confirmDifferent} onChange={(e) => setConfirmDifferent(e.target.checked)} /> It&apos;s a different purchase. Save it anyway.
                </label>
              </Alert>
            )}
            {duplicates.length > 0 && (
              <section className="card stack-sm" aria-labelledby="rc-dupes">
                <h2 id="rc-dupes" className="card-title">
                  Already recorded?
                </h2>
                <p className="small muted" style={{ margin: 0 }}>
                  You already have {duplicates.length === 1 ? 'a transaction' : 'transactions'} for {fmt(draft.total ?? 0, draft.currency)} around this date. Add the receipt to it instead of creating a second one.
                </p>
                <div className="stack-sm" role="radiogroup" aria-label="Where to save the receipt">
                  <label className="radio-row">
                    <input type="radio" name="attach" checked={!attachTo} onChange={() => setAttachTo('')} />
                    <span>Save as a new transaction</span>
                  </label>
                  {duplicates.map((t) => (
                    <label key={t.id} className="radio-row">
                      <input type="radio" name="attach" checked={attachTo === t.id} onChange={() => setAttachTo(t.id)} />
                      <span>
                        Add to “{t.merchant ?? t.description}” on {t.txn_date}
                      </span>
                    </label>
                  ))}
                </div>
              </section>
            )}
            <section className="card stack-sm">
              <Toggle
                checked={keepImage}
                onChange={setKeepImage}
                label="Keep a copy of the photo"
                hint={keepImage ? 'Stored in your private storage; only you can open it. Delete it any time.' : 'The photo is discarded once you save. Only the details above are kept.'}
              />
              {errors.length > 0 && (
                <ul className="small" style={{ margin: 0, paddingLeft: 18, color: 'var(--bad)' }}>
                  {errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}
              <button type="submit" disabled={saving || errors.length > 0 || blockedAsDuplicate} aria-busy={saving || undefined}>
                {saving ? 'Saving…' : attachTo ? 'Add receipt to transaction' : 'Save receipt'}
              </button>
              <Link href="/transactions" className="button ghost small">
                Cancel
              </Link>
            </section>
          </aside>
        </form>
      )}
    </>
  );
}

function validate(d: Draft): string[] {
  const out: string[] = [];
  if (!d.merchant.trim()) out.push('Add the shop or merchant.');
  if (!d.date) out.push('Choose the date of purchase.');
  if (d.total === 0) out.push('The total is 0.00, so there is nothing to save as spending. If you paid, enter the amount.');
  else if (d.total == null || d.total < 0) out.push('Enter the total paid.');
  if (d.items.some((i) => !i.name.trim())) out.push('Every item needs a name (or remove the empty line).');
  if (d.items.some((i) => i.total == null)) out.push('Every item needs an amount.');
  if (d.items.length > 190) out.push('A receipt can have at most 190 item lines.');
  if ((d.tax ?? 0) < 0 || (d.discount ?? 0) < 0 || (d.serviceCharge ?? 0) < 0) out.push('Tax, discount and service charge cannot be negative.');
  return out;
}

function buildPayload(d: Draft, ocrConfidence: number | null, parsed: ParsedReceipt | null, imagePath: string | null, printedPayment: string | null): ReceiptPayload {
  const items: ReceiptPayload['items'] = d.items.map((i) => ({
    name: i.name.trim(),
    quantity: i.quantity > 0 ? i.quantity : 1,
    unit_price: i.quantity > 1 && i.total != null ? Math.round(i.total / i.quantity) : i.total,
    amount: i.total ?? 0,
    line_type: (i.total ?? 0) < 0 ? 'discount' : 'item',
    category_id: i.categoryId,
  }));
  if (d.serviceCharge) items.push({ name: 'Service charge', quantity: 1, unit_price: null, amount: d.serviceCharge, line_type: 'service', category_id: null });
  if (d.tax && !d.taxInclusive) items.push({ name: d.taxLabel || 'Tax', quantity: 1, unit_price: null, amount: d.tax, line_type: 'tax', category_id: null });
  if (d.discount) items.push({ name: 'Discount', quantity: 1, unit_price: null, amount: -d.discount, line_type: 'discount', category_id: null });
  if (d.rounding) items.push({ name: 'Rounding', quantity: 1, unit_price: null, amount: d.rounding, line_type: 'other', category_id: null });
  const confidence = parsed ? Math.round(Math.min(parsed.confidence, ocrConfidence ?? 1) * 100) / 100 : ocrConfidence;
  return {
    txn_date: d.date,
    merchant: d.merchant.trim().slice(0, 120),
    description: d.merchant.trim().slice(0, 200),
    amount: d.total ?? 0,
    currency: d.currency,
    kind: d.kind,
    category_id: d.categoryId,
    payment_method: d.paymentMethod || null,
    // The receipt row keeps what was printed ("NETS QR") when it agrees with the choice above.
    receipt_payment: printedPayment && paymentMethodFromReceipt(printedPayment) === d.paymentMethod ? printedPayment.slice(0, 30) : null,
    note: d.note.trim() || null,
    trip_id: d.tripId || null,
    household_id: d.householdId || null,
    subtotal: d.subtotal,
    tax: d.tax,
    discount: d.discount,
    ocr_confidence: confidence,
    image_path: imagePath,
    items,
  };
}

function ReceiptPreview({ canvas }: { canvas: HTMLCanvasElement }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    canvas.toBlob((b) => {
      if (!b) return;
      u = URL.createObjectURL(b);
      setUrl(u);
    }, 'image/jpeg');
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [canvas]);
  if (!url) return null;
  return (
    <section className="card">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="The receipt photo, as read" className="receipt-preview" />
    </section>
  );
}

function AdjustView({ source, adj, onChange, onRead }: { source: ImageSource; adj: Adjustments; onChange: (a: Adjustments) => void; onRead: () => void }) {
  const canvasRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = canvasRef.current;
    if (!host) return;
    const c = renderAdjusted(source, adj, 900);
    c.className = 'receipt-preview';
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', 'Preview of the adjusted receipt photo');
    host.replaceChildren(c);
  }, [source, adj]);
  const crop = (k: keyof Adjustments['crop'], v: number) => onChange({ ...adj, crop: { ...adj.crop, [k]: v } });
  return (
    <div className="main-aside">
      <section className="card" aria-label="Preview">
        <div ref={canvasRef} className="receipt-stage" />
      </section>
      <aside className="card stack">
        <div className="btn-row">
          <button type="button" className="secondary" onClick={() => onChange({ ...adj, rotation: ((adj.rotation + 270) % 360) as Adjustments['rotation'] })}>
            <Icon name="rotate-ccw" size={18} /> Rotate left
          </button>
          <button type="button" className="secondary" onClick={() => onChange({ ...adj, rotation: ((adj.rotation + 90) % 360) as Adjustments['rotation'] })}>
            <Icon name="rotate-cw" size={18} /> Rotate right
          </button>
        </div>
        <fieldset className="stack-sm">
          <legend className="small">Trim the edges</legend>
          {(['top', 'bottom', 'left', 'right'] as const).map((k) => (
            <label key={k} className="range-row small">
              <span>{k[0].toUpperCase() + k.slice(1)}</span>
              <input type="range" min={0} max={45} value={adj.crop[k]} onChange={(e) => crop(k, Number(e.target.value))} />
              <span className="num">{adj.crop[k]}%</span>
            </label>
          ))}
        </fieldset>
        <Toggle checked={adj.enhance} onChange={(v) => onChange({ ...adj, enhance: v })} label="Enhance contrast" hint="Makes faded receipts easier to read." />
        <button type="button" onClick={onRead}>
          <Icon name="scan" size={18} /> Read receipt
        </button>
      </aside>
    </div>
  );
}

function CameraView({ onCapture, onCancel, onFallback }: { onCapture: (c: HTMLCanvasElement) => void; onCancel: () => void; onFallback: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setProblem("This browser can't open the camera here. Choose a photo instead (on a phone this can open the camera app).");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          void v.play().then(() => setReady(true));
        }
      })
      .catch((e: unknown) => {
        const name = e instanceof DOMException ? e.name : '';
        setProblem(name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in your browser settings, or choose a photo instead.' : 'No camera could be opened. Choose a photo instead.');
      });
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <>
      <PageHead title="Scan a receipt" subtitle="Fill the frame with the receipt, in good light, then take the photo." />
      {problem ? (
        <div className="card stack">
          <Alert kind="warn">{problem}</Alert>
          <div className="btn-row">
            <button type="button" onClick={onFallback}>
              Choose a photo
            </button>
            <button type="button" className="secondary" onClick={onCancel}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <div className="camera-wrap">
          <video ref={videoRef} playsInline muted className="camera-video" aria-label="Camera preview" />
          <div className="camera-guide" aria-hidden="true" />
          <div className="camera-bar">
            <button type="button" className="secondary" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="shutter" aria-label="Take photo" disabled={!ready} onClick={() => videoRef.current && onCapture(captureFrame(videoRef.current))}>
              <Icon name="camera" size={26} />
            </button>
            <span style={{ width: 80 }} aria-hidden="true" />
          </div>
        </div>
      )}
    </>
  );
}
