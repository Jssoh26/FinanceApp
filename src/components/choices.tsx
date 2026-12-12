'use client';

import { Icon } from './Icon';

/** Single-choice chips (radio semantics). */
export function ChoiceGroup<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: string; icon?: string }[]; value: T | undefined; onChange: (v: T | undefined) => void }) {
  return (
    <fieldset style={{ border: 0, padding: 0, margin: '0 0 18px' }}>
      <legend style={{ fontWeight: 700, marginBottom: 8, fontSize: '0.95rem' }}>{label}</legend>
      <div className="choices" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" className="choice" role="radio" aria-checked={value === o.value} onClick={() => onChange(value === o.value ? undefined : o.value)}>
            {o.icon && <Icon name={o.icon} size={16} />}
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Multiple-choice chips. */
export function MultiChoice({ label, options, value, onChange, hint }: { label: string; options: { value: string; label: string; icon?: string }[]; value: string[]; onChange: (v: string[]) => void; hint?: string }) {
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <fieldset style={{ border: 0, padding: 0, margin: '0 0 18px' }}>
      <legend style={{ fontWeight: 700, marginBottom: 8, fontSize: '0.95rem' }}>{label}</legend>
      {hint && <p className="hint" style={{ marginTop: -4 }}>{hint}</p>}
      <div className="choices">
        {options.map((o) => (
          <button key={o.value} type="button" className="choice" aria-pressed={value.includes(o.value)} onClick={() => toggle(o.value)}>
            {o.icon && <Icon name={o.icon} size={16} />}
            {o.label}
            {value.includes(o.value) && <Icon name="check" size={14} />}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
