/**
 * Countries, calling codes, currencies, time zones, languages and date formats.
 * Phone numbers use libphonenumber-js (country-aware parsing, formatting and validation).
 */
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, AsYouType, type CountryCode } from 'libphonenumber-js/min';

export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'D MMM YYYY';
export const DATE_FORMATS: DateFormat[] = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'D MMM YYYY'];

const regionNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const currencyNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'currency' }) : null;
const languageNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'language' }) : null;

export interface CountryOption {
  code: CountryCode;
  name: string;
  callingCode: string;
  flag: string;
}

function flagOf(code: string): string {
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

let countryCache: CountryOption[] | null = null;
export function countries(): CountryOption[] {
  if (!countryCache) {
    countryCache = getCountries()
      .map((code) => ({ code, name: regionNames?.of(code) ?? code, callingCode: `+${getCountryCallingCode(code)}`, flag: flagOf(code) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  return countryCache;
}

export function countryName(code: string | null | undefined): string {
  if (!code) return '';
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Common currencies first, then every ISO 4217 code the runtime knows. */
export const POPULAR_CURRENCIES = ['SGD', 'USD', 'MYR', 'EUR', 'GBP', 'JPY', 'CNY', 'AUD', 'HKD', 'IDR', 'THB', 'PHP', 'INR', 'KRW', 'TWD', 'NZD', 'CAD', 'CHF', 'VND'];

export function currencies(): { code: string; name: string }[] {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : POPULAR_CURRENCIES;
  const rest = all.filter((c) => !POPULAR_CURRENCIES.includes(c));
  return [...POPULAR_CURRENCIES, ...rest].map((code) => ({ code, name: currencyName(code) }));
}

export function currencyName(code: string): string {
  try {
    return currencyNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

export function isCurrencyCode(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    new Intl.NumberFormat('en', { style: 'currency', currency: code });
    return true;
  } catch {
    return false;
  }
}

/** Suggested currency and time zone for a country (used to pre-fill onboarding). */
const COUNTRY_DEFAULTS: Record<string, { currency: string; timeZone: string }> = {
  SG: { currency: 'SGD', timeZone: 'Asia/Singapore' },
  MY: { currency: 'MYR', timeZone: 'Asia/Kuala_Lumpur' },
  US: { currency: 'USD', timeZone: 'America/New_York' },
  GB: { currency: 'GBP', timeZone: 'Europe/London' },
  AU: { currency: 'AUD', timeZone: 'Australia/Sydney' },
  JP: { currency: 'JPY', timeZone: 'Asia/Tokyo' },
  CN: { currency: 'CNY', timeZone: 'Asia/Shanghai' },
  HK: { currency: 'HKD', timeZone: 'Asia/Hong_Kong' },
  ID: { currency: 'IDR', timeZone: 'Asia/Jakarta' },
  TH: { currency: 'THB', timeZone: 'Asia/Bangkok' },
  PH: { currency: 'PHP', timeZone: 'Asia/Manila' },
  IN: { currency: 'INR', timeZone: 'Asia/Kolkata' },
  KR: { currency: 'KRW', timeZone: 'Asia/Seoul' },
  NZ: { currency: 'NZD', timeZone: 'Pacific/Auckland' },
  CA: { currency: 'CAD', timeZone: 'America/Toronto' },
  DE: { currency: 'EUR', timeZone: 'Europe/Berlin' },
  FR: { currency: 'EUR', timeZone: 'Europe/Paris' },
  NL: { currency: 'EUR', timeZone: 'Europe/Amsterdam' },
  IE: { currency: 'EUR', timeZone: 'Europe/Dublin' },
};
export function countryDefaults(code: string | null | undefined): { currency: string; timeZone: string } | null {
  return code ? (COUNTRY_DEFAULTS[code] ?? null) : null;
}

export function timeZones(): string[] {
  return typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Asia/Singapore', 'UTC'];
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Singapore';
  } catch {
    return 'Asia/Singapore';
  }
}

export const LANGUAGES = ['en', 'zh', 'ms', 'ta', 'id', 'th', 'vi', 'ja', 'ko', 'es', 'fr', 'de'];
export function languageName(code: string): string {
  try {
    return languageNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

// ---------------------------------------------------------------------------
// Phone numbers
// ---------------------------------------------------------------------------
export interface PhoneCheck {
  ok: boolean;
  e164: string | null;
  formatted: string;
  error: string | null;
}

export function checkPhone(input: string, country: string): PhoneCheck {
  const raw = input.trim();
  if (!raw) return { ok: true, e164: null, formatted: '', error: null }; // optional field
  const parsed = parsePhoneNumberFromString(raw, country as CountryCode);
  if (!parsed) return { ok: false, e164: null, formatted: raw, error: 'Enter a phone number with digits only, e.g. 9123 4567' };
  if (!parsed.isValid()) {
    return { ok: false, e164: null, formatted: raw, error: `That doesn't look like a valid ${countryName(parsed.country ?? country)} number` };
  }
  return { ok: true, e164: parsed.number, formatted: parsed.formatInternational(), error: null };
}

export function formatPhoneAsYouType(input: string, country: string): string {
  return new AsYouType(country as CountryCode).input(input);
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Formats an ISO date ("2026-12-11") using the user's preferred format. */
export function formatDate(iso: string | null | undefined, fmt: DateFormat = 'DD/MM/YYYY'): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  switch (fmt) {
    case 'MM/DD/YYYY':
      return `${m}/${d}/${y}`;
    case 'YYYY-MM-DD':
      return `${y}-${m}-${d}`;
    case 'D MMM YYYY':
      return `${Number(d)} ${MONTHS_SHORT[Number(m) - 1]} ${y}`;
    default:
      return `${d}/${m}/${y}`;
  }
}

export function shortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS_SHORT[Number(m) - 1]}`;
}
