'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { CategoryChip, MoneyInput, TargetCell } from '@/components/inputs';
import { AllowanceBreakdown } from '@/components/AllowanceBreakdown';
import { computeAllowance, validateResetDate } from '@/lib/budget';
import { addDays, todaySG } from '@/lib/dates';
import { saveBudget, updateCategory } from '@/lib/data';
import type { Cents } from '@/lib/money';

export default function BudgetPage() {
  const { data, reload } = useFinance();
  const b = data.budget;
  const [available, setAvailable] = useState<Cents | null>(b?.available_balance ?? null);
  const [bills, setBills] = useState<Cents | null>(b?.upcoming_bills ?? 0);
  const [savings, setSavings] = useState<Cents | null>(b?.savings_set_aside ?? 0);
  const [resetDate, setResetDate] = useState(b?.reset_date ?? '');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [catBusy, setCatBusy] = useState<string | null>(null);

  const today = todaySG();
  const resetError = resetDate ? validateResetDate(resetDate, today) : null;
  const preview = computeAllowance({ available: available ?? 0, bills: bills ?? 0, savings: savings ?? 0, resetDate: resetDate || null, today });

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (available == null) return setMsg({ kind: 'error', text: 'Enter your current available balance.' });
    const err = validateResetDate(resetDate || null, todaySG());
    if (err) return setMsg({ kind: 'error', text: err });
    setBusy(true);
    try {
      await saveBudget({ available_balance: available, upcoming_bills: bills ?? 0, savings_set_aside: savings ?? 0, reset_date: resetDate, use_history: b?.use_history ?? false });
      await reload();
      setMsg({ kind: 'ok', text: 'Budget saved.' });
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Could not save.' });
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
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Could not save category.' });
    } finally {
      setCatBusy(null);
    }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Budget</h1>
          <p className="muted" style={{ margin: 0 }}>
            What you have now, what&apos;s already spoken for, and when your budget resets. All dates use Singapore time.
          </p>
        </div>
      </div>

      <div className="grid grid-2">
        <form className="card" onSubmit={onSave}>
          <h2>Current position</h2>
          <div className="field">
            <label htmlFor="available">
              Current available balance (S$) <span className="hint">what&apos;s in your account today</span>
            </label>
            <MoneyInput id="available" value={available} onChange={setAvailable} allowNegative allowEmpty={false} />
          </div>
          <div className="field">
            <label htmlFor="bills">
              Upcoming bills still unpaid (S$) <span className="hint">before the reset date</span>
            </label>
            <MoneyInput id="bills" value={bills} onChange={setBills} />
          </div>
          <div className="field">
            <label htmlFor="savings">
              Savings still to set aside (S$)
            </label>
            <MoneyInput id="savings" value={savings} onChange={setSavings} />
          </div>
          <div className="field">
            <label htmlFor="reset">
              Budget reset date <span className="hint">e.g. your next allowance or pay day; must be after today</span>
            </label>
            <input id="reset" type="date" min={addDays(today, 1)} value={resetDate} onChange={(e) => setResetDate(e.target.value)} aria-invalid={!!resetError || undefined} />
            {resetError && <p className="small" style={{ color: 'var(--bad)', margin: '4px 0 0' }}>{resetError}</p>}
          </div>
          {msg && (
            <p className={`alert ${msg.kind}`} role={msg.kind === 'error' ? 'alert' : 'status'}>
              {msg.text} {msg.kind === 'ok' && <Link href="/dashboard">View dashboard →</Link>}
            </p>
          )}
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save budget'}
          </button>
        </form>

        <div className="card">
          <h2>Daily allowance preview</h2>
          <AllowanceBreakdown result={preview} available={available ?? 0} bills={bills ?? 0} savings={savings ?? 0} today={today} resetDate={resetDate || null} />
        </div>
      </div>

      <div className="card">
        <h2>Categories</h2>
        <p className="muted small" style={{ marginTop: -6 }}>
          Tick the categories your <em>upcoming bills</em> already cover — they&apos;re left out of history-based suggestions so the same money isn&apos;t budgeted twice.
          Monthly targets fill the Target column on the dashboard and spreadsheet (you can override them per month there).
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Covered by upcoming bills</th>
                <th className="num">Default monthly target (S$)</th>
              </tr>
            </thead>
            <tbody>
              {data.categories.map((c) => (
                <tr key={c.id}>
                  <td>
                    <CategoryChip name={c.name} color={c.color} />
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
                  <td className="num">
                    <TargetCell value={c.default_target} disabled={catBusy === c.id} onSave={(v) => changeCategory(c.id, { default_target: v })} label={`${c.name} default monthly target`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
