'use client';

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { CategoryRow } from '@/lib/summary';

export function SpendingPie({ rows, fmt }: { rows: Pick<CategoryRow, 'name' | 'spent' | 'color'>[]; fmt: (c: number) => string }) {
  const slices = rows.filter((r) => r.spent > 0).map((r) => ({ name: r.name, value: r.spent, color: r.color }));
  const total = slices.reduce((n, s) => n + s.value, 0);
  if (slices.length === 0) {
    return <p className="muted">No spending recorded for this month yet.</p>;
  }
  return (
    <div>
      <div className="chart-box" role="img" aria-label={`Spending by category: ${slices.map((s) => `${s.name} ${fmt(s.value)}`).join(', ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={slices} dataKey="value" nameKey="name" innerRadius="52%" outerRadius="85%" paddingAngle={1.5} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
              {slices.map((s) => (
                <Cell key={s.name} fill={s.color} />
              ))}
            </Pie>
            <Tooltip formatter={(v: number, name: string) => [`${fmt(v)} (${Math.round((v / total) * 100)}%)`, name]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'grid', gap: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 170px), 1fr))' }}>
        {slices.map((s) => (
          <li key={s.name} className="row small" style={{ flexWrap: 'nowrap' }}>
            <span className="swatch" style={{ background: s.color }} aria-hidden />
            <span>{s.name}</span>
            <span className="spacer" />
            <span className="num">{Math.round((s.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
