'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { MoneyInput, TargetCell } from '@/components/inputs';
import { AllowanceBreakdown } from '@/components/AllowanceBreakdown';
import { useCategoryUsage, useGoalPlansBefore, useUpcomingBills } from '@/components/hooks';
import { Alert, CategoryBadge, PageHead, Progress, Toggle, useToast } from '@/components/ui';
import { budgetUsage, computeAllowance, validateResetDate } from '@/lib/budget';
import { addDays, monthOf, weekStart } from '@/lib/dates';
import { saveBudget, updateCategory } from '@/lib/data';
import { spendValue } from '@/lib/analytics';
import type { Cents } from '@/lib/money';
import type { BudgetSettings } from '@/lib/types';

const DEFAULTS: BudgetSettings = {
  available_balance: 0,
  upcoming_bills: 0,
  savings_set_aside: 0,
  reset_date: null,
  use_history: false,
  monthly_budget: null,
  weekly_budget: null,
  daily_limit: null,
  include_recurring: false,
  include_goal_plans: false,
  warn_threshold: 80,
};

export default function BudgetPage() {
  const { data, reload, today, currency, fmt, fmtDate, ledger } = useFinance();
  const toast = useToast();
  const b = { ...DEFAULTS, ...(data.budget ?? {}) };
  const [available, setAvailable] = useState<Cents | null>(data.budget ? b.available_balance : null);
  const [bills, setBills] = useState<Cents | null>(b.upcoming_bills);
  const [savings, setSavings] = useState<Cents | null>(b.savings_set_aside);
  const [resetDate, setResetDate] = useState(b.reset_date ?? '');
  const [includeRecurring, setIncludeRecurring] = useState(b.include_recurring);
  const [includeGoals, setIncludeGoals] = useState(b.include_goal_plans);
  const [monthly, setMonthly] = useState<Cents | null>(b.monthly_budget);
  const [weekly, setWeekly] = useState<Cents | null>(b.weekly_budget);
  const [daily, setDaily] = useState<Cents | null>(b.daily_limit);
  const [warn, setWarn] = useState(b.warn_threshold);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [catBusy, setCatBusy] = useState<string | null>(null);

  const usage = useCategoryUsage(monthOf(today));
  const recurring = useUpcomingBills(resetDate && resetDate > today ? resetDate : addDays(today, 1));
  const goalPlans = useGoalPlansBefore(resetDate || null);
  const resetError = resetDate ? validateResetDate(resetDate, today) : null;
  const preview = computeAllowance({
    available: available ?? 0,
    bills: bills ?? 0,
    savings: savings ?? 0,
    resetDate: resetDate || null,
    today,
    recurring: includeRecurring ? recurring.total : undefined,
    goalPlans: includeGoals ? goalPlans : undefined,
  });

  const spent = useMemo(() => {
    const sum = (from: string) => ledger.filter((r) => r.date >= from && r.date <= today).reduce((n, r) => n + spendValue(r), 0);
    return { month: sum(`${monthOf(today)}-01`), week: sum(weekStart(today)), day: sum(today) };
  }, [ledger, today]);

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (available == null) return setError('Enter your current available balance.');
    const err = validateResetDate(resetDate || null, today);
    if (err) return setError(err);
    if (!(warn >= 50 && warn <= 100)) return setError('The warning level must be between 50% and 100%.');
    setBusy(true);
    try {
      await saveBudget({
        available_balance: available,
        upcoming_bills: bills ?? 0,
        savings_set_aside: savings ?? 0,
        reset_date: resetDate,
        use_history: b.use_history,
        monthly_budget: monthly,
        weekly_budget: weekly,
        daily_limit: daily,
        include_recurring: includeRecurring,
        include_goal_plans: includeGoals,
        warn_threshold: warn,
      });
      await reload();
      toast('Budget saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function changeCategory(id: string, patch: Parameters<typeof updateCategory>[1]) {
    setCatBusy(id);
    try {
      await updateCategory(id, patch);
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save category.', 'error');
    } finally {
      setCatBusy(null);
    }
  }

  const limitRow = (label: string, used: Cents, limit: Cents | null) => {
    const u = budgetUsage(used, limit, warn);
    return (
      <div className="bar-row" key={label}>
        <span className="small" style={{ fontWeight: 600 }}>
          {label}
        </span>
        <span className="small num">{limit == null ? `${fmt(used)} spent · no limit` : `${fmt(used)} of ${fmt(limit)}`}</span>
        {limit != null && <Progress value={used} max={limit} tone={u.status === 'over' ? 'bad' : u.status === 'near' ? 'warn' : undefined} label={`${label} used`} />}
      </div>
    );
  };

  const cats = data.categories.filter((c) => !c.parent_id && c.kind === 'expense' && !c.archived);
  const byId = new Map(usage.map((u) => [u.id, u]));

  return (
    <div className="stack">
      <PageHead title="Budget" subtitle={`What you have now, what's already spoken for, and your spending limits. Amounts in ${currency}; dates in ${data.profile.time_zone}.`} />

      <div className="grid grid-2">
        <form className="card" onSubmit={onSave} noValidate>
          <h2>Current position</h2>
          <div className="field">
            <label htmlFor="available">
              Current available balance <span className="hint">what&apos;s in your account today</span>
            </label>
            <MoneyInput id="available" value={available} onChange={setAvailable} allowNegative allowEmpty={false} />
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="bills">Other bills still unpaid</label>
              <MoneyInput id="bills" value={bills} onChange={setBills} />
            </div>
            <div className="field">
              <label htmlFor="savings">Savings still to set aside</label>
              <MoneyInput id="savings" value={savings} onChange={setSavings} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="reset">
              Budget reset date <span className="hint">your next pay or allowance day; must be after today</span>
            </label>
            <input id="reset" type="date" min={addDays(today, 1)} value={resetDate} onChange={(e) => setResetDate(e.target.value)} aria-invalid={!!resetError || undefined} />
            {resetError && <p className="field-error">{resetError}</p>}
          </div>
          <Toggle
            checked={includeRecurring}
            onChange={setIncludeRecurring}
            label="Subtract recurring bills due before the reset date"
            hint={data.recurring.length ? `${recurring.lines.length} bill(s) from Bills & subscriptions: ${fmt(recurring.total)}` : 'Add bills in Bills & subscriptions to use this.'}
          />
          <Toggle checked={includeGoals} onChange={setIncludeGoals} label="Subtract planned goal contributions" hint={`Planned amounts from your goals: ${fmt(goalPlans)}`} />

          <h3 style={{ marginTop: 8 }}>Spending limits (optional)</h3>
          <div className="field-row">
            <div className="field">
              <label htmlFor="monthly">Monthly</label>
              <MoneyInput id="monthly" value={monthly} onChange={setMonthly} placeholder="No limit" />
            </div>
            <div className="field">
              <label htmlFor="weekly">Weekly</label>
              <MoneyInput id="weekly" value={weekly} onChange={setWeekly} placeholder="No limit" />
            </div>
            <div className="field">
              <label htmlFor="daily">Daily</label>
              <MoneyInput id="daily" value={daily} onChange={setDaily} placeholder="No limit" />
            </div>
          </div>
          <div className="field">
            <label htmlFor="warn">
              Warn me at {warn}% of a budget <span className="hint">used for category and overall alerts</span>
            </label>
            <input id="warn" type="range" min={50} max={100} step={5} value={warn} onChange={(e) => setWarn(Number(e.target.value))} />
          </div>
          {error && <Alert kind="error">{error}</Alert>}
          <button type="submit" disabled={busy} style={{ marginTop: 12 }}>
            {busy ? 'Saving…' : 'Save budget'}
          </button>
        </form>

        <div className="stack">
          <div className="card">
            <h2>Daily allowance preview</h2>
            <AllowanceBreakdown
              result={preview}
              available={available ?? 0}
              bills={bills ?? 0}
              savings={savings ?? 0}
              recurring={includeRecurring ? recurring.total : undefined}
              goalPlans={includeGoals ? goalPlans : undefined}
              today={today}
              resetDate={resetDate || null}
              fmt={(c) => fmt(c)}
              fmtDate={fmtDate}
            />
          </div>
          <div className="card">
            <h2>Limits so far</h2>
            <div className="bar-list">
              {limitRow('Today', spent.day, daily)}
              {limitRow('This week', spent.week, weekly)}
              {limitRow('This month', spent.month, monthly)}
            </div>
            <p className="hint">Spending = expenses minus refunds. Transfers, savings and debt repayments are not counted.</p>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Category budgets</h2>
          <Link href="/settings/categories" className="button secondary small">
            Manage categories
          </Link>
        </div>
        <p className="muted small">
          Default monthly targets apply every month unless you override a month in the Monthly report. Tick &ldquo;Covered by bills&rdquo; for categories your upcoming bills already
          pay, so history-based suggestions don&apos;t budget the same money twice.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>This month</th>
                <th className="num">Default monthly target</th>
                <th>Covered by bills</th>
              </tr>
            </thead>
            <tbody>
              {cats.map((c) => {
                const u = byId.get(c.id);
                const st = budgetUsage(u?.spent ?? 0, u?.target ?? null, warn);
                return (
                  <tr key={c.id}>
                    <td>
                      <CategoryBadge name={c.name} color={c.color} icon={c.icon} />
                    </td>
                    <td style={{ minWidth: 160 }}>
                      <div className="small num" style={{ textAlign: 'left' }}>
                        {fmt(u?.spent ?? 0)}
                        {u?.target != null && <span className="muted"> of {fmt(u.target)}</span>}
                      </div>
                      {u?.target != null && <Progress thin value={u.spent} max={u.target} tone={st.status === 'over' ? 'bad' : st.status === 'near' ? 'warn' : undefined} label={`${c.name} budget used`} />}
                    </td>
                    <td className="num">
                      <TargetCell value={c.default_target} disabled={catBusy === c.id} onSave={(v) => changeCategory(c.id, { default_target: v })} label={`${c.name} default monthly target`} />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${c.name} is covered by upcoming bills`}
                        checked={c.covered_by_bills}
                        disabled={catBusy === c.id}
                        onChange={(e) => changeCategory(c.id, { covered_by_bills: e.target.checked })}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
