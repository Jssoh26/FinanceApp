'use client';

import { useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, EmptyState, PageHead, Segmented, StatCard } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { PairBars, RankedBars, TrendBars } from '@/components/charts';
import { rollUp, topLevel, useInsights } from '@/components/hooks';
import { Mascot, useMascotEnabled } from '@/components/brand';
import { addDays, addMonths, monthLabel, monthOf, periodFor, weekStart, type PeriodKind } from '@/lib/dates';
import { categoryChanges, correlations, firstDate, merchantLabel, monthlySeries, periodStats, spendValue, topBuckets, weekdayProfile } from '@/lib/analytics';
import { UNCATEGORISED_ID } from '@/lib/summary';

type Scope = 'personal' | 'joint';
const PERIODS: { value: PeriodKind; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'year', label: 'Year' },
  { value: 'lifetime', label: 'All time' },
];
const NOUN: Record<PeriodKind, string> = { day: 'day', week: 'week', month: 'month', quarter: 'quarter', year: 'year', lifetime: 'period' };
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function shift(kind: PeriodKind, anchor: string, n: number): string {
  switch (kind) {
    case 'day':
      return addDays(anchor, n);
    case 'week':
      return addDays(anchor, 7 * n);
    case 'month':
      return `${addMonths(monthOf(anchor), n)}-${anchor.slice(8, 10) > '28' ? '28' : anchor.slice(8, 10)}`;
    case 'quarter':
      return `${addMonths(monthOf(anchor), 3 * n)}-01`;
    case 'year':
      return `${Number(anchor.slice(0, 4)) + n}${anchor.slice(4, 7)}-01`;
    default:
      return anchor;
  }
}

export default function AnalyticsPage() {
  const f = useFinance();
  const { data, today, fmt, fmtDate, catById, topOf, currency, allHistoryLoaded, loadAllHistory, hasEstimates } = f;
  const inHousehold = data.households.length > 0;
  const [scope, setScope] = useState<Scope>('personal');
  const [kind, setKind] = useState<PeriodKind>('month');
  const [anchor, setAnchor] = useState(today);
  const [catPick, setCatPick] = useState<string>('');
  const [loadingAll, setLoadingAll] = useState(false);
  const insights = useInsights();
  const hazel = useMascotEnabled();

  const rows = useMemo(() => rollUp(scope === 'joint' ? [...f.ledger, ...f.sharedLedger] : f.ledger, topOf), [scope, f.ledger, f.sharedLedger, topOf]);
  const cats = useMemo(() => topLevel([...f.finance.categories, ...data.sharedCategories]), [f.finance.categories, data.sharedCategories]);
  const p = periodFor(kind, anchor, { monthStartDay: data.profile.month_start_day, firstDate: firstDate(rows) });
  const stats = useMemo(() => periodStats(rows, p, today, cats), [rows, p.start, p.end, today, cats]); // eslint-disable-line react-hooks/exhaustive-deps
  const prev = useMemo(() => (p.previous ? periodStats(rows, p.previous, p.previous.end, cats) : null), [rows, p.previous?.start, cats]); // eslint-disable-line react-hooks/exhaustive-deps
  const changes = useMemo(() => (prev ? categoryChanges(stats, prev).filter((c) => c.diff !== 0) : []), [stats, prev]);
  const thisMonth = monthOf(today);
  const series = useMemo(() => monthlySeries(rows, addMonths(thisMonth, -11), thisMonth, cats), [rows, thisMonth, cats]);
  const weekdays = useMemo(() => weekdayProfile(rows, { start: addDays(today, -90), end: today }), [rows, today]);
  const found = useMemo(() => correlations(f.ledger.map((r) => ({ ...r, categoryId: topOf(r.categoryId) })), today, cats, currency), [f.ledger, topOf, today, cats, currency]);
  const topWeeks = useMemo(() => topBuckets(rows, p, kind === 'year' || kind === 'lifetime' ? 'month' : kind === 'quarter' ? 'week' : 'day', 5), [rows, p.start, p.end, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const atLatest = kind === 'lifetime' || p.end >= today;
  const spendDelta = prev && prev.spend ? (stats.spend - prev.spend) / prev.spend : null;
  const pickedCat = catPick || stats.byCategory[0]?.key || '';
  const catSeries = series.map((m) => ({ key: m.month, value: m.byCategory[pickedCat] ?? 0 }));
  const noData = !rows.some((r) => spendValue(r) !== 0 || r.kind === 'income');

  if (noData)
    return (
      <>
        <PageHead title="Analytics" />
        <div className="card">
          <EmptyState
            mood="thinking"
            title="Nothing to analyse yet"
            body="Import a statement, scan a receipt or add transactions — trends, patterns and comparisons appear here as soon as there's data."
            action={
              <a className="button" href="/import">
                <Icon name="upload" size={18} /> Import a statement
              </a>
            }
          />
        </div>
      </>
    );

  return (
    <>
      <PageHead
        title="Analytics"
        subtitle="Where your money goes, how it's changing, and patterns worth knowing."
        actions={
          inHousehold ? (
            <Segmented<Scope>
              label="Data"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'personal', label: 'Just me' },
                { value: 'joint', label: 'With shared' },
              ]}
            />
          ) : undefined
        }
      />
      <div className="row between" style={{ marginBottom: 12, gap: 8 }}>
        <Segmented<PeriodKind>
          label="Period"
          value={kind}
          onChange={(k) => {
            setKind(k);
            setAnchor(today);
          }}
          options={PERIODS}
        />
        {kind !== 'lifetime' && (
          <div className="row nowrap" style={{ gap: 4 }}>
            <button className="icon-btn" aria-label={`Previous ${NOUN[kind]}`} onClick={() => setAnchor(shift(kind, kind === 'week' ? weekStart(anchor) : anchor, -1))}>
              <Icon name="chevron-left" size={18} />
            </button>
            <strong className="small" style={{ minWidth: 120, textAlign: 'center' }} aria-live="polite">
              {p.label}
            </strong>
            <button className="icon-btn" aria-label={`Next ${NOUN[kind]}`} disabled={atLatest} onClick={() => setAnchor(shift(kind, anchor, 1))}>
              <Icon name="chevron-right" size={18} />
            </button>
          </div>
        )}
      </div>
      {kind === 'lifetime' && !allHistoryLoaded && (
        <div style={{ marginBottom: 12 }}>
          <Alert>
            Showing the last 24 months that are loaded.{' '}
            <button
              className="link"
              disabled={loadingAll}
              onClick={async () => {
                setLoadingAll(true);
                await loadAllHistory();
                setLoadingAll(false);
              }}
            >
              {loadingAll ? 'Loading…' : 'Load everything'}
            </button>
          </Alert>
        </div>
      )}
      {(stats.estimated || hasEstimates) && (
        <p className="xs muted" style={{ marginTop: 0 }}>
          Some amounts were converted to {currency} with stored exchange rates <span className="badge estimate">estimate</span>
        </p>
      )}

      <div className="grid grid-auto" style={{ marginBottom: 16 }}>
        <StatCard
          label="Spent"
          icon="shopping-bag"
          value={fmt(stats.spend)}
          sub={spendDelta != null ? `${spendDelta > 0 ? '▲' : '▼'} ${Math.abs(Math.round(spendDelta * 100))}% vs previous ${NOUN[kind]} (${fmt(prev!.spend)})` : `${stats.txnCount} transactions`}
          tone={spendDelta != null && spendDelta > 0.1 ? 'warn' : undefined}
        />
        <StatCard label="Income" icon="banknote" value={fmt(stats.income)} sub={stats.savingsRate != null ? `Savings rate ${Math.round(stats.savingsRate * 100)}%` : 'Savings rate needs income'} />
        <StatCard label="Average per day" icon="calendar" value={fmt(stats.avgDaily)} sub={`over ${stats.dayCount} ${stats.dayCount === 1 ? 'day' : 'days'}`} />
        <StatCard label="No-spend days" icon="leaf" value={stats.noSpendDays} sub={stats.highestDay ? `Biggest day: ${fmtDate(stats.highestDay.date)} (${fmt(stats.highestDay.amount)})` : undefined} />
        <StatCard label="Net flow" icon="activity" value={fmt(stats.netFlow, undefined, { sign: true })} sub="Income − spending − savings − debt repayments" tone={stats.netFlow < 0 ? 'bad' : 'good'} />
      </div>
      {stats.hasMonthLevel && (
        <p className="xs muted" style={{ marginTop: -8 }}>
          Includes manual monthly totals, which count towards months but not specific days.
        </p>
      )}

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <section className="card">
          <div className="card-head">
            <h2>By category</h2>
          </div>
          {stats.byCategory.length ? (
            <RankedBars
              fmt={(c) => fmt(c)}
              items={stats.byCategory.map((c) => ({ key: c.key, label: c.label, amount: c.amount, color: c.color, icon: catById.get(c.key)?.icon ?? (c.key === UNCATEGORISED_ID ? 'circle-ellipsis' : null), sub: `${c.count} transaction${c.count === 1 ? '' : 's'}` }))}
              onSelect={(k) => setCatPick(k)}
            />
          ) : (
            <p className="small muted">No spending in this {NOUN[kind]}.</p>
          )}
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Biggest changes</h2>
          </div>
          {!prev ? (
            <p className="small muted">Pick a day, week, month, quarter or year to compare with the one before.</p>
          ) : changes.length === 0 ? (
            <p className="small muted">No change from the previous {NOUN[kind]}.</p>
          ) : (
            <ul className="list">
              {[...changes.slice(0, 4), ...changes.slice(-3).filter((c) => c.diff < 0 && !changes.slice(0, 4).includes(c))].map((c) => (
                <li key={c.key} className="row between small" style={{ padding: '7px 0', borderBottom: '1px solid var(--border)', gap: 8 }}>
                  <span className="truncate">{c.label}</span>
                  <span className="tabular" style={{ color: c.diff > 0 ? 'var(--bad)' : 'var(--good)' }}>
                    {c.diff > 0 ? '▲' : '▼'} {fmt(Math.abs(c.diff))}
                    <span className="muted">
                      {' '}
                      ({fmt(c.previous)} → {fmt(c.current)})
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>Income vs spending, last 12 months</h2>
        </div>
        <PairBars points={series.map((m) => ({ key: m.month, a: m.income, b: m.spend }))} fmt={(c) => fmt(c, currency, { compact: true })} names={['Income', 'Spending']} xFmt={(k) => monthLabel(k).slice(0, 3)} />
      </section>

      <div className="grid grid-2" style={{ marginTop: 16, alignItems: 'start' }}>
        <section className="card">
          <div className="card-head">
            <h2>Category trend</h2>
            <select aria-label="Category" value={pickedCat} onChange={(e) => setCatPick(e.target.value)} style={{ width: 'auto', maxWidth: 200 }}>
              {cats
                .filter((c) => c.kind === 'expense')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              <option value={UNCATEGORISED_ID}>Uncategorised</option>
            </select>
          </div>
          <TrendBars points={catSeries} fmt={(c) => fmt(c, currency, { compact: true })} label={catById.get(pickedCat)?.name ?? 'Spending'} xFmt={(k) => monthLabel(k).slice(0, 3)} height={200} />
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Average by weekday</h2>
          </div>
          <TrendBars points={[1, 2, 3, 4, 5, 6, 0].map((w) => ({ key: String(w), value: weekdays[w].avg }))} fmt={(c) => fmt(c, currency, { compact: true })} label="Average spend" xFmt={(k) => WEEKDAYS[Number(k)]} height={200} />
          <p className="xs muted" style={{ marginBottom: 0 }}>
            Last 90 days, {weekdays[1].days}–{weekdays[0].days} of each weekday.
          </p>
        </section>
      </div>

      <div className="grid grid-3" style={{ marginTop: 16, alignItems: 'start' }}>
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Top merchants</h3>
          {stats.byMerchant.length ? (
            <ol className="small" style={{ paddingLeft: 18, margin: 0 }}>
              {stats.byMerchant.slice(0, 6).map((m) => (
                <li key={m.key} style={{ padding: '3px 0' }}>
                  <span className="row between nowrap" style={{ gap: 6 }}>
                    <span className="truncate">{m.label}</span>
                    <span className="tabular">{fmt(m.amount)}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="small muted">—</p>
          )}
        </section>
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Most frequent</h3>
          {stats.frequentMerchants.length ? (
            <ol className="small" style={{ paddingLeft: 18, margin: 0 }}>
              {stats.frequentMerchants.slice(0, 6).map((m) => (
                <li key={m.key} style={{ padding: '3px 0' }}>
                  <span className="row between nowrap" style={{ gap: 6 }}>
                    <span className="truncate">{m.label}</span>
                    <span className="muted">{m.count}×</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="small muted">—</p>
          )}
        </section>
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Biggest {kind === 'year' || kind === 'lifetime' ? 'months' : kind === 'quarter' ? 'weeks' : 'days'}</h3>
          {topWeeks.length ? (
            <ol className="small" style={{ paddingLeft: 18, margin: 0 }}>
              {topWeeks.map((b) => (
                <li key={b.key} style={{ padding: '3px 0' }}>
                  <span className="row between nowrap" style={{ gap: 6 }}>
                    <span>{b.key.length === 7 ? monthLabel(b.key) : kind === 'quarter' ? `Week of ${fmtDate(b.key)}` : fmtDate(b.key)}</span>
                    <span className="tabular">{fmt(b.amount)}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="small muted">—</p>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>Largest transactions</h2>
        </div>
        {stats.topTransactions.length === 0 ? (
          <p className="small muted">None in this {NOUN[kind]}.</p>
        ) : (
          <ul className="list">
            {stats.topTransactions.slice(0, 8).map((t) => (
              <li key={t.id} className="row between small" style={{ padding: '7px 0', borderBottom: '1px solid var(--border)', gap: 8 }}>
                <span className="truncate">
                  {merchantLabel(t.merchant, t.merchant)}
                  <span className="xs muted" style={{ display: 'block' }}>
                    {fmtDate(t.date)} · {catById.get(t.categoryId ?? '')?.name ?? 'Uncategorised'}
                    {t.ownerId !== data.userId && ` · ${f.memberName(t.ownerId)}`}
                  </span>
                </span>
                <span className="tabular">{fmt(spendValue(t))}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid grid-2" style={{ marginTop: 16, alignItems: 'start' }}>
        <section className="card">
          <div className="card-head">
            <h2>Patterns</h2>
          </div>
          {found.findings.length === 0 ? (
            <p className="small muted">No clear patterns yet. They appear once there&apos;s enough history to be meaningful.</p>
          ) : (
            <ul className="list">
              {found.findings.map((x) => (
                <li key={x.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                  <div className="row" style={{ gap: 6 }}>
                    <strong>{x.title}</strong>
                    <span className={`badge${x.strength === 'strong' ? ' primary' : ''}`}>{x.strength}</span>
                  </div>
                  <div className="small">{x.detail}</div>
                  <div className="xs muted">
                    {x.sample} · {fmtDate(x.range.start)} – {fmtDate(x.range.end)}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {found.notEnoughData.length > 0 && (
            <details className="small" style={{ marginTop: 8 }}>
              <summary>Not enough data yet for {found.notEnoughData.length} other checks</summary>
              <ul className="muted">
                {found.notEnoughData.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </details>
          )}
          <p className="xs muted" style={{ marginBottom: 0 }}>
            Patterns describe what happened together, not what caused it.
          </p>
        </section>
        <section className="card">
          <div className="card-head">
            <h2 className="row nowrap" style={{ gap: 8 }}>
              {hazel && <Mascot size={40} mood={insights.length ? 'thinking' : 'calm'} />}
              Insights
            </h2>
            <a className="small" href="/assistant">
              Ask Hazel
            </a>
          </div>
          {insights.length === 0 ? (
            <p className="small muted">Nothing stands out right now.</p>
          ) : (
            <ul className="list">
              {insights.slice(0, 6).map((i) => (
                <li key={i.id} className="row nowrap" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', gap: 10, alignItems: 'flex-start' }}>
                  <span className="stat-icon" style={{ background: i.tone === 'warning' ? 'var(--warn-bg)' : i.tone === 'positive' ? 'var(--good-bg)' : undefined }}>
                    <Icon name={i.icon} size={16} />
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <strong>{i.title}</strong>
                    <span className="small" style={{ display: 'block' }}>
                      {i.detail}
                    </span>
                    {i.figures.length > 0 && (
                      <span className="xs" style={{ display: 'block' }}>
                        {i.figures.map((g) => `${g.label}: ${g.value}`).join(' · ')}
                      </span>
                    )}
                    <span className="xs muted" style={{ display: 'block' }}>
                      {i.basis}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <p className="small muted" style={{ marginTop: 16 }}>
        Need a spreadsheet? The <a href="/dashboard">monthly report</a> exports to Excel.
      </p>
    </>
  );
}
