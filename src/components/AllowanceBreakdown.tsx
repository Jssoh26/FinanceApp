import type { AllowanceResult } from '@/lib/budget';
import { formatSGD, type Cents } from '@/lib/money';

function fmtDate(d: string) {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Shows exactly how the daily allowance was calculated. */
export function AllowanceBreakdown({
  result,
  available,
  bills,
  savings,
  today,
  resetDate,
}: {
  result: AllowanceResult;
  available: Cents;
  bills: Cents;
  savings: Cents;
  today: string;
  resetDate: string | null;
}) {
  if (!result.ok) {
    return <p className="alert warn">{result.error}</p>;
  }
  return (
    <div className="calc" aria-label="Daily allowance calculation">
      <div>
        <span>Available balance</span>
        <span>{formatSGD(available)}</span>
      </div>
      <div>
        <span>− Upcoming bills</span>
        <span>{formatSGD(bills)}</span>
      </div>
      <div>
        <span>− Savings to set aside</span>
        <span>{formatSGD(savings)}</span>
      </div>
      <div className="total">
        <span>Amount left</span>
        <span className={result.amountLeft < 0 ? 'over' : undefined}>{formatSGD(result.amountLeft)}</span>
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
        <span>Daily allowance = max(0, {formatSGD(result.amountLeft)}) ÷ {result.daysRemaining}</span>
        <span>{formatSGD(result.dailyAllowance)}</span>
      </div>
      {result.shortfall > 0 && (
        <p className="alert error" style={{ marginTop: 10 }} role="alert">
          Shortfall: {formatSGD(result.shortfall)}. Your bills and savings are more than your balance, so there&apos;s nothing left to spend each day until you
          top up or reduce them.
        </p>
      )}
    </div>
  );
}
