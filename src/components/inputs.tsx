'use client';

import { useEffect, useState } from 'react';
import { formatPlain, parseAmount, type Cents } from '@/lib/money';
import { monthLabel } from '@/lib/dates';
import type { Category } from '@/lib/types';
import { currencies, currencyName, POPULAR_CURRENCIES } from '@/lib/locale';

/** Dollar input that reports cents (or null when empty). Invalid text is flagged, not silently changed. */
export function MoneyInput({
  value,
  onChange,
  id,
  allowNegative = false,
  allowEmpty = true,
  className,
  ariaLabel,
  placeholder,
}: {
  value: Cents | null;
  onChange: (c: Cents | null) => void;
  id?: string;
  allowNegative?: boolean;
  allowEmpty?: boolean;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
}) {
  const [text, setText] = useState(formatPlain(value));
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    const parsed = parseAmount(text);
    if (parsed !== value) {
      setText(formatPlain(value));
      setInvalid(false);
    }
    // only react to external value changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <input
      id={id}
      className={className}
      inputMode="decimal"
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      placeholder={placeholder ?? (allowEmpty ? '' : '0.00')}
      value={text}
      style={invalid ? { borderColor: 'var(--bad)' } : undefined}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === '') {
          setInvalid(!allowEmpty);
          if (allowEmpty) onChange(null);
          return;
        }
        const c = parseAmount(t);
        const ok = c != null && (allowNegative || c >= 0);
        setInvalid(!ok);
        if (ok) onChange(c);
      }}
    />
  );
}

export function CategorySelect({
  categories,
  value,
  onChange,
  id,
  allowNone,
  ariaLabel,
  disabled,
}: {
  categories: Category[];
  value: string | null;
  onChange: (id: string | null) => void;
  id?: string;
  allowNone?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  return (
    <select id={id} aria-label={ariaLabel} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
      {allowNone !== undefined && <option value="">{allowNone}</option>}
      {categories.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export function MonthSelect({ months, value, onChange, id }: { months: string[]; value: string; onChange: (m: string) => void; id?: string }) {
  const options = Array.from(new Set([value, ...months])).sort().reverse();
  return (
    <div className="row" style={{ flexWrap: 'nowrap' }}>
      <select id={id} aria-label="Month" value={value} onChange={(e) => onChange(e.target.value)} style={{ minWidth: 170 }}>
        {options.map((m) => (
          <option key={m} value={m}>
            {monthLabel(m)}
          </option>
        ))}
      </select>
      <input type="month" aria-label="Pick any month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} style={{ width: 150 }} />
    </div>
  );
}

export function CategoryChip({ name, color }: { name: string; color: string }) {
  return (
    <span className="chip">
      <span className="swatch" style={{ background: color }} aria-hidden />
      {name}
    </span>
  );
}

export function TargetCell({
  value,
  onSave,
  disabled,
  label,
  allowNegative = false,
}: {
  value: Cents | null;
  onSave: (v: Cents | null) => void;
  disabled?: boolean;
  label: string;
  allowNegative?: boolean;
}) {
  const [draft, setDraft] = useState<Cents | null>(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (!disabled && draft !== value) onSave(draft);
  };
  // Saves when the field loses focus or on Enter; Escape restores the saved value.
  return (
    <div
      className="cell-input"
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(value);
      }}
    >
      <MoneyInput value={draft} onChange={setDraft} ariaLabel={label} placeholder="—" allowNegative={allowNegative} />
    </div>
  );
}

/** Category kinds that fit a transaction type. */
export function kindFilter(kind: string): Category['kind'] | null {
  if (kind === 'expense' || kind === 'refund') return 'expense';
  if (kind === 'income') return 'income';
  if (kind === 'savings') return 'savings';
  if (kind === 'debt_payment') return 'debt_payment';
  return null;
}

/** Default category for a transaction type, by catalogue key. */
export function defaultCategoryFor(kind: string, categories: Category[]): string | null {
  const key = kind === 'income' ? 'other_income' : kind === 'savings' ? 'savings' : kind === 'debt_payment' ? 'debt' : kind === 'transfer' ? null : 'other';
  if (!key) return null;
  return categories.find((c) => c.system_key === key && !c.archived)?.id ?? categories.find((c) => c.kind === kindFilter(kind) && !c.archived)?.id ?? null;
}

/** Categories as a two-level list (subcategories under their parent), optionally filtered by kind. */
export function orderedCategories(categories: Category[], kind?: Category['kind'] | null, keepId?: string | null): { cat: Category; depth: number }[] {
  const visible = categories.filter((c) => (!c.archived || c.id === keepId) && (!kind || c.kind === kind || c.id === keepId));
  const tops = visible.filter((c) => !c.parent_id || !visible.some((p) => p.id === c.parent_id)).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const out: { cat: Category; depth: number }[] = [];
  for (const t of tops) {
    out.push({ cat: t, depth: 0 });
    for (const ch of visible.filter((c) => c.parent_id === t.id).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))) out.push({ cat: ch, depth: 1 });
  }
  return out;
}

export function CategoryPicker({
  categories,
  value,
  onChange,
  kind,
  id,
  ariaLabel,
  disabled,
  allowNone,
}: {
  categories: Category[];
  value: string | null;
  onChange: (id: string | null) => void;
  kind?: string;
  id?: string;
  ariaLabel?: string;
  disabled?: boolean;
  allowNone?: string;
}) {
  const filter = kind ? kindFilter(kind) : null;
  const list = orderedCategories(categories, filter, value);
  return (
    <select id={id} aria-label={ariaLabel} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
      {(allowNone !== undefined || !value) && <option value="">{allowNone ?? 'Choose…'}</option>}
      {list.map(({ cat, depth }) => (
        <option key={cat.id} value={cat.id}>
          {depth ? `   ↳ ${cat.name}` : cat.name}
        </option>
      ))}
    </select>
  );
}

/** Currency picker: popular codes first, then every ISO code the browser knows. */
export function CurrencySelect({ value, onChange, id, disabled, ariaLabel }: { value: string; onChange: (c: string) => void; id?: string; disabled?: boolean; ariaLabel?: string }) {
  const all = currencies();
  const popular = POPULAR_CURRENCIES.filter((c) => all.some((x) => x.code === c));
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-label={ariaLabel}>
      <optgroup label="Common">
        {popular.map((c) => (
          <option key={c} value={c}>
            {c} — {currencyName(c)}
          </option>
        ))}
      </optgroup>
      <optgroup label="All currencies">
        {all
          .filter((c) => !popular.includes(c.code))
          .map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} — {c.name}
            </option>
          ))}
      </optgroup>
    </select>
  );
}
