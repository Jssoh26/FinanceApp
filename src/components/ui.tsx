'use client';

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Mascot, useMascotEnabled, type MascotMood } from './brand';

// ---------------------------------------------------------------------------------------------
// Layout helpers
// ---------------------------------------------------------------------------------------------
export function PageHead({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="btn-row">{actions}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sub,
  icon,
  tone,
  estimate,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: string;
  tone?: 'good' | 'bad' | 'warn';
  estimate?: boolean;
}) {
  return (
    <div className="card stat">
      <div className="label">
        {icon && (
          <span className="stat-icon" style={{ width: 28, height: 28, borderRadius: 8 }}>
            <Icon name={icon} size={16} />
          </span>
        )}
        <span>{label}</span>
        {estimate && <span className="badge estimate">estimate</span>}
      </div>
      <div className="value" style={tone ? { color: `var(--${tone})` } : undefined}>
        {value}
      </div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
  icon,
  mood = 'happy',
  mascot = true,
}: {
  title: string;
  body?: React.ReactNode;
  action?: React.ReactNode;
  icon?: string;
  mood?: MascotMood;
  mascot?: boolean;
}) {
  const hazel = useMascotEnabled() && mascot;
  return (
    <div className="empty">
      {hazel ? (
        <Mascot size={88} mood={mood} />
      ) : icon ? (
        <span className="stat-icon" style={{ width: 52, height: 52, borderRadius: 16 }}>
          <Icon name={icon} size={26} />
        </span>
      ) : null}
      <h3>{title}</h3>
      {body && <p className="muted small">{body}</p>}
      {action && <div className="btn-row" style={{ justifyContent: 'center', marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function Progress({ value, max, tone, label, thin }: { value: number; max: number; tone?: 'warn' | 'bad'; label: string; thin?: boolean }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div
      className={`progress${tone ? ` ${tone}` : ''}${thin ? ' thin' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
    >
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Ring({ pct, size = 72, stroke = 8, color = 'var(--primary-2)', label, children }: { pct: number; size?: number; stroke?: number; color?: string; label: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, pct));
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c * p} ${c}`}
          style={{ transition: 'stroke-dasharray 600ms var(--ease)' }}
        />
      </svg>
      <div className="ring-label" style={{ fontSize: size < 64 ? 12 : 14 }}>
        {children}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size,
  fill,
  wrap,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: 'sm';
  /** Stretch to the full width with equal segments (used where the control sits on its own line on phones). */
  fill?: boolean;
  /** Let long options flow onto a second row on narrow screens instead of scrolling out of view. */
  wrap?: boolean;
}) {
  return (
    <div className={`segmented${fill ? ' fill' : ''}${wrap ? ' wrap' : ''}`} role="group" aria-label={label} style={size === 'sm' ? { padding: 3 } : undefined}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; hint?: string }) {
  const id = useId();
  return (
    <div className="field" style={{ marginBottom: 12 }}>
      <label className="toggle" htmlFor={id}>
        <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-describedby={hint ? `${id}-h` : undefined} />
        <span>{label}</span>
      </label>
      {hint && (
        <p className="hint" id={`${id}-h`} style={{ marginLeft: 54 }}>
          {hint}
        </p>
      )}
    </div>
  );
}

export function Field({ label, hint, error, children, htmlFor }: { label: React.ReactNode; hint?: React.ReactNode; error?: string | null; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <p className="hint">{hint}</p>}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Skeleton({ height = 16, width = '100%', style }: { height?: number; width?: number | string; style?: React.CSSProperties }) {
  return <div className="skeleton" style={{ height, width, ...style }} aria-hidden="true" />;
}

export function LoadingPage({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="stack" aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>
      <Skeleton height={34} width={220} />
      <div className="stats">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} height={96} />
        ))}
      </div>
      <Skeleton height={260} />
    </div>
  );
}

export function Alert({ kind = 'info', children, role }: { kind?: 'info' | 'ok' | 'warn' | 'error'; children: React.ReactNode; role?: 'alert' | 'status' }) {
  const icon = kind === 'error' ? 'alert-circle' : kind === 'warn' ? 'alert-triangle' : kind === 'ok' ? 'check-circle' : 'info';
  return (
    <div className={`alert ${kind}`} role={role ?? (kind === 'error' ? 'alert' : undefined)}>
      <Icon name={icon} size={18} />
      <div style={{ minWidth: 0, flex: 1 }}>{children}</div>
    </div>
  );
}

export function CategoryBadge({ name, color, icon }: { name: string; color: string; icon?: string | null }) {
  return (
    <span className="chip" style={{ minWidth: 0 }}>
      <span className="cat-icon" style={{ background: color, width: 26, height: 26, borderRadius: 8 }}>
        <Icon name={icon ?? 'circle-ellipsis'} size={14} />
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Overlays: Modal, Sheet, Drawer — Escape and backdrop close, focus moves in and returns.
// ---------------------------------------------------------------------------------------------
function useDialogFocus(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = () =>
      Array.from(node?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []).filter(
        (el) => el.offsetParent !== null,
      );
    const first = focusables().find((el) => !el.classList.contains('dialog-close')) ?? focusables()[0];
    (first ?? node)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
      if (e.key === 'Tab' && node) {
        const list = focusables();
        if (!list.length) return;
        const a = list[0];
        const z = list[list.length - 1];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open, onClose]);
  return ref;
}

function Overlay({
  open,
  onClose,
  title,
  children,
  variant,
  wide,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  variant: 'dialog' | 'sheet' | 'drawer';
  wide?: boolean;
  footer?: React.ReactNode;
}) {
  const ref = useDialogFocus(open, onClose);
  const titleId = useId();
  if (!open) return null;
  return (
    <>
      <div className="overlay" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className={`${variant}${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        {variant === 'sheet' && <div className="sheet-grip" aria-hidden="true" />}
        <div className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn dialog-close" onClick={onClose} aria-label="Close">
            <Icon name="x" size={20} />
          </button>
        </div>
        {children}
        {footer && <div className="btn-row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>{footer}</div>}
      </div>
    </>
  );
}

export function Modal(props: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode }) {
  return <Overlay {...props} variant="dialog" />;
}
export function Sheet(props: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return <Overlay {...props} variant="sheet" />;
}
export function Drawer(props: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return <Overlay {...props} variant="drawer" />;
}

// ---------------------------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------------------------
interface ToastItem {
  id: number;
  text: string;
  kind: 'ok' | 'error';
}
const ToastCtx = createContext<(text: string, kind?: 'ok' | 'error') => void>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-2), { id, text, kind }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast${t.kind === 'error' ? ' error' : ''}`}>
            <Icon name={t.kind === 'error' ? 'alert-circle' : 'check-circle'} size={18} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}

// ---------------------------------------------------------------------------------------------
// Celebration (skipped automatically under reduced motion via CSS)
// ---------------------------------------------------------------------------------------------
const CONFETTI_COLORS = ['#12A47A', '#F4A940', '#6B4FC4', '#1F6FB2', '#EE8DB8', '#3CC99A'];

/** A short burst of confetti. `cheer` adds Hazel celebrating with that line (when she's switched on). */
export function Confetti({ fire, cheer }: { fire: number; cheer?: string }) {
  const hazel = useMascotEnabled();
  const [pieces, setPieces] = useState<{ id: number; left: number; color: string; dx: number; rot: number; delay: number }[]>([]);
  useEffect(() => {
    if (!fire) return;
    setPieces(
      Array.from({ length: 60 }, (_, i) => ({
        id: fire * 100 + i,
        left: Math.random() * 100,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        dx: (Math.random() - 0.5) * 240,
        rot: 360 + Math.random() * 540,
        delay: Math.random() * 0.4,
      })),
    );
    const t = setTimeout(() => setPieces([]), 3200);
    return () => clearTimeout(t);
  }, [fire]);
  if (!pieces.length) return null;
  return (
    <div className="confetti" aria-hidden="true">
      {pieces.map((p) => (
        <i
          key={p.id}
          style={{ left: `${p.left}%`, background: p.color, animationDelay: `${p.delay}s`, ['--dx' as string]: `${p.dx}px`, ['--rot' as string]: `${p.rot}deg` }}
        />
      ))}
      {cheer && hazel && (
        <div className="confetti-cheer">
          <Mascot size={72} mood="cheer" />
          <span className="bubble small">{cheer}</span>
        </div>
      )}
    </div>
  );
}
