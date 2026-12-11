'use client';

/**
 * Charts follow one system: thin bars with 4px rounded data ends, recessive grid and axes,
 * text in text colours (never the series colour), a legend only when there are two or more
 * series, a hover tooltip on every mark, and a text alternative for screen readers.
 * Series colours come from validated tokens (--series-1/2/3), stepped per theme.
 */
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Cents } from '@/lib/money';
import { Icon } from './Icon';

const axis = { fontSize: 12, fill: 'var(--muted)' };

function TooltipBox({ active, payload, label, fmt, labelFmt }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string; fmt: (c: Cents) => string; labelFmt?: (l: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="card" style={{ padding: '8px 10px', boxShadow: 'var(--shadow-lg)', fontSize: 13 }}>
      <div style={{ fontWeight: 700, marginBottom: 2 }}>{labelFmt && label ? labelFmt(label) : label}</div>
      {payload.map((p) => (
        <div key={p.name} className="row nowrap" style={{ gap: 6 }}>
          <span className="swatch" style={{ background: p.color }} aria-hidden="true" />
          <span>{p.name}</span>
          <span className="spacer" />
          <span className="num" style={{ fontWeight: 700 }}>
            {fmt(p.value)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** One measure over time (e.g. monthly spending). */
export function TrendBars({
  points,
  fmt,
  label,
  xFmt,
  height = 220,
}: {
  points: { key: string; value: Cents }[];
  fmt: (c: Cents) => string;
  label: string;
  xFmt: (k: string) => string;
  height?: number;
}) {
  const data = points.map((p) => ({ key: p.key, [label]: p.value }));
  return (
    <figure style={{ margin: 0 }}>
      <div className="chart-box" style={{ height }} aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="key" tickFormatter={xFmt} tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" />
            <YAxis tickFormatter={(v: number) => fmt(v).replace(/\.00$/, '')} tick={axis} axisLine={false} tickLine={false} width={64} />
            <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<TooltipBox fmt={fmt} labelFmt={xFmt} />} />
            <Bar dataKey={label} fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">
        {label}: {points.map((p) => `${xFmt(p.key)} ${fmt(p.value)}`).join('; ')}
      </figcaption>
    </figure>
  );
}

/** Two measures side by side per period (e.g. income vs spending). */
export function PairBars({
  points,
  fmt,
  names,
  xFmt,
  height = 240,
}: {
  points: { key: string; a: Cents; b: Cents }[];
  fmt: (c: Cents) => string;
  names: [string, string];
  xFmt: (k: string) => string;
  height?: number;
}) {
  const data = points.map((p) => ({ key: p.key, [names[0]]: p.a, [names[1]]: p.b }));
  return (
    <figure style={{ margin: 0 }}>
      <div className="chart-box" style={{ height }} aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={2} barCategoryGap="24%">
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="key" tickFormatter={xFmt} tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" />
            <YAxis tickFormatter={(v: number) => fmt(v).replace(/\.00$/, '')} tick={axis} axisLine={false} tickLine={false} width={64} />
            <Tooltip cursor={{ fill: 'var(--surface-2)' }} content={<TooltipBox fmt={fmt} labelFmt={xFmt} />} />
            <Legend verticalAlign="top" align="right" iconType="circle" iconSize={9} wrapperStyle={{ fontSize: 12, color: 'var(--text)', paddingBottom: 6 }} />
            <Bar dataKey={names[0]} fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            <Bar dataKey={names[1]} fill="var(--series-2)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">
        {points.map((p) => `${xFmt(p.key)}: ${names[0]} ${fmt(p.a)}, ${names[1]} ${fmt(p.b)}`).join('; ')}
      </figcaption>
    </figure>
  );
}

/** Ranked horizontal bars with category icons (HTML, so labels never collide). */
export function RankedBars({
  items,
  fmt,
  max = 6,
  onSelect,
}: {
  items: { key: string; label: string; amount: Cents; color?: string; icon?: string | null; sub?: string }[];
  fmt: (c: Cents) => string;
  max?: number;
  onSelect?: (key: string) => void;
}) {
  const list = items.filter((i) => i.amount > 0).slice(0, max);
  const top = Math.max(1, ...list.map((i) => i.amount));
  const total = items.reduce((n, i) => n + Math.max(0, i.amount), 0);
  if (!list.length) return <p className="muted small">Nothing to show for this period yet.</p>;
  return (
    <ul className="list" aria-label="Ranked amounts">
      {list.map((i) => {
        const inner = (
          <>
            <span className="cat-icon" style={{ background: i.color ?? 'var(--surface-3)', width: 32, height: 32, borderRadius: 10 }}>
              <Icon name={i.icon ?? 'circle-ellipsis'} size={16} />
            </span>
            <span className="grow">
              <span className="row nowrap" style={{ gap: 8 }}>
                <span className="truncate" style={{ fontWeight: 600 }}>
                  {i.label}
                </span>
                <span className="spacer" />
                <span className="num small" style={{ fontWeight: 700 }}>
                  {fmt(i.amount)}
                </span>
                <span className="num xs muted" style={{ width: 36 }}>
                  {total ? Math.round((i.amount / total) * 100) : 0}%
                </span>
              </span>
              <span className="progress thin" style={{ marginTop: 6, display: 'block' }} aria-hidden="true">
                <span style={{ width: `${(i.amount / top) * 100}%`, background: 'var(--series-1)' }} />
              </span>
              {i.sub && <span className="xs muted">{i.sub}</span>}
            </span>
          </>
        );
        return <li key={i.key}>{onSelect ? <button className="list-button" onClick={() => onSelect(i.key)}>{inner}</button> : inner}</li>;
      })}
    </ul>
  );
}
