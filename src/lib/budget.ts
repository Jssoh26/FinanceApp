/**
 * Daily allowance.
 *   amount left     = available balance − upcoming bills − savings set-aside
 *   days remaining  = days from today (inclusive) to the reset date (exclusive), Singapore dates
 *   daily allowance = max(0, amount left) ÷ days remaining   (rounded down to the cent)
 *   shortfall       = −amount left when amount left is negative, shown separately
 */
import { daysBetween, isIsoDate } from './dates';
import type { Cents } from './money';

export interface AllowanceInput {
  available: Cents;
  bills: Cents;
  savings: Cents;
  resetDate: string | null;
  today: string; // the user's local date (Singapore by default)
  /** Optional: recurring bills due before the reset date (when the user includes them). */
  recurring?: Cents;
  /** Optional: planned goal contributions due before the reset date (when the user includes them). */
  goalPlans?: Cents;
}

export type AllowanceResult =
  | {
      ok: true;
      daysRemaining: number;
      amountLeft: Cents;
      flexible: Cents;
      dailyAllowance: Cents;
      shortfall: Cents;
    }
  | { ok: false; error: string };

export function validateResetDate(resetDate: string | null, today: string): string | null {
  if (!resetDate) return 'Set a budget reset date.';
  if (!isIsoDate(resetDate)) return 'Reset date is not a valid date.';
  if (daysBetween(today, resetDate) <= 0) return 'The reset date must be in the future (after today).';
  return null;
}

export function computeAllowance(input: AllowanceInput): AllowanceResult {
  const err = validateResetDate(input.resetDate, input.today);
  if (err) return { ok: false, error: err };
  const daysRemaining = daysBetween(input.today, input.resetDate!);
  const amountLeft = input.available - input.bills - input.savings - (input.recurring ?? 0) - (input.goalPlans ?? 0);
  const flexible = Math.max(0, amountLeft);
  return {
    ok: true,
    daysRemaining,
    amountLeft,
    flexible,
    dailyAllowance: Math.floor(flexible / daysRemaining),
    shortfall: amountLeft < 0 ? -amountLeft : 0,
  };
}

export type BudgetStatus = 'none' | 'ok' | 'near' | 'over';

export interface BudgetUsage {
  spent: Cents;
  target: Cents | null;
  remaining: Cents | null;
  pct: number | null; // 0..∞
  status: BudgetStatus;
}

/** Spent vs target with a warning threshold (percent). */
export function budgetUsage(spent: Cents, target: Cents | null, warnThreshold = 80): BudgetUsage {
  if (target == null || target <= 0) return { spent, target, remaining: null, pct: null, status: 'none' };
  const pct = spent / target;
  return { spent, target, remaining: target - spent, pct, status: pct >= 1 ? 'over' : pct * 100 >= warnThreshold ? 'near' : 'ok' };
}

/** Expected spend for the rest of a period at the current pace (an estimate). */
export function expectedRemaining(spent: Cents, daysElapsed: number, daysTotal: number): Cents {
  if (daysElapsed <= 0 || daysTotal <= daysElapsed) return 0;
  return Math.round((spent / daysElapsed) * (daysTotal - daysElapsed));
}
