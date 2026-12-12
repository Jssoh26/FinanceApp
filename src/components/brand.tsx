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

export type MascotMood = 'happy' | 'cheer' | 'thinking' | 'wave' | 'calm';

/** Hazel the squirrel. Decorative by default; pass `label` when the picture carries meaning. */
export function Mascot({ size = 96, mood = 'happy', label, animate = false }: { size?: number; mood?: MascotMood; label?: string; animate?: boolean }) {
  const fur = '#D4843F';
  const furDark = '#B8662F';
  const cream = '#FBE3C4';
  const ink = '#3B2416';
  const eyesClosed = mood === 'cheer';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      className={animate ? 'mascot-wiggle' : undefined}
    >
      {/* tail */}
      <path d="M74 104c30-2 42-36 30-62C96 24 72 20 66 36c-4 12 10 18 16 24 8 8 2 22-10 30z" fill={furDark} />
      <path d="M80 92c18-6 26-28 18-46-5-11-18-14-23-6" stroke="#E7A066" strokeWidth="5" strokeLinecap="round" fill="none" opacity=".7" />
      {/* body */}
      <ellipse cx="52" cy="88" rx="25" ry="24" fill={fur} />
      <ellipse cx="52" cy="92" rx="15" ry="16" fill={cream} />
      {/* feet */}
      <ellipse cx="38" cy="110" rx="9" ry="5" fill={furDark} />
      <ellipse cx="66" cy="110" rx="9" ry="5" fill={furDark} />
      {/* ears */}
      <path d="M31 39c-4-10-2-20 4-22 5 3 8 10 8 18z" fill={fur} />
      <path d="M34 35c-2-6-1-12 2-13 3 2 4 7 4 11z" fill="#F2B3A0" />
      <path d="M69 35c0-8 3-15 8-18 6 2 7 12 3 22z" fill={fur} />
      <path d="M72 33c0-4 1-9 4-11 3 1 3 7 2 12z" fill="#F2B3A0" />
      {/* head */}
      <circle cx="54" cy="52" r="23" fill={fur} />
      <ellipse cx="54" cy="61" rx="13" ry="9.5" fill={cream} />
      {/* eyes */}
      {eyesClosed ? (
        <g stroke={ink} strokeWidth="2.6" strokeLinecap="round" fill="none">
          <path d="M42 50q4-4 8 0" />
          <path d="M58 50q4-4 8 0" />
        </g>
      ) : mood === 'thinking' ? (
        <g fill={ink}>
          <circle cx="46" cy="48" r="3.6" />
          <circle cx="62" cy="48" r="3.6" />
          <circle cx="47.2" cy="46.6" r="1.2" fill="#fff" />
          <circle cx="63.2" cy="46.6" r="1.2" fill="#fff" />
        </g>
      ) : mood === 'calm' ? (
        <g stroke={ink} strokeWidth="2.6" strokeLinecap="round" fill="none">
          <path d="M42 51q4 3 8 0" />
          <path d="M58 51q4 3 8 0" />
        </g>
      ) : (
        <g fill={ink}>
          <circle cx="46" cy="50" r="3.8" />
          <circle cx="62" cy="50" r="3.8" />
          <circle cx="47.3" cy="48.6" r="1.3" fill="#fff" />
          <circle cx="63.3" cy="48.6" r="1.3" fill="#fff" />
        </g>
      )}
      {/* cheeks */}
      <circle cx="39" cy="59" r="4" fill="#F29C8C" opacity=".45" />
      <circle cx="69" cy="59" r="4" fill="#F29C8C" opacity=".45" />
      {/* nose and mouth */}
      <ellipse cx="54" cy="57" rx="2.8" ry="2.1" fill={ink} />
      {mood === 'cheer' ? (
        <path d="M48.5 61.5q5.5 7 11 0z" fill="#8C3B2B" stroke={ink} strokeWidth="1.6" strokeLinejoin="round" />
      ) : mood === 'thinking' ? (
        <path d="M50 64h7" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />
      ) : (
        <path d="M49.5 61.5q4.5 4.5 9 0" stroke={ink} strokeWidth="2.2" strokeLinecap="round" fill="none" />
      )}
      {/* acorn held in paws */}
      <g transform="translate(43 74)">
        <path d="M2 7c0-4 4-7 9-7s9 3 9 7c0 1-.8 1.6-1.8 1.6H3.8C2.8 8.6 2 8 2 7z" fill="#F4A940" />
        <path d="M3.5 8.6h15c0 6.6-3.3 10.8-7.5 12.4C6.8 19.4 3.5 15.2 3.5 8.6z" fill="#FFF4E0" />
        <path d="M11 0c0-2 1-3 2.5-3.5" stroke="#7A4E2D" strokeWidth="1.8" strokeLinecap="round" fill="none" />
      </g>
      {/* paws */}
      {mood === 'cheer' || mood === 'wave' ? (
        <>
          <ellipse cx="40" cy="84" rx="5" ry="4" fill={furDark} />
          <path d="M70 80c6-6 10-14 9-20" stroke={fur} strokeWidth="8" strokeLinecap="round" fill="none" />
          <circle cx="79" cy="58" r="5" fill={furDark} />
        </>
      ) : (
        <>
          <ellipse cx="41" cy="84" rx="5.5" ry="4.2" fill={furDark} />
          <ellipse cx="66" cy="84" rx="5.5" ry="4.2" fill={furDark} />
        </>
      )}
      {mood === 'thinking' && (
        <g>
          <circle cx="92" cy="22" r="12" fill="var(--surface, #fff)" stroke={furDark} strokeWidth="2" />
          <text x="92" y="27.5" textAnchor="middle" fontSize="15" fontWeight="800" fill={furDark} fontFamily="system-ui, sans-serif">
            ?
          </text>
          <circle cx="80" cy="36" r="3" fill="var(--surface, #fff)" stroke={furDark} strokeWidth="1.6" />
        </g>
      )}
      {mood === 'cheer' && (
        <g fill="#F4A940">
          <path d="M16 22l2.2 5.4L24 29l-5.8 1.6L16 36l-2.2-5.4L8 29l5.8-1.6z" />
          <path d="M98 14l1.6 3.8 4 1.2-4 1.2L98 24l-1.6-3.8-4-1.2 4-1.2z" />
          <circle cx="104" cy="36" r="2.4" />
        </g>
      )}
    </svg>
  );
}

/** Hazel with a speech bubble. Only shown when the user keeps the mascot switched on. */
export function MascotTip({ children, mood = 'happy', size = 56, show = true }: { children: React.ReactNode; mood?: MascotMood; size?: number; show?: boolean }) {
  if (!show) return <div className="alert info">{children}</div>;
  return (
    <div className="mascot-bubble">
      <Mascot size={size} mood={mood} />
      <div className="bubble small">{children}</div>
    </div>
  );
}
