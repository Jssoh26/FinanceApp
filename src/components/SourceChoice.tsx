'use client';

import { useState } from 'react';
import { useFinance } from './FinanceProvider';
import { upsertMonthSetting } from '@/lib/data';
import { formatSGD } from '@/lib/money';
import type { CategorySpend } from '@/lib/summary';
import type { SpendSource } from '@/lib/types';

/**
 * Lets the user pick which source counts when a manual monthly total and imported transactions
 * cover the same month and category. The choice is saved and used by the dashboard, history
 * suggestions and the spreadsheet alike.
 */
export function SourceChoice({ month, categoryId, spend }: { month: string; categoryId: string; spend: CategorySpend }) {
  const { data, reload } = useFinance();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = data.monthSettings.find((s) => s.month === month && s.category_id === categoryId);

  async function choose(source: SpendSource) {
    setBusy(true);
    setError(null);
    try {
      await upsertMonthSetting(month, categoryId, { source }, current);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {spend.unresolved && <span className="badge warn">Overlap — choose one</span>}
      <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: 'nowrap' }} role="radiogroup" aria-label="Which source counts">
        <label className="checkbox small" style={{ margin: 0 }}>
          <input type="radio" name={`src-${month}-${categoryId}`} checked={spend.source === 'imported' && !spend.unresolved} disabled={busy} onChange={() => choose('imported')} />
          Imported {formatSGD(spend.imported)}
        </label>
        <label className="checkbox small" style={{ margin: 0 }}>
          <input type="radio" name={`src-${month}-${categoryId}`} checked={spend.source === 'manual'} disabled={busy} onChange={() => choose('manual')} />
          Manual {formatSGD(spend.manual ?? 0)}
        </label>
      </div>
      {spend.unresolved && <div className="small muted">Counting imported until you choose.</div>}
      {error && <div className="small" style={{ color: 'var(--bad)' }}>{error}</div>}
    </div>
  );
}
