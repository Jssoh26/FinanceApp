/**
 * Theme, accent and motion preferences. They are saved to the profile (so they follow the user
 * across devices) and cached in localStorage so the first paint already uses them.
 */
import type { Accent, Theme } from './types';

export const THEME_KEY = 'stashit-theme';
export const THEMES: { value: Theme; label: string }[] = [
  { value: 'system', label: 'Match device' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'pastel', label: 'Pastel' },
];
export const ACCENTS: { value: Accent; label: string; swatch: string }[] = [
  { value: 'sprout', label: 'Sprout green', swatch: '#0B7A5A' },
  { value: 'ocean', label: 'Ocean blue', swatch: '#1F6FB2' },
  { value: 'violet', label: 'Violet', swatch: '#6B4FC4' },
  { value: 'coral', label: 'Coral', swatch: '#C2483D' },
  { value: 'berry', label: 'Berry', swatch: '#B23A6E' },
  { value: 'amber', label: 'Amber', swatch: '#A3620A' },
];
export type Motion = 'system' | 'full' | 'reduced';

export interface Appearance {
  theme: Theme;
  accent: Accent;
  motion: Motion;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: 'system', accent: 'sprout', motion: 'system' };

export function readAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const p = JSON.parse(raw) as Partial<Appearance>;
    return {
      theme: THEMES.some((t) => t.value === p.theme) ? (p.theme as Theme) : 'system',
      accent: ACCENTS.some((a) => a.value === p.accent) ? (p.accent as Accent) : 'sprout',
      motion: p.motion === 'full' || p.motion === 'reduced' ? p.motion : 'system',
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function resolvedTheme(theme: Theme): 'light' | 'dark' | 'pastel' {
  if (theme !== 'system') return theme;
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyAppearance(a: Appearance, persist = true): void {
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme(a.theme);
  root.dataset.accent = a.accent;
  if (a.motion === 'system') delete root.dataset.motion;
  else root.dataset.motion = a.motion;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', root.dataset.theme === 'dark' ? '#0F1513' : root.dataset.theme === 'pastel' ? '#FBF7F2' : '#F7F8F4');
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(a));
    } catch {
      /* storage blocked: the theme still applies for this page */
    }
  }
}

/** Inline script run before first paint (no flash of the wrong theme). Kept tiny and dependency-free. */
export const THEME_BOOT_SCRIPT = `(function(){try{var d=document.documentElement,s=JSON.parse(localStorage.getItem('${THEME_KEY}')||'{}'),t=s.theme||'system';if(t==='system')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';if(['light','dark','pastel'].indexOf(t)<0)t='light';d.dataset.theme=t;d.dataset.accent=['sprout','ocean','violet','coral','berry','amber'].indexOf(s.accent)<0?'sprout':s.accent;if(s.motion==='full'||s.motion==='reduced')d.dataset.motion=s.motion;}catch(e){}})();`;
