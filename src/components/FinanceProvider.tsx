'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DataError, loadAll, type LoadedData } from '@/lib/data';
import { currentMonthSG } from '@/lib/dates';
import type { FinanceData } from '@/lib/summary';

interface Ctx {
  data: LoadedData;
  finance: FinanceData;
  reload: () => Promise<void>;
  month: string;
  setMonth: (m: string) => void;
}

const FinanceContext = createContext<Ctx | null>(null);

export function useFinance(): Ctx {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider');
  return ctx;
}

export function FinanceProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [data, setData] = useState<LoadedData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(() => currentMonthSG());

  const reload = useCallback(async () => {
    try {
      setData(await loadAll());
      setError(null);
    } catch (e) {
      if (e instanceof DataError && e.code === 'auth') {
        router.replace('/login');
        return;
      }
      setError(e instanceof Error ? e.message : 'Could not load your data.');
    }
  }, [router]);

  useEffect(() => {
    reload();
  }, [reload]);

  const finance = useMemo<FinanceData | null>(
    () =>
      data && {
        categories: data.categories,
        transactions: data.transactions,
        manualEntries: data.manualEntries,
        monthSettings: data.monthSettings,
      },
    [data],
  );

  if (error) {
    return (
      <main className="container">
        <div className="alert error" role="alert">
          {error}{' '}
          <button className="small secondary" onClick={() => reload()}>
            Retry
          </button>
        </div>
      </main>
    );
  }
  if (!data || !finance) {
    return (
      <main className="container">
        <p className="muted" aria-live="polite">
          Loading your budget…
        </p>
      </main>
    );
  }
  return <FinanceContext.Provider value={{ data, finance, reload, month, setMonth }}>{children}</FinanceContext.Provider>;
}
