'use client';

import { useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, PageHead, Segmented } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { addDays, addMonths, eachDay, monthEnd, monthLabel, monthOf, monthStart, weekday } from '@/lib/dates';
import { merchantLabel, spendValue } from '@/lib/analytics';
import { occurrences } from '@/lib/planning';
import type { Cents } from '@/lib/money';

type Scope = 'personal' | 'joint';

interface DayInfo {
  spend: Cents;
  items: { kind: 'spend' | 'bill' | 'income' | 'goal' | 'trip' | 'shared'; label: string; amount?: string; who?: string }[];
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DOT: Record<DayInfo['items'][number]['kind'], string> = {
  spend: 'var(--series-1)',
  bill: 'var(--series-2)',
  income: 'var(--good)',
  goal: 'var(--series-3)',
  trip: 'var(--primary)',
  shared: 'var(--info)',
};
const DOT_LABEL: Record<DayInfo['items'][number]['kind'], string> = {
  spend: 'Spending',
  bill: 'Bill due',
  income: 'Income expected',
  goal: 'Goal date',
  trip: 'Trip or occasion',
  shared: 'Shared expense',
};

export default function CalendarPage() {
  const { data, ledger, sharedLedger, today, fmt, fmtDate, memberName } = useFinance();
  const inHousehold = data.households.length > 0;
  const [scope, setScope] = useState<Scope>(data.profile.dashboard_view === 'personal' || !inHousehold ? 'personal' : 'joint');
  const [month, setMonth] = useState(monthOf(today));
  const [selected, setSelected] = useState<string>(today);

  const gridStart = addDays(monthStart(month), -((weekday(monthStart(month)) + 6) % 7));
  const gridEnd = addDays(monthEnd(month), (7 - ((weekday(monthEnd(month)) + 6) % 7) - 1) % 7);
  const days = eachDay({ start: gridStart, end: gridEnd });

  const info = useMemo(() => {
    const map = new Map<string, DayInfo>();
    const at = (d: string) => {
      let x = map.get(d);
      if (!x) {
        x = { spend: 0, items: [] };
        map.set(d, x);
      }
      return x;
    };
    const inGrid = (d: string) => d >= gridStart && d <= gridEnd;
    const rows = scope === 'joint' ? [...ledger, ...sharedLedger] : ledger;
    for (const r of rows) {
      if (r.monthLevel || !inGrid(r.date)) continue;
      const v = spendValue(r);
      if (!v) continue;
      const d = at(r.date);
      d.spend += v;
      d.items.push({ kind: 'spend', label: r.merchant, amount: fmt(v), who: r.ownerId !== data.userId ? memberName(r.ownerId) : undefined });
    }
    const recurring = data.recurring.filter((r) => (scope === 'joint' ? true : r.user_id === data.userId));
    for (const r of recurring) {
      for (const d of occurrences(r, gridStart, gridEnd)) {
        if (d < r.next_due && d < today) continue; // already paid or past
        at(d).items.push({ kind: r.direction === 'in' ? 'income' : 'bill', label: r.name, amount: fmt(r.amount, r.currency), who: r.user_id !== data.userId ? memberName(r.user_id) : undefined });
      }
    }
    for (const g of data.goals) {
      if (!g.target_date || g.status !== 'active' || !inGrid(g.target_date)) continue;
      if (scope === 'personal' && g.user_id !== data.userId) continue;
      at(g.target_date).items.push({ kind: 'goal', label: `Goal: ${g.name}` });
    }
    for (const t of data.trips) {
      if (t.status === 'cancelled' || (scope === 'personal' && t.user_id !== data.userId)) continue;
      const start = t.start_date > gridStart ? t.start_date : gridStart;
      const end = t.end_date < gridEnd ? t.end_date : gridEnd;
      if (start > end) continue;
      for (const d of eachDay({ start, end })) at(d).items.push({ kind: 'trip', label: t.name });
    }
    if (scope === 'joint') {
      for (const e of data.sharedExpenses) {
        if (!inGrid(e.expense_date)) continue;
        // Shared expenses linked to a transaction already show as spending.
        if (e.transaction_id && ledger.some((r) => r.id === e.transaction_id)) continue;
        at(e.expense_date).items.push({ kind: 'shared', label: e.description, amount: fmt(e.amount, e.currency), who: `paid by ${memberName(e.paid_by)}` });
      }
    }
    return map;
  }, [scope, ledger, sharedLedger, data, gridStart, gridEnd, fmt, memberName, today]);

  const monthDays = days.filter((d) => monthOf(d) === month);
  const monthSpend = monthDays.reduce((n, d) => n + (info.get(d)?.spend ?? 0), 0);
  const busiest = monthDays.reduce<{ d: string; v: Cents } | null>((best, d) => {
    const v = info.get(d)?.spend ?? 0;
    return v > (best?.v ?? 0) ? { d, v } : best;
  }, null);
  const noSpendDays = monthDays.filter((d) => d <= today && !(info.get(d)?.spend ?? 0)).length;
  const maxSpend = Math.max(1, ...monthDays.map((d) => info.get(d)?.spend ?? 0));
  const sel = info.get(selected);

  return (
    <>
      <PageHead
        title="Calendar"
        subtitle="Spending, bills, goals and trips — day by day."
        actions={
          inHousehold ? (
            <Segmented<Scope>
              label="Whose calendar"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'personal', label: 'Just me' },
                { value: 'joint', label: 'Joint' },
              ]}
            />
          ) : undefined
        }
      />
      {scope === 'joint' && (
        <div style={{ marginBottom: 12 }}>
          <Alert>Joint view adds what household members chose to share with you, plus shared expenses, joint bills and trips. Nothing else of theirs is visible.</Alert>
        </div>
      )}
      <div className="main-aside">
        <section className="card" style={{ minWidth: 0 }}>
          <div className="row between" style={{ marginBottom: 10 }}>
            <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
              <Icon name="chevron-left" size={18} />
            </button>
            <h2 style={{ margin: 0 }} aria-live="polite">
              {monthLabel(month)}
            </h2>
            <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>
              <Icon name="chevron-right" size={18} />
            </button>
          </div>
          <div className="cal-grid" role="grid" aria-label={`${monthLabel(month)} calendar`}>
            {DOW.map((d) => (
              <div key={d} className="cal-dow" role="columnheader">
                {d}
              </div>
            ))}
            {days.map((d) => {
              const x = info.get(d);
              const kinds = [...new Set((x?.items ?? []).map((i) => i.kind))];
              const heat = x?.spend ? Math.min(1, x.spend / maxSpend) : 0;
              const parts = [fmtDate(d), x?.spend ? `spent ${fmt(x.spend)}` : null, ...kinds.filter((k) => k !== 'spend').map((k) => DOT_LABEL[k].toLowerCase())].filter(Boolean).join(', ');
              return (
                <button
                  key={d}
                  role="gridcell"
                  className={`cal-day${monthOf(d) !== month ? ' out' : ''}${d === today ? ' today' : ''}`}
                  aria-pressed={d === selected}
                  aria-label={parts}
                  onClick={() => setSelected(d)}
                  style={heat ? { backgroundImage: `linear-gradient(0deg, color-mix(in srgb, var(--series-1) ${Math.round(6 + heat * 22)}%, transparent), transparent)` } : undefined}
                >
                  <span className="d">{Number(d.slice(8, 10))}</span>
                  {x?.spend ? <span className="cal-amt small">{fmt(x.spend, undefined, { compact: true })}</span> : null}
                  <span className="cal-dots" aria-hidden="true">
                    {kinds
                      .filter((k) => k !== 'spend')
                      .map((k) => (
                        <i key={k} style={{ background: DOT[k] }} />
                      ))}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="legend" style={{ marginTop: 12 }}>
            {(['bill', 'income', 'goal', 'trip', ...(scope === 'joint' ? ['shared'] : [])] as DayInfo['items'][number]['kind'][]).map((k) => (
              <span key={k}>
                <i style={{ background: DOT[k] }} />
                {DOT_LABEL[k]}
              </span>
            ))}
            <span>
              <i style={{ background: 'color-mix(in srgb, var(--series-1) 28%, transparent)' }} />
              Shading = more spent
            </span>
          </div>
        </section>
        <aside className="stack">
          <section className="card">
            <h2 style={{ marginTop: 0 }}>{fmtDate(selected)}</h2>
            {!sel || sel.items.length === 0 ? (
              <p className="small muted">Nothing recorded or due.</p>
            ) : (
              <>
                {sel.spend > 0 && (
                  <p className="small" style={{ marginTop: 0 }}>
                    Spent <strong>{fmt(sel.spend)}</strong>
                  </p>
                )}
                <ul className="list">
                  {sel.items.slice(0, 40).map((i, n) => (
                    <li key={n} className="row between small" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)', gap: 8 }}>
                      <span className="row nowrap" style={{ gap: 8, minWidth: 0 }}>
                        <i style={{ width: 8, height: 8, borderRadius: 99, background: DOT[i.kind], flex: 'none' }} aria-hidden="true" />
                        <span className="truncate">
                          {i.kind === 'spend' ? merchantLabel(i.label, i.label) : i.label}
                          <span className="xs muted" style={{ display: 'block' }}>
                            {DOT_LABEL[i.kind]}
                            {i.who && ` · ${i.who}`}
                          </span>
                        </span>
                      </span>
                      {i.amount && <span className="tabular">{i.amount}</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <section className="card">
            <h3 style={{ marginTop: 0 }}>{monthLabel(month)}</h3>
            <div className="stack-sm small">
              <div className="row between">
                <span className="muted">Spent</span>
                <strong className="tabular">{fmt(monthSpend)}</strong>
              </div>
              {busiest && (
                <div className="row between">
                  <span className="muted">Biggest day</span>
                  <span className="tabular">
                    {fmtDate(busiest.d)} · {fmt(busiest.v)}
                  </span>
                </div>
              )}
              {month <= monthOf(today) && (
                <div className="row between">
                  <span className="muted">No-spend days</span>
                  <span className="tabular">{noSpendDays}</span>
                </div>
              )}
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}
