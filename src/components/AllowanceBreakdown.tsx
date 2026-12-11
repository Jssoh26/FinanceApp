import type { AllowanceResult } from '@/lib/budget';
import type { Cents } from '@/lib/money';
import { Alert } from './ui';

/** Shows exactly how the daily allowance was calculated. */
export function AllowanceBreakdown({
  result,
  available,
  bills,
  savings,
  recurring,
  goalPlans,
  today,
  resetDate,
  fmt,
  fmtDate,
}: {
  result: AllowanceResult;
  available: Cents;
  bills: Cents;
  savings: Cents;
  recurring?: Cents;
  goalPlans?: Cents;
  today: string;
  resetDate: string | null;
  fmt: (c: Cents) => string;
  fmtDate: (d: string) => string;
}) {
  if (!result.ok) {
    return <Alert kind="warn">{result.error}</Alert>;
  }
  return (
    <div className="calc" aria-label="Daily allowance calculation">
      <div>
        <span>Available balance</span>
        <span>{fmt(available)}</span>
      </div>
      <div>
        <span>− Upcoming bills you entered</span>
        <span>{fmt(bills)}</span>
      </div>
      {recurring != null && (
        <div>
          <span>− Recurring bills due before reset</span>
          <span>{fmt(recurring)}</span>
        </div>
      )}
      <div>
        <span>− Savings to set aside</span>
        <span>{fmt(savings)}</span>
      </div>
      {goalPlans != null && (
        <div>
          <span>− Planned goal contributions</span>
          <span>{fmt(goalPlans)}</span>
        </div>
      )}
      <div className="total">
        <span>Amount left</span>
        <span className={result.amountLeft < 0 ? 'over' : undefined}>{fmt(result.amountLeft)}</span>
      </div>
      <div>
        <span>
          Days remaining
          <br />
          <span className="small muted">
            {fmtDate(today)} (today, included) to {resetDate && fmtDate(resetDate)} (reset, excluded)
          </span>
        </span>
        <span>{result.daysRemaining}</span>
      </div>
      <div className="total">
        <span>
          Daily allowance = max(0, {fmt(result.amountLeft)}) ÷ {result.daysRemaining}
        </span>
        <span>{fmt(result.dailyAllowance)}</span>
      </div>
      {result.shortfall > 0 && (
        <div style={{ display: 'block', marginTop: 10 }}>
          <Alert kind="error">
            Shortfall: {fmt(result.shortfall)}. What&apos;s already spoken for is more than your balance, so there&apos;s nothing left to spend each day until you top up or reduce
            it.
          </Alert>
        </div>
      )}
    </div>
  );
}
