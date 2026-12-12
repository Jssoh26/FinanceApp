'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { rollUp, topLevel, useCategoryUsage, useGame, useInsights, useSavedAllowance, useUpcomingBills } from '@/components/hooks';
import { RankedBars, TrendBars } from '@/components/charts';
import { Alert, EmptyState, Progress, Ring, Segmented, StatCard } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { MascotTip } from '@/components/brand';
import { addDays, addMonths, monthOf, periodFor, type PeriodKind } from '@/lib/dates';
import { firstDate, forecastMonth, merchantLabel, monthlySeries, periodStats, spendValue } from '@/lib/analytics';
import { goalProgress } from '@/lib/planning';
import { budgetUsage } from '@/lib/budget';
import { KIND_LABELS } from '@/lib/types';

const PERIOD_NOUN: Record<PeriodKind, string> = { day: 'day', week: 'week', month: 'month', quarter: 'quarter', year: 'year', lifetime: 'lifetime' };
const PERIODS: { value: PeriodKind; label: string }[] = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'year', label: 'Year' },
  { value: 'lifetime', label: 'All time' },
];

function greeting(hourText: string) {
  const h = Number(hourText);
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default function HomePage() {
  const f = useFinance();
  const { data, today, fmt, fmtDate, catById, topOf } = f;
  const [period, setPeriod] = useState<PeriodKind>((data.profile.default_period as PeriodKind) ?? 'month');
  const hasHousehold = data.households.length > 0;
  const [view, setView] = useState<'personal' | 'joint'>(hasHousehold && data.profile.dashboard_view !== 'personal' ? 'joint' : 'personal');
  const game = useGame();
  const insights = useInsights();
  const bills = useUpcomingBills(addDays(today, 15));
  const usage = useCategoryUsage(monthOf(today));
  const { allowance, budget } = useSavedAllowance();

  const rows = useMemo(() => rollUp(view === 'joint' ? [...f.ledger, ...f.sharedLedger] : f.ledger, topOf), [view, f.ledger, f.sharedLedger, topOf]);
  const p = periodFor(period, today, { monthStartDay: data.profile.month_start_day, firstDate: firstDate(rows) });
  const cats = useMemo(() => topLevel([...data.categories, ...data.sharedCategories]), [data.categories, data.sharedCategories]);
  const stats = useMemo(() => periodStats(rows, p, today, cats), [rows, p.start, p.end, today, cats]); // eslint-disable-line react-hooks/exhaustive-deps
  const prev = useMemo(() => (p.previous ? periodStats(rows, p.previous, p.previous.end, cats) : null), [rows, p.previous?.start, cats]); // eslint-disable-line react-hooks/exhaustive-deps
  const thisMonth = monthOf(today);
  const series = useMemo(() => monthlySeries(rows, addMonths(thisMonth, -5), thisMonth, cats), [rows, thisMonth, cats]);
  const forecast = useMemo(() => forecastMonth(f.ledger, today, bills.lines.filter((l) => monthOf(l.date) === thisMonth).reduce((n, l) => n + l.amount, 0)), [f.ledger, today, bills.lines, thisMonth]);

  const name = data.profile.first_name || data.profile.display_name || '';
  const hour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: data.profile.time_zone }).format(new Date());
  const isNew = data.transactions.length === 0 && data.manualEntries.length === 0;
  const spendChange = prev && prev.spend ? (stats.spend - prev.spend) / prev.spend : null;
  const spentToday = rows.filter((r) => r.date === today).reduce((n, r) => n + spendValue(r), 0);
  const monthLimit = budget?.monthly_budget ?? null;
  const monthSpend = series.at(-1)?.spend ?? 0;
  const goals = data.goals.filter((g) => g.status === 'active').slice(0, 3);
  const recent = [...data.transactions].sort((a, b) => b.txn_date.localeCompare(a.txn_date) || b.created_at.localeCompare(a.created_at)).slice(0, 5);
  const overBudget = usage.filter((u) => u.target && u.spent > u.target);

  const steps = [
    { done: !!budget, label: 'Set your balance and reset date', href: '/budget' },
    { done: !isNew, label: 'Import a statement or add a transaction', href: '/import' },
    { done: data.goals.length > 0, label: 'Create your first savings goal', href: '/goals' },
    { done: data.recurring.length > 0, label: 'Add your regular bills', href: '/recurring' },
  ];

  return (
    <div className="stack">
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <p className="muted small" style={{ margin: 0 }}>
            {fmtDate(today)}
          </p>
          <h1>
            {greeting(hour)}
            {name ? `, ${name}` : ''}
          </h1>
        </div>
        <div className="btn-row">
          {hasHousehold && (
            <Segmented
              label="Whose money"
              size="sm"
              value={view}
              onChange={setView}
              options={[
                { value: 'personal', label: 'Just me' },
                { value: 'joint', label: 'With shared' },
              ]}
            />
          )}
        </div>
      </div>

      {f.missingCurrencies.length > 0 && (
        <Alert kind="warn">
          {f.unconvertedCount} transaction(s) in {f.missingCurrencies.join(', ')} are left out of totals until you add an exchange rate. <Link href="/settings/currency">Add a rate</Link>
        </Alert>
      )}
      {data.pendingInvitations.length > 0 && (
        <Alert kind="info">
          You have {data.pendingInvitations.length} household invitation{data.pendingInvitations.length === 1 ? '' : 's'}. Nothing is shared until you accept.{' '}
          <Link href="/together">Review</Link>
        </Alert>
      )}

      {isNew && (
        <div className="card tint">
          <MascotTip show={data.profile.mascot_enabled} mood="wave" size={72}>
            <strong>Welcome to StashIt!</strong> Here&apos;s how to get going. Your numbers appear as soon as you add real data — nothing here is made up.
          </MascotTip>
          <ol className="list" style={{ marginTop: 12 }}>
            {steps.map((s) => (
              <li key={s.label}>
                <span className="stat-icon" style={{ width: 28, height: 28, background: s.done ? 'var(--good-bg)' : undefined, color: s.done ? 'var(--good)' : undefined }}>
                  <Icon name={s.done ? 'check' : 'arrow-right'} size={15} />
                </span>
                <span className="grow" style={{ textDecoration: s.done ? 'line-through' : undefined, color: s.done ? 'var(--muted)' : undefined }}>
                  {s.label}
                </span>
                {!s.done && (
                  <Link className="button small secondary" href={s.href}>
                    Start
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="row between">
        <Segmented label="Period" value={period} onChange={setPeriod} options={PERIODS} />
        <span className="small muted">{p.label}</span>
      </div>

      <div className="stats">
        <StatCard
          label="Spent"
          icon="wallet"
          value={fmt(stats.spend)}
          estimate={stats.estimated}
          sub={
            spendChange == null ? (
              p.previous ? 'nothing to compare yet' : `${stats.txnCount} transactions`
            ) : (
              <span style={{ color: spendChange > 0 ? 'var(--bad)' : 'var(--good)' }}>
                {spendChange > 0 ? '▲' : '▼'} {Math.abs(Math.round(spendChange * 100))}% vs previous {PERIOD_NOUN[period]}
              </span>
            )
          }
        />
        <StatCard label="Income" icon="briefcase" value={fmt(stats.income)} sub={stats.savingsRate != null ? `${Math.round(stats.savingsRate * 100)}% saved` : 'transfers excluded'} />
        <StatCard
          label="Left per day"
          icon="gauge"
          value={allowance?.ok ? fmt(allowance.dailyAllowance) : '—'}
          tone={allowance?.ok && allowance.dailyAllowance > 0 && spentToday > allowance.dailyAllowance ? 'bad' : undefined}
          sub={
            allowance?.ok ? (
              `${fmt(spentToday)} spent today · ${allowance.daysRemaining} day${allowance.daysRemaining === 1 ? '' : 's'} to reset`
            ) : (
              <Link href="/budget">Set your budget</Link>
            )
          }
        />
        <StatCard label="Saved & invested" icon="piggy-bank" value={fmt(stats.savings)} sub={stats.debtPaid ? `${fmt(stats.debtPaid)} debt repaid` : 'savings transfers this period'} />
      </div>

      <div className="grid grid-2">
        <div className="card">
          <div className="card-head">
            <h2>Where it went</h2>
            <Link className="small" href="/analytics">
              Analytics
            </Link>
          </div>
          <RankedBars
            fmt={(c) => fmt(c)}
            items={stats.byCategory.map((c) => ({ key: c.key, label: c.label, amount: c.amount, color: c.color, icon: catById.get(c.key)?.icon, sub: `${c.count} transaction${c.count === 1 ? '' : 's'}` }))}
          />
          {stats.hasMonthLevel && <p className="hint">Includes manual monthly totals (no day-level detail).</p>}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>This month&apos;s budget</h2>
            <Link className="small" href="/budget">
              Budget
            </Link>
          </div>
          {monthLimit ? (
            <div className="bar-row" style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              <div className="row between small">
                <strong>Overall</strong>
                <span className="num">
                  {fmt(monthSpend)} of {fmt(monthLimit)}
                </span>
              </div>
              <Progress value={monthSpend} max={monthLimit} label="Monthly budget used" tone={budgetUsage(monthSpend, monthLimit, budget?.warn_threshold).status === 'over' ? 'bad' : budgetUsage(monthSpend, monthLimit, budget?.warn_threshold).status === 'near' ? 'warn' : undefined} />
            </div>
          ) : null}
          {usage.filter((u) => u.target).length === 0 ? (
            <EmptyState mascot={false} icon="gauge" title="No category budgets yet" body="Give a few categories a monthly target to see progress here." action={<Link className="button small secondary" href="/budget">Set targets</Link>} />
          ) : (
            <div className="bar-list">
              {usage
                .filter((u) => u.target)
                .sort((a, b) => b.spent / (b.target || 1) - a.spent / (a.target || 1))
                .slice(0, 5)
                .map((u) => {
                  const st = budgetUsage(u.spent, u.target, budget?.warn_threshold);
                  return (
                    <div className="bar-row" key={u.id}>
                      <span className="small truncate" style={{ fontWeight: 600 }}>
                        {u.name}
                      </span>
                      <span className="small num">
                        {fmt(u.spent)} / {fmt(u.target!)}
                      </span>
                      <Progress thin value={u.spent} max={u.target!} tone={st.status === 'over' ? 'bad' : st.status === 'near' ? 'warn' : undefined} label={`${u.name} budget used`} />
                    </div>
                  );
                })}
            </div>
          )}
          {overBudget.length > 0 && (
            <p className="small" style={{ color: 'var(--bad)', marginTop: 10 }}>
              <Icon name="alert-triangle" size={14} /> Over budget: {overBudget.map((u) => u.name).join(', ')}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <div className="card-head">
            <h2>Last 6 months</h2>
            <span className="small muted">spending</span>
          </div>
          {series.some((s) => s.spend) ? (
            <TrendBars label="Spending" fmt={(c) => fmt(c)} xFmt={(m) => new Date(`${m}-15`).toLocaleString('en-SG', { month: 'short' })} points={series.map((s) => ({ key: s.month, value: s.spend }))} />
          ) : (
            <p className="muted small">Your monthly trend appears once you have spending recorded.</p>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Month-end estimate</h2>
            <span className="badge estimate">estimate</span>
          </div>
          {forecast.spentSoFar > 0 || forecast.historicalDaily ? (
            <>
              <div className="hero-figure">{fmt(forecast.projected)}</div>
              <p className="small muted">
                {fmt(forecast.spentSoFar)} spent in {forecast.daysElapsed} of {forecast.daysInMonth} days. {forecast.method}
              </p>
              {monthLimit && (
                <p className="small" style={{ color: forecast.projected > monthLimit ? 'var(--bad)' : 'var(--good)', fontWeight: 600 }}>
                  {forecast.projected > monthLimit ? `About ${fmt(forecast.projected - monthLimit)} over your monthly limit at this pace.` : `About ${fmt(monthLimit - forecast.projected)} under your monthly limit at this pace.`}
                </p>
              )}
            </>
          ) : (
            <p className="muted small">Needs some spending this month or in earlier months.</p>
          )}
        </div>
      </div>

      <div className="grid grid-3">
        <div className="card">
          <div className="card-head">
            <h2>Goals</h2>
            <Link className="small" href="/goals">
              All goals
            </Link>
          </div>
          {goals.length === 0 ? (
            <EmptyState mascot={false} icon="target" title="No goals yet" action={<Link className="button small" href="/goals?new=1">Create a goal</Link>} />
          ) : (
            <ul className="list">
              {goals.map((g) => {
                const gp = goalProgress(g, data.contributions, today);
                return (
                  <li key={g.id}>
                    <Ring pct={gp.pct} size={52} stroke={6} label={`${g.name} ${Math.round(gp.pct * 100)}% saved`}>
                      {Math.round(gp.pct * 100)}%
                    </Ring>
                    <div className="grow">
                      <div className="truncate" style={{ fontWeight: 650 }}>
                        {g.name}
                      </div>
                      <div className="small muted">
                        {fmt(gp.saved, g.currency)} of {fmt(g.target_amount, g.currency)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Coming up</h2>
            <Link className="small" href="/recurring">
              Bills
            </Link>
          </div>
          {bills.lines.length === 0 ? (
            <p className="muted small">No bills due in the next two weeks{data.recurring.length ? '' : ' — add your regular bills to see them here'}.</p>
          ) : (
            <ul className="list">
              {bills.lines.slice(0, 5).map((l) => (
                <li key={`${l.item.id}-${l.date}`}>
                  <span className="stat-icon" style={{ width: 32, height: 32 }}>
                    <Icon name={l.item.kind === 'subscription' ? 'repeat' : 'receipt'} size={16} />
                  </span>
                  <div className="grow">
                    <div className="truncate" style={{ fontWeight: 600 }}>
                      {l.item.name}
                    </div>
                    <div className="small muted">{l.date === today ? 'Today' : fmtDate(l.date)}</div>
                  </div>
                  <span className="num small" style={{ fontWeight: 700 }}>
                    {fmt(l.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Your progress</h2>
            <Link className="small" href="/rewards">
              Rewards
            </Link>
          </div>
          <div className="row nowrap" style={{ gap: 14 }}>
            <Ring pct={(game.xp - game.levelFloor) / Math.max(1, game.nextLevelAt - game.levelFloor)} size={64} label={`Level ${game.level}`}>
              L{game.level}
            </Ring>
            <div>
              <div style={{ fontWeight: 700 }}>{game.levelName}</div>
              <div className="small muted">
                {game.xp} XP · {Math.max(0, game.nextLevelAt - game.xp)} to next level
              </div>
              <div className="small" style={{ marginTop: 4 }}>
                <Icon name="flame" size={14} /> {game.streaks.tracking.current}-day tracking streak
              </div>
            </div>
          </div>
          <p className="hint">Points come from tracking, saving and staying on budget — never from spending.</p>
        </div>
      </div>

      {insights.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2>Insights</h2>
            <Link className="small" href="/analytics">
              More
            </Link>
          </div>
          <div className="grid grid-3">
            {insights.slice(0, 3).map((i) => (
              <div key={i.id} className="achievement" style={{ alignItems: 'flex-start' }}>
                <span className="stat-icon" style={{ background: i.tone === 'warning' ? 'var(--warn-bg)' : i.tone === 'positive' ? 'var(--good-bg)' : undefined, color: i.tone === 'warning' ? 'var(--warn)' : i.tone === 'positive' ? 'var(--good)' : undefined }}>
                  <Icon name={i.icon} size={18} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{i.title}</div>
                  <div className="small">{i.detail}</div>
                  <div className="xs muted">{i.basis}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h2>Recent transactions</h2>
          <Link className="small" href="/transactions">
            See all
          </Link>
        </div>
        {recent.length === 0 ? (
          <p className="muted small">Nothing yet.</p>
        ) : (
          <ul className="list">
            {recent.map((t) => {
              const c = catById.get(t.category_id ?? '');
              return (
                <li key={t.id}>
                  <span className="cat-icon" style={{ background: c?.color ?? 'var(--surface-3)', width: 32, height: 32, borderRadius: 10 }}>
                    <Icon name={c?.icon ?? 'circle-ellipsis'} size={16} />
                  </span>
                  <div className="grow">
                    <div className="truncate" style={{ fontWeight: 600 }}>
                      {merchantLabel(t.merchant, t.description)}
                    </div>
                    <div className="small muted">
                      {fmtDate(t.txn_date)} · {t.kind === 'expense' ? (c?.name ?? 'Uncategorised') : KIND_LABELS[t.kind]}
                    </div>
                  </div>
                  <span className="num" style={{ fontWeight: 700, color: t.direction === 'credit' ? 'var(--good)' : undefined }}>
                    {t.direction === 'credit' ? '+' : '−'}
                    {fmt(t.amount, t.currency)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
