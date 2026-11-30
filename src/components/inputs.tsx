'use client';

import { useEffect, useState } from 'react';
import { formatPlain, parseAmount, type Cents } from '@/lib/money';
import { monthLabel } from '@/lib/dates';
import type { Category } from '@/lib/types';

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
