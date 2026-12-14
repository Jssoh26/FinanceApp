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
import type { ParsedReceipt, ReceiptField } from '@/lib/receipt';
import { readReceipt, UnreadableReceiptError } from '@/lib/receiptRead';
import { headerAliasKey, MERCHANT_SURE, type LearnedAlias } from '@/lib/receiptMerchant';
import { matchKnownName, merchantKey } from '@/lib/merchant';
import { PAYMENT_METHODS, paymentMethodFromReceipt } from '@/lib/labels';
import { captureFrame, loadImage, NO_ADJUSTMENTS, renderAdjusted, toJpeg, type Adjustments, type ImageSource } from '@/lib/image';
import { categorise, type UserRule } from '@/lib/rules';
import { resolveCategory } from '@/lib/review';
import { attachReceipt, loadMerchantAliases, rememberMerchantAliases, removeReceiptImage, saveReceipt, uploadReceiptImage, type ReceiptPayload } from '@/lib/data';
import { addDays } from '@/lib/dates';
import type { Cents } from '@/lib/money';
import type { Transaction } from '@/lib/types';

type Phase = { name: 'pick' } | { name: 'camera' } | { name: 'adjust' } | { name: 'reading'; progress: number; status: string } | { name: 'unreadable'; careful: boolean } | { name: 'review' };

/** How the last reading went, for the review screen. */
interface ReadInfo {
  steps: string[];
  passes: number;
  careful: boolean;
}

/** Where the suggested category came from; only a guess from the receipt itself is flagged. */
type CategorySource = 'rule' | 'history' | 'receipt' | 'keywords' | 'none';

interface ItemDraft {
  key: number;
  name: string;
  quantity: number;
  total: Cents | null;
  categoryId: string | null;
  /** Fees and tips are kept as their own lines so the parts still add up to the total. */
  lineType?: 'other';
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
  /** Discount on the whole bill (line discounts are already taken off each item). */
  discount: Cents | null;
  /** Discounts printed under items, recorded on the receipt row only. */
  lineDiscount: Cents;
  rounding: Cents | null;
}

let itemKey = 1;

const FIELD_ORDER: ReceiptField[] = ['total', 'merchant', 'date', 'currency', 'tax', 'category', 'items', 'payment'];
const FIELD_LABEL: Record<ReceiptField, string> = { total: 'total', merchant: 'shop', date: 'date', currency: 'currency', tax: 'tax', category: 'category', items: 'items', payment: 'payment method' };
const listWords = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Which reading field a draft field corresponds to (editing it clears its "Check this" flag). */
const FIELD_OF: Partial<Record<keyof Draft, ReceiptField>> = {
  merchant: 'merchant',
  date: 'date',
  total: 'total',
  currency: 'currency',
  tax: 'tax',
  categoryId: 'category',
  paymentMethod: 'payment',
  items: 'items',
};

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
  const [readInfo, setReadInfo] = useState<ReadInfo | null>(null);
  // Fields the user has changed: their "Check this" flag goes away.
  const [touched, setTouched] = useState<ReadonlySet<ReceiptField>>(new Set());
  const [categorySource, setCategorySource] = useState<CategorySource>('none');
  // Shop names this user taught the scanner by correcting earlier receipts (private to them).
  const [aliases, setAliases] = useState<LearnedAlias[]>([]);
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

  useEffect(() => {
    let live = true;
    loadMerchantAliases()
      .then((a) => live && setAliases(a))
      .catch((e: unknown) => {
        // Scanning still works without them; say so in the console rather than block the page.
        console.warn('Learned shop names could not be loaded:', e instanceof Error ? e.message : 'unknown error');
      });
    return () => {
      live = false;
    };
  }, []);

  const writableHouseholds = data.households.filter((h) => data.members.some((m) => m.household_id === h.id && m.user_id === data.userId && (m.role === 'admin' || m.role === 'adult')));
  const trips = data.trips.filter((t) => t.status !== 'cancelled');

  const reset = useCallback(() => {
    setPhase({ name: 'pick' });
    setSource(null);
    setProcessed(null);
    setParsed(null);
    setDraft(null);
    setRawText('');
    setReadInfo(null);
    setTouched(new Set());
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

  async function read(careful = false) {
    if (!source) return;
    setError(null);
    setPhase({ name: 'reading', progress: 0, status: 'Preparing' });
    try {
      const r = await readReceipt(source, adj, {
        parse: { currency, today, knownMerchants, aliases },
        careful,
        onProgress: (p) => setPhase({ name: 'reading', progress: p.fraction, status: p.status }),
      });
      setProcessed(r.photo);
      setRawText(r.text);
      setOcrConfidence(r.ocrConfidence);
      setParsed(r.parsed);
      setReadInfo({ steps: r.steps, passes: r.passes, careful });
      setTouched(new Set());
      setAttachTo('');
      setConfirmDifferent(false);
      setDraft(toDraft(r.parsed));
      setPhase({ name: 'review' });
    } catch (e) {
      if (e instanceof UnreadableReceiptError) {
        setPhase({ name: 'unreadable', careful });
        return;
      }
      setError(
        e instanceof Error && e.message === 'ocr-timeout'
          ? 'Reading the receipt took too long. Try cropping it closer, or enter it by hand with Add transaction.'
          : 'Text recognition failed on this device. Try again, or enter the receipt by hand with Add transaction.',
      );
      setPhase({ name: 'adjust' });
    }
  }

  /** A top-level category of the user's for a system key ("groceries"), if they still have it. */
  function categoryByKey(key: string | null | undefined): string | null {
    if (!key) return null;
    return data.categories.find((c) => !c.archived && !c.parent_id && c.system_key === key)?.id ?? null;
  }

  /**
   * Category for a receipt: your own rule, then what you chose for this shop before, then what the
   * receipt itself suggests (shop type and items), then keywords in the name.
   */
  function categoryFor(merchant: string, p: ParsedReceipt | null): { id: string | null; source: CategorySource } {
    const fallback = defaultCategoryFor('expense', data.categories);
    const fromReceipt = p && p.categoryKey && p.categoryKey !== 'other' ? categoryByKey(p.categoryKey) : null;
    if (!merchant) return fromReceipt ? { id: fromReceipt, source: 'receipt' } : { id: fallback, source: 'none' };
    const rule = categorise({ type: '', description: merchant, direction: 'debit' }, userRules);
    if (rule.reason?.startsWith('Your rule')) {
      const id = resolveCategory(rule.category, data.categories);
      if (id) return { id, source: 'rule' };
    }
    const key = merchantKey(merchant);
    const previous = data.transactions
      .filter((t) => t.kind === 'expense' && t.category_id && t.merchant && merchantKey(t.merchant) === key)
      .sort((a, b) => (a.txn_date < b.txn_date ? 1 : -1))[0];
    if (previous?.category_id && data.categories.some((c) => c.id === previous.category_id && !c.archived)) return { id: previous.category_id, source: 'history' };
    if (fromReceipt) return { id: fromReceipt, source: 'receipt' };
    const byKeywords = resolveCategory(rule.category, data.categories);
    return byKeywords ? { id: byKeywords, source: 'keywords' } : { id: fallback, source: 'none' };
  }

  function toDraft(p: ParsedReceipt): Draft {
    // Keep the user's own spelling for a shop they have recorded before.
    // A name the user taught the scanner is used exactly as they wrote it.
    const merchant = p.merchant ? (p.merchantSource === 'learned' ? p.merchant : (matchKnownName(p.merchant, knownMerchants) ?? p.merchant)) : '';
    const category = categoryFor(merchant, p);
    setCategorySource(category.source);
    const trip = tripParam && data.trips.some((t) => t.id === tripParam) ? tripParam : '';
    const lineDiscount = p.items.reduce((n, i) => n + (i.discount || 0), 0);
    const items: ItemDraft[] = p.items.map((i) => {
      // Mixed baskets: an item that looks like a different kind of spending gets its own category.
      const own = i.categoryKey ? categoryByKey(i.categoryKey) : null;
      const name = i.variations?.length ? `${i.name} (${i.variations.join(', ')})` : i.name;
      return { key: itemKey++, name: name.slice(0, 120), quantity: i.quantity, total: i.total, categoryId: own && own !== category.id ? own : null };
    });
    for (const f of p.fees) items.push({ key: itemKey++, name: f.label.slice(0, 120), quantity: 1, total: f.amount, categoryId: null, lineType: 'other' });
    if (p.tip) items.push({ key: itemKey++, name: 'Tip', quantity: 1, total: p.tip, categoryId: null, lineType: 'other' });
    const billDiscount = (p.discount ?? 0) - lineDiscount;
    return {
      merchant,
      date: p.date ?? '',
      total: p.total,
      currency: p.currency,
      kind: p.refund ? 'refund' : 'expense',
      categoryId: category.id,
      paymentMethod: paymentMethodFromReceipt(p.paymentMethod),
      note: '',
      tripId: trip,
      householdId: '',
      items,
      subtotal: p.subtotal,
      serviceCharge: p.serviceCharge,
      tax: p.tax,
      taxLabel: p.taxLabel ?? 'Tax',
      taxInclusive: p.taxInclusive,
      discount: billDiscount > 0 ? billDiscount : null,
      lineDiscount,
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

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    const f = FIELD_OF[k];
    if (f) setTouched((t) => (t.has(f) ? t : new Set(t).add(f)));
    setDraft((d) => (d ? { ...d, [k]: v } : d));
  };
  // One-tap corrections when the shop name was hard to read.
  const merchantChoices =
    parsed && draft && (!parsed.merchant || parsed.merchantConfidence < MERCHANT_SURE || parsed.needsReview.includes('merchant'))
      ? [...new Set([parsed.merchant, ...parsed.merchantAlternatives].filter((m): m is string => !!m).map((m) => matchKnownName(m, knownMerchants) ?? m))].slice(0, 4)
      : [];
  function pickMerchant(m: string) {
    const c = categoryFor(m, parsed);
    setCategorySource(c.source);
    setTouched((t) => new Set(t).add('merchant'));
    setDraft((d) => (d ? { ...d, merchant: m, categoryId: c.id } : d));
  }
  /** Still worth a look: the reader wasn't sure and the user hasn't changed it yet. */
  const unsure = (f: ReceiptField): boolean => {
    if (!parsed || touched.has(f)) return false;
    if (f === 'category') return categorySource === 'none' || (categorySource === 'receipt' && parsed.needsReview.includes('category'));
    return parsed.needsReview.includes(f);
  };
  const checkBadge = (f: ReceiptField) => (unsure(f) ? <span className="badge warn">Check this</span> : null);
  const checkNote = (f: ReceiptField) => (unsure(f) ? (parsed?.fields[f].note ?? null) : null);
  const openFields = parsed ? FIELD_ORDER.filter(unsure) : [];
  const missing = parsed ? [parsed.total == null && 'the total', !parsed.merchant && 'the shop name', !parsed.date && 'the date'].filter((x): x is string => !!x) : [];
  // Category and payment method keep their own flag but don't make the reading itself uncertain.
  const readingOpen = openFields.filter((f) => f !== 'category' && f !== 'payment');
  const tier: 'high' | 'medium' | 'low' = !parsed ? 'low' : parsed.confidence >= 0.8 && readingOpen.length === 0 ? 'high' : parsed.confidence >= 0.55 && missing.length === 0 ? 'medium' : 'low';
  const itemsTotal = draft ? draft.items.reduce((n, i) => n + (i.total ?? 0), 0) : 0;
  const extras = draft ? (draft.serviceCharge ?? 0) + (draft.taxInclusive ? 0 : (draft.tax ?? 0)) - (draft.discount ?? 0) + (draft.rounding ?? 0) : 0;
  const errors = draft ? validate(draft) : [];
  const blockedAsDuplicate = !!sameReceipt && !attachTo && !confirmDifferent;

  /** What to remember when the user corrected (or confirmed an unsure) shop name. */
  function aliasesToLearn(d: Draft): LearnedAlias[] {
    const name = d.merchant.trim();
    if (!parsed || !name) return [];
    const changed = merchantKey(name) !== merchantKey(parsed.merchant ?? '');
    if (!changed && parsed.fields.merchant.level === 'high') return [];
    const out: LearnedAlias[] = [];
    if (parsed.taxId) out.push({ kind: 'taxid', key: parsed.taxId, name });
    const header = parsed.merchantEvidence ? headerAliasKey(parsed.merchantEvidence) : '';
    if (header.length >= 3) out.push({ kind: 'header', key: header, name });
    return out;
  }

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
      // The receipt is saved; remembering the shop name is a bonus. If it fails, say so, but don't
      // treat the save as failed.
      const learn = aliasesToLearn(draft);
      if (learn.length) {
        await rememberMerchantAliases(learn)
          .then((ok) => ok && setAliases((old) => [...learn, ...old.filter((a) => !learn.some((l) => l.kind === a.kind && l.key === a.key))]))
          .catch((e: unknown) => toast(`Saved, but the shop name couldn't be remembered for next time: ${e instanceof Error ? e.message : 'unknown error'}`, 'error'));
      }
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

      {phase.name === 'unreadable' && (
        <div className="card stack" role="alert">
          <div className="row nowrap" style={{ gap: 14, alignItems: 'center' }}>
            {hazel && <Mascot size={72} mood="thinking" />}
            <div className="stack-sm grow" style={{ minWidth: 0 }}>
              <strong>No receipt text could be read in this photo.</strong>
              <span className="muted small">
                Nothing was filled in, so nothing is guessed. This usually means the photo is too dark, blurred or taken from too far away. A photo straight above the receipt, in good light, with the receipt filling most of the frame, reads best.
              </span>
            </div>
          </div>
          <div className="btn-row">
            {!phase.careful && (
              <button type="button" onClick={() => void read(true)}>
                <Icon name="scan" size={18} /> Read more carefully
              </button>
            )}
            <button type="button" className="secondary" onClick={() => setPhase({ name: 'adjust' })}>
              Crop or rotate the photo
            </button>
            <button type="button" className="secondary" onClick={reset}>
              Use another photo
            </button>
            <Link href="/transactions?add=1" className="button ghost">
              Enter it by hand
            </Link>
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
                  label={<>Shop or merchant {checkBadge('merchant')}</>}
                  htmlFor="rc-merchant"
                  hint={checkNote('merchant') ?? (knownMerchants.includes(draft.merchant) ? 'Matches a shop you have saved before.' : parsed.merchantSource === 'learned' && draft.merchant === parsed.merchant ? 'The name you gave this shop before.' : undefined)}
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
                <Field label={<>Date {checkBadge('date')}</>} htmlFor="rc-date" hint={checkNote('date')}>
                  <input id="rc-date" type="date" value={draft.date} max={today} required onChange={(e) => set('date', e.target.value)} />
                </Field>
                <Field label={<>{`Total${parsed.totalEstimated ? ' (added up)' : ''}`} {checkBadge('total')}</>} htmlFor="rc-total" hint={checkNote('total') ?? (parsed.totalFromPayment ? 'No total was printed; this is the amount paid.' : undefined)}>
                  <MoneyInput id="rc-total" value={draft.total} onChange={(v) => set('total', v)} />
                </Field>
                <Field label={<>Currency {checkBadge('currency')}</>} htmlFor="rc-cur" hint={checkNote('currency')}>
                  <CurrencySelect id="rc-cur" value={draft.currency} onChange={(v) => set('currency', v)} />
                </Field>
                <Field
                  label={<>Category {checkBadge('category')}</>}
                  htmlFor="rc-cat"
                  hint={categorySource === 'rule' ? 'From your rule for this shop.' : categorySource === 'history' ? 'What you chose for this shop before.' : categorySource === 'receipt' ? (parsed.categoryReason ?? undefined) : undefined}
                >
                  <CategoryPicker id="rc-cat" categories={data.categories} kind="expense" value={draft.categoryId} onChange={(v) => set('categoryId', v)} />
                </Field>
                <Field label={<>Paid with {checkBadge('payment')}</>} htmlFor="rc-pay">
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
              {(parsed.time || parsed.reference || parsed.paymentMethod || parsed.outlet || parsed.taxId) && (
                <p className="small muted receipt-facts">
                  {parsed.outlet && <span>Outlet {parsed.outlet}</span>}
                  {parsed.time && <span>Time on receipt {parsed.time}</span>}
                  {parsed.reference && <span>Receipt no. {parsed.reference}</span>}
                  {parsed.paymentMethod && (
                    <span>
                      Paid by {parsed.payments.length > 1 ? parsed.payments.map((x) => `${x.method} ${fmt(x.amount, draft.currency)}`).join(' + ') : parsed.paymentMethod}
                    </span>
                  )}
                  {parsed.taxId && <span>Reg. no. {parsed.taxId.toUpperCase()}</span>}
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
                  Items ({draft.items.length}) {checkBadge('items')}
                </h2>
                <button type="button" className="secondary small" onClick={() => set('items', [...draft.items, { key: itemKey++, name: '', quantity: 1, total: null, categoryId: null }])}>
                  <Icon name="plus" size={16} /> Add item
                </button>
              </div>
              {draft.items.length === 0 && <p className="muted small">No item lines were recognised. You can add them, or save the total on its own.</p>}
              {checkNote('items') && <p className="small muted">{checkNote('items')}</p>}
              {draft.items.some((i) => i.categoryId) && <p className="small muted">Some items look like a different kind of spending, so they have their own category. Set them back to “Same as receipt” if not.</p>}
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
                <Field label={<>{draft.taxLabel || 'Tax'} {checkBadge('tax')}</>} htmlFor="rc-tax">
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
            <section className="card stack-sm" aria-labelledby="rc-conf">
              <h2 id="rc-conf" className="card-title">
                Confidence
              </h2>
              <Progress value={parsed.confidence} max={1} tone={tier === 'high' ? undefined : 'warn'} label="Receipt reading confidence" />
              <p className="small" style={{ margin: 0 }} role="status">
                {Math.round(parsed.confidence * 100)}% ·{' '}
                {tier === 'high'
                  ? openFields.length
                    ? `Read clearly. Have a quick look at the ${listWords(openFields.map((f) => FIELD_LABEL[f]))} before you save.`
                    : 'Read clearly. Nothing needs checking, but have a quick look before you save.'
                  : tier === 'medium'
                    ? `Mostly clear. Check ${openFields.length === 1 ? 'the field' : `the ${openFields.length} fields`} marked “Check this”: ${listWords(openFields.map((f) => FIELD_LABEL[f]))}.`
                    : `Hard to read${missing.length ? `: couldn't find ${listWords(missing)}` : ''}. Fill in what's missing from the receipt${readInfo && !readInfo.careful ? ', or read it again more carefully' : ''}. Values that were hard to read are marked “Check this”.`}
              </p>
              {readInfo && readInfo.steps.length > 0 && (
                <p className="small muted" style={{ margin: 0 }}>
                  On this device: {readInfo.steps.join(', ')}.
                </p>
              )}
              <div className="btn-row">
                {readInfo && !readInfo.careful && tier !== 'high' && (
                  <button type="button" className="secondary small" onClick={() => void read(true)} title="Reads the photo a few more ways. Replaces the details above.">
                    Read again more carefully
                  </button>
                )}
                <button type="button" className="ghost small" onClick={() => setPhase({ name: 'adjust' })}>
                  Crop or rotate the photo
                </button>
              </div>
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
    line_type: i.lineType ?? ((i.total ?? 0) < 0 ? 'discount' : 'item'),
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
    // Everything taken off: on the bill and under items (items are already net of theirs).
    discount: (d.discount ?? 0) + d.lineDiscount || null,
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
