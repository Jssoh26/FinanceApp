'use client';

import { useMemo } from 'react';
import { checkPhone, countries, countryDefaults, currencies, DATE_FORMATS, formatDate, formatPhoneAsYouType, timeZones, type DateFormat } from '@/lib/locale';
import type { Profile } from '@/lib/types';

export interface ProfileDraft {
  first_name: string;
  last_name: string;
  display_name: string;
  country: string;
  phone_country: string;
  phone: string;
  currency: string;
  time_zone: string;
  date_format: DateFormat;
  month_start_day: number;
}

export function draftFromProfile(p: Profile, fallbackTz: string): ProfileDraft {
  return {
    first_name: p.first_name ?? '',
    last_name: p.last_name ?? '',
    display_name: p.display_name ?? '',
    country: p.country ?? '',
    phone_country: p.phone_country ?? p.country ?? 'SG',
    phone: p.phone_e164 ?? '',
    currency: p.currency || 'SGD',
    time_zone: p.time_zone || fallbackTz,
    date_format: p.date_format || 'DD/MM/YYYY',
    month_start_day: p.month_start_day || 1,
  };
}

/** Validates and converts the draft into a profile patch. */
export function profilePatch(d: ProfileDraft): { patch: Partial<Profile>; errors: Partial<Record<keyof ProfileDraft, string>> } {
  const errors: Partial<Record<keyof ProfileDraft, string>> = {};
  const clean = (s: string, max: number, key: keyof ProfileDraft, label: string) => {
    const v = s.trim();
    if (v.length > max) errors[key] = `${label} can be at most ${max} characters.`;
    return v || null;
  };
  const phone = checkPhone(d.phone, d.phone_country || 'SG');
  if (!phone.ok) errors.phone = phone.error ?? 'Check the phone number.';
  if (!timeZones().includes(d.time_zone) && d.time_zone !== 'UTC') errors.time_zone = 'Choose a time zone from the list.';
  const patch: Partial<Profile> = {
    first_name: clean(d.first_name, 60, 'first_name', 'First name'),
    last_name: clean(d.last_name, 60, 'last_name', 'Last name'),
    display_name: clean(d.display_name, 40, 'display_name', 'Display name'),
    country: d.country || null,
    phone_e164: phone.e164,
    phone_country: phone.e164 ? d.phone_country : null,
    currency: d.currency,
    time_zone: d.time_zone,
    date_format: d.date_format,
    month_start_day: Math.min(28, Math.max(1, d.month_start_day)),
  };
  return { patch, errors };
}

export function ProfileFields({ draft, onChange, errors = {}, compact }: { draft: ProfileDraft; onChange: (d: ProfileDraft) => void; errors?: Partial<Record<keyof ProfileDraft, string>>; compact?: boolean }) {
  const countryList = useMemo(() => countries(), []);
  const zones = useMemo(() => timeZones(), []);
  const set = <K extends keyof ProfileDraft>(k: K, v: ProfileDraft[K]) => onChange({ ...draft, [k]: v });
  const phoneCheck = checkPhone(draft.phone, draft.phone_country || 'SG');
  const err = (k: keyof ProfileDraft) =>
    errors[k] ? (
      <p className="field-error" id={`pf-${k}-err`}>
        {errors[k]}
      </p>
    ) : null;

  function chooseCountry(code: string) {
    const def = countryDefaults(code);
    onChange({ ...draft, country: code, phone_country: draft.phone ? draft.phone_country : code || draft.phone_country, ...(def && !compact ? { currency: def.currency, time_zone: def.timeZone } : {}) });
  }

  return (
    <>
      <div className="field-row">
        <div className="field">
          <label htmlFor="pf-first">First name</label>
          <input id="pf-first" autoComplete="given-name" value={draft.first_name} maxLength={60} onChange={(e) => set('first_name', e.target.value)} aria-invalid={!!errors.first_name || undefined} />
          {err('first_name')}
        </div>
        <div className="field">
          <label htmlFor="pf-last">
            Last name <span className="hint">optional</span>
          </label>
          <input id="pf-last" autoComplete="family-name" value={draft.last_name} maxLength={60} onChange={(e) => set('last_name', e.target.value)} />
          {err('last_name')}
        </div>
      </div>
      <div className="field">
        <label htmlFor="pf-display">
          Display name <span className="hint">what a partner or family member sees if you share</span>
        </label>
        <input id="pf-display" autoComplete="nickname" value={draft.display_name} maxLength={40} onChange={(e) => set('display_name', e.target.value)} />
        {err('display_name')}
      </div>
      <div className="field">
        <label htmlFor="pf-country">Country or region</label>
        <select id="pf-country" autoComplete="country" value={draft.country} onChange={(e) => chooseCountry(e.target.value)}>
          <option value="">Prefer not to say</option>
          {countryList.map((c) => (
            <option key={c.code} value={c.code}>
              {c.flag} {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="pf-phone">
          Mobile number <span className="hint">optional — never shared, used only if you turn on account alerts</span>
        </label>
        <div className="input-prefix">
          <select aria-label="Country calling code" value={draft.phone_country} onChange={(e) => set('phone_country', e.target.value)} style={{ maxWidth: 130 }}>
            {countryList.map((c) => (
              <option key={c.code} value={c.code}>
                {c.flag} {c.callingCode}
              </option>
            ))}
          </select>
          <input
            id="pf-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            value={draft.phone}
            onChange={(e) => set('phone', formatPhoneAsYouType(e.target.value, draft.phone_country || 'SG'))}
            aria-invalid={(!!draft.phone && !phoneCheck.ok) || undefined}
            aria-describedby="pf-phone-help"
          />
        </div>
        <p id="pf-phone-help" className={draft.phone && !phoneCheck.ok ? 'field-error' : 'hint'} aria-live="polite">
          {draft.phone ? (phoneCheck.ok ? `✓ Valid: ${phoneCheck.e164}` : phoneCheck.error) : 'Choose the country code, then type the number.'}
        </p>
        {err('phone')}
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="pf-currency">Main currency</label>
          <select id="pf-currency" value={draft.currency} onChange={(e) => set('currency', e.target.value)}>
            {currencies().map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
          <p className="hint">Totals are shown in this currency. Other currencies are converted with dated rates and marked as estimates.</p>
        </div>
        <div className="field">
          <label htmlFor="pf-tz">Time zone</label>
          <select id="pf-tz" value={draft.time_zone} onChange={(e) => set('time_zone', e.target.value)}>
            {[...new Set([draft.time_zone, ...zones])].map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          {err('time_zone')}
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="pf-datefmt">Date format</label>
          <select id="pf-datefmt" value={draft.date_format} onChange={(e) => set('date_format', e.target.value as DateFormat)}>
            {DATE_FORMATS.map((f) => (
              <option key={f} value={f}>
                {f} ({formatDate('2026-03-04', f)})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pf-msd">
            Budget month starts on <span className="hint">e.g. your payday</span>
          </label>
          <select id="pf-msd" value={draft.month_start_day} onChange={(e) => set('month_start_day', Number(e.target.value))}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                Day {d}
              </option>
            ))}
          </select>
        </div>
      </div>
    </>
  );
}
