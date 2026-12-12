/**
 * StashIt brand marks: the acorn-and-sprout logo and Hazel, the squirrel mascot.
 * Both are inline SVG so they scale cleanly, need no network requests and follow the theme.
 */
import { useId } from 'react';

export const BRAND = {
  name: 'StashIt',
  tagline: 'Grow your money, grow your future.',
};

export function LogoMark({ size = 32, title }: { size?: number; title?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title} focusable="false">
      <defs>
        <linearGradient id={`lg${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#17B488" />
          <stop offset="1" stopColor="#0B7A5A" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#lg${id})`} />
      <path d="M33 9.5c.4 3.2-.8 5.6-3.4 7" stroke="#7A4E2D" strokeWidth="3.2" strokeLinecap="round" fill="none" />
      <path d="M13.5 27.5C13.5 19.5 22 14 32 14s18.5 5.5 18.5 13.5c0 2-1.6 3.3-3.6 3.3H17.1c-2 0-3.6-1.3-3.6-3.3z" fill="#F4A940" />
      <path d="M20 25.5h24M24.5 20.5h15" stroke="#C57C12" strokeWidth="2.2" strokeLinecap="round" opacity=".6" />
      <path d="M17.5 30.8h29c0 12.8-6.4 20.8-14.5 24-8.1-3.2-14.5-11.2-14.5-24z" fill="#FFF4E0" />
      <path d="M32 48.5v-10" stroke="#0B7A5A" strokeWidth="3" strokeLinecap="round" />
      <path d="M32 40.5c0-4.6 3.2-7.2 8-7.2 0 4.6-3.2 7.2-8 7.2z" fill="#12A47A" />
      <path d="M32 43c0-3.6-2.7-5.8-6.6-5.8 0 3.6 2.7 5.8 6.6 5.8z" fill="#12A47A" />
    </svg>
  );
}

export function Logo({ size = 32, showText = true, className }: { size?: number; showText?: boolean; className?: string }) {
  return (
    <span className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      <LogoMark size={size} />
      {showText && (
        <span className="brand-text" style={{ fontWeight: 800, letterSpacing: '-0.02em' }}>
          Stash<span style={{ color: 'var(--primary)' }}>It</span>
        </span>
      )}
    </span>
  );
}

export { Mascot, MascotTip, MascotPreference, useMascotEnabled, type MascotMood } from './Mascot';
