'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { CategoryChip, MonthSelect, TargetCell } from '@/components/inputs';
import { AllowanceBreakdown } from '@/components/AllowanceBreakdown';
import { SpendingPie } from '@/components/SpendingPie';
import { SourceChoice } from '@/components/SourceChoice';
import { useSavedAllowance } from '@/components/hooks';
import { monthLabel, monthOf } from '@/lib/dates';
import { setUseHistory, upsertMonthSetting } from '@/lib/data';
import type { Cents } from '@/lib/money';
import { PageHead, Alert } from '@/components/ui';
import { computeMonthSummary, monthsWithData, UNCATEGORISED_ID } from '@/lib/summary';
import { suggestAllocations } from '@/lib/suggestions';

function OverUnder({ v, fmt }: { v: Cents | null; fmt: (c: Cents) => string }) {
  if (v == null) return <span className="muted">—</span>;
  if (v === 0) return <span>On target</span>;
  return v > 0 ? <span className="under">Under {fmt(v)}</span> : <span className="over">Over {fmt(-v)}</span>;
}

export default function DashboardPage() {
  const { data, finance, reload, month, setMonth, today, currency, fmt: fmtCur, fmtDate } = useFinance();
  const formatSGD = (c: Cents) => fmtCur(c);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const months = useMemo(() => [monthOf(today), ...monthsWithData(finance)], [finance, today]);
  const summary = useMemo(() => {
    const s = computeMonthSummary(month, finance);
    // Income, savings and debt categories never hold spending; keep the report to spending categories.
    const kinds = new Map(finance.categories.map((c) => [c.id, c]));
    return { ...s, rows: s.rows.filter((r) => { const c = kinds.get(r.categoryId); return !c || (c.kind === 'expense' && (!c.archived || r.spent !== 0)); }) };
  }, [month, finance]);
  const b = data.budget;
  const saved = useSavedAllowance();
  const allowance = saved.allowance;
  const useHistory = b?.use_history ?? false;
  const suggestions = suggestAllocations({
    enabled: useHistory,
    today,
    data: finance,
    flexible: allowance?.ok ? allowance.flexible : 0,
    daysRemaining: allowance?.ok ? allowance.daysRemaining : 0,
  });
  const suggestionByCat = new Map(suggestions.status === 'ok' ? suggestions.items.map((s) => [s.categoryId, s]) : []);
  const unresolved = summary.overlaps.filter((o) => o.unresolved);

  async function toggleHistory(on: boolean) {
    setError(null);
    try {
      await setUseHistory(on);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  async function saveSetting(categoryId: string, patch: { target?: Cents | null; carryover?: Cents | null }) {
    setError(null);
    try {
      const current = data.monthSettings.find((s) => s.month === month && s.category_id === categoryId);
      await upsertMonthSetting(month, categoryId, patch, current);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  async function download() {
    setExporting(true);
    setError(null);
    try {
      const { buildWorkbook, workbookToBytes, exportFileName } = await import('@/lib/export/workbook');
      const bytes = await workbookToBytes(buildWorkbook({ summary, data: finance, budget: b, allowance, suggestions, today, currency }));
      const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exportFileName(month);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      setError('Could not create the spreadsheet. Please try again.');
    } finally {
      setExporting(false);
    }
  }

  const noData = summary.rows.every((r) => !r.hasImported && !r.hasManual) && summary.totalIncome === 0;

  return (
    <div className="stack">
      <PageHead
        title="Monthly report"
        subtitle={`${monthLabel(month)} · amounts in ${currency}`}
        actions={
          <>
            <MonthSelect months={months} value={month} onChange={setMonth} />
            <button onClick={download} disabled={exporting}>
              {exporting ? 'Preparing…' : 'Download Excel'}
            </button>
          </>
        }
      />

      {error && <Alert kind="error">{error}</Alert>}
      {!b && (
        <p className="alert info">
          Start by <Link href="/budget">setting your budget</Link>, then <Link href="/import">import a statement</Link> or <Link href="/manual">enter monthly totals</Link>.
        </p>
      )}
      {unresolved.length > 0 && (
        <p className="alert warn">
          {unresolved.map((o) => o.name).join(', ')}: both a manual total and imported transactions exist for {monthLabel(month)}. Imported is counted until you choose a
          source in the table below — your choice also applies to suggestions and the spreadsheet.
        </p>
      )}
      {summary.needsReviewCount > 0 && (
        <p className="alert info">
          {summary.needsReviewCount} saved transaction{summary.needsReviewCount === 1 ? '' : 's'} in {monthLabel(month)} still need review.{' '}
          <Link href="/transactions?review=1">Review them</Link>
        </p>
      )}

      <div className="stats">
        <div className="card stat">
          <div className="label">Total spending</div>
          <div className="value">{formatSGD(summary.totalSpent)}</div>
          <div className="sub">{monthLabel(month)}</div>
        </div>
        <div className="card stat">
          <div className="label">Left per day</div>
          <div className="value">{allowance?.ok ? formatSGD(allowance.dailyAllowance) : '—'}</div>
          <div className="sub">{allowance?.ok ? `for ${allowance.daysRemaining} day${allowance.daysRemaining === 1 ? '' : 's'} until reset` : 'set a future reset date'}</div>
        </div>
        <div className="card stat">
          <div className="label">Amount left</div>
          <div className="value" style={allowance?.ok && allowance.amountLeft < 0 ? { color: 'var(--bad)' } : undefined}>
            {allowance?.ok ? formatSGD(allowance.amountLeft) : '—'}
          </div>
          <div className="sub">after bills and savings</div>
        </div>
        <div className="card stat">
          <div className="label">{allowance?.ok && allowance.shortfall > 0 ? 'Shortfall' : 'Income'}</div>
          <div className="value" style={allowance?.ok && allowance.shortfall > 0 ? { color: 'var(--bad)' } : undefined}>
            {allowance?.ok && allowance.shortfall > 0 ? formatSGD(allowance.shortfall) : formatSGD(summary.totalIncome)}
          </div>
          <div className="sub">{allowance?.ok && allowance.shortfall > 0 ? 'bills + savings exceed balance' : `${monthLabel(month)}, transfers excluded`}</div>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h2>Spending by category</h2>
          <SpendingPie rows={summary.rows} fmt={formatSGD} />
        </div>
        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>How &quot;left per day&quot; is calculated</h2>
            <span className="spacer" />
            <Link href="/budget" className="small">
              Edit budget
            </Link>
          </div>
          {b && allowance ? (
            <AllowanceBreakdown result={allowance} available={b.available_balance} bills={b.upcoming_bills} savings={b.savings_set_aside} recurring={saved.recurring} goalPlans={saved.goalPlans} today={today} resetDate={b.reset_date} fmt={formatSGD} fmtDate={fmtDate} />
          ) : (
            <p className="muted">
              <Link href="/budget">Set your balance, bills, savings and reset date</Link> to see your daily allowance.
            </p>
          )}
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Categories — {monthLabel(month)}</h2>
          <span className="spacer" />
          <label className="toggle">
            <input type="checkbox" role="switch" checked={useHistory} onChange={(e) => toggleHistory(e.target.checked)} aria-describedby="history-help" />
            Use previous months
          </label>
        </div>
        <p id="history-help" className="small muted" style={{ marginTop: 0 }}>
          {useHistory
            ? 'Suggests how to split the amount left across categories, based on your spending in up to three complete months before this month. Categories covered by upcoming bills are left out.'
            : 'Turn on to get suggested category allowances from your past spending.'}
        </p>
        {suggestions.status === 'insufficient' && <p className="alert warn">{suggestions.reason}</p>}
        {suggestions.status === 'ok' && (
          <p className="small muted">
            Suggestions use {suggestions.monthsUsed.map(monthLabel).join(', ')}
            {suggestions.excluded.length ? `; excluded (covered by bills): ${suggestions.excluded.join(', ')}` : ''}. {suggestions.note}
            {allowance?.ok && allowance.flexible === 0 && ' There is nothing left to allocate right now.'}
          </p>
        )}
        {noData && (
          <p className="muted">
            Nothing recorded for {monthLabel(month)}. <Link href="/import">Import a statement</Link> or <Link href="/manual">add a monthly total</Link>.
          </p>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th className="num">Spent</th>
                <th className="num">Target</th>
                <th className="num">Over/Under</th>
                <th className="num">Carryover</th>
                <th>Source</th>
                {suggestions.status === 'ok' && <th className="num">Suggested until reset</th>}
                {suggestions.status === 'ok' && <th className="num">Per day</th>}
              </tr>
            </thead>
            <tbody>
              {summary.rows.map((r) => {
                const s = suggestionByCat.get(r.categoryId);
                const editable = r.categoryId !== UNCATEGORISED_ID;
                return (
                  <tr key={r.categoryId}>
                    <td>
                      <CategoryChip name={r.name} color={r.color} />
                      {r.coveredByBills && <div className="small muted">covered by bills</div>}
                    </td>
                    <td className="num">{formatSGD(r.spent)}</td>
                    <td className="num">{editable ? <TargetCell value={r.target} label={`${r.name} target for ${monthLabel(month)}`} onSave={(v) => saveSetting(r.categoryId, { target: v })} /> : '—'}</td>
                    <td className="num">
                      <OverUnder v={r.overUnder} fmt={formatSGD} />
                    </td>
                    <td className="num">{editable ? <TargetCell allowNegative value={r.carryover} label={`${r.name} carryover for ${monthLabel(month)}`} onSave={(v) => saveSetting(r.categoryId, { carryover: v })} /> : '—'}</td>
                    <td>
                      {r.overlap ? (
                        <SourceChoice month={month} categoryId={r.categoryId} spend={r} />
                      ) : r.hasManual ? (
                        <span className="badge">Manual</span>
                      ) : r.hasImported ? (
                        <span className="badge">Imported · {r.importedTxnCount}</span>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    {suggestions.status === 'ok' && <td className="num">{s ? formatSGD(s.suggested) : r.coveredByBills ? <span className="muted small">bills</span> : '—'}</td>}
                    {suggestions.status === 'ok' && <td className="num">{s ? formatSGD(s.perDay) : '—'}</td>}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{formatSGD(summary.totalSpent)}</td>
                <td className="num">{summary.rows.some((r) => r.target != null) ? formatSGD(summary.rows.reduce((n, r) => n + (r.target ?? 0), 0)) : ''}</td>
                <td colSpan={suggestions.status === 'ok' ? 5 : 3} />
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          Spent = expenses − refunds. Income and transfers are not counted. Carryover is only filled in if you enter it.
        </p>
      </div>
    </div>
  );
}
