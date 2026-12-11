'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { DataError, loadAll, type LoadedData } from '@/lib/data';
import { monthOf, todayIn } from '@/lib/dates';
import { makeConverter, type Converter } from '@/lib/fx';
import { formatDate } from '@/lib/locale';
import { formatMoney, type Cents } from '@/lib/money';
import { buildLedger, type LedgerRow } from '@/lib/analytics';
import type { FinanceData } from '@/lib/summary';
import type { Category, Transaction } from '@/lib/types';
import { applyAppearance } from '@/lib/theme';
import { Alert, LoadingPage } from './ui';

export interface Finance {
  data: LoadedData;
  /** Own records with every amount converted into the display currency (rows without a rate are left out). */
  finance: FinanceData;
  ledger: LedgerRow[];
  /** Rows other household members chose to share with you, converted the same way. */
  sharedLedger: LedgerRow[];
  currency: string;
  today: string;
  convert: Converter;
  /** Converts to the display currency at a date; null when no rate is stored. */
  toDisplay: (cents: Cents, currency: string, date?: string) => Cents | null;
  /** Currencies used by saved rows that have no stored rate (those rows are left out of totals). */
  missingCurrencies: string[];
  unconvertedCount: number;
  hasEstimates: boolean;
  fmt: (cents: Cents, currency?: string, opts?: { compact?: boolean; sign?: boolean }) => string;
  fmtDate: (iso: string | null | undefined) => string;
  catById: Map<string, Category>;
  /** Top-level id for a category (a subcategory rolls up to its parent). */
  topOf: (categoryId: string | null) => string | null;
  memberName: (userId: string | null | undefined) => string;
  reload: () => Promise<void>;
  loadAllHistory: () => Promise<void>;
  allHistoryLoaded: boolean;
  month: string;
  setMonth: (m: string) => void;
}

const FinanceContext = createContext<Finance | null>(null);

export function useFinance(): Finance {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider');
  return ctx;
}

type Gate = 'app' | 'onboarding';

export function FinanceProvider({ children, gate = 'app' }: { children: React.ReactNode; gate?: Gate }) {
  const router = useRouter();
  const path = usePathname();
  const [data, setData] = useState<LoadedData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [allHistory, setAllHistory] = useState(false);
  const [month, setMonth] = useState<string | null>(null);

  const load = useCallback(
    async (all: boolean) => {
      try {
        const d = await loadAll({ allHistory: all });
        setData(d);
        setError(null);
        applyAppearance({ theme: d.profile.theme, accent: d.profile.accent, motion: d.profile.motion });
      } catch (e) {
        if (e instanceof DataError && e.code === 'auth') {
          router.replace(`/login?next=${encodeURIComponent(path)}`);
          return;
        }
        setError(e instanceof Error ? e.message : 'Could not load your data.');
      }
    },
    [router, path],
  );

  useEffect(() => {
    load(allHistory);
    // Only on first mount; later loads are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep "match device" themes in sync while the app is open.
  useEffect(() => {
    if (!data || data.profile.theme !== 'system' || typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => applyAppearance({ theme: 'system', accent: data.profile.accent, motion: data.profile.motion }, false);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [data]);

  const needsVerify = !!data && !data.emailConfirmed;
  const needsOnboarding = !!data && gate === 'app' && !data.profile.onboarding_completed_at && data.profile.onboarding_step === 'profile';
  useEffect(() => {
    if (needsVerify) router.replace('/verify-email');
    else if (needsOnboarding) router.replace('/welcome');
  }, [needsVerify, needsOnboarding, router]);

  const value = useMemo<Finance | null>(() => {
    if (!data) return null;
    const currency = data.profile.currency || 'SGD';
    const today = todayIn(data.profile.time_zone);
    const convert = makeConverter(data.fxRates, currency);
    const toDisplay = (c: Cents, cur: string, date = today) => convert(c, cur, date)?.cents ?? null;
    const missing = new Set<string>();
    let unconverted = 0;
    let hasEstimates = false;
    const conv = (list: Transaction[]) => {
      const out: (Transaction & { estimated?: boolean })[] = [];
      for (const t of list) {
        const c = convert(t.amount, t.currency || currency, t.txn_date);
        if (!c) {
          missing.add(t.currency);
          unconverted++;
          continue;
        }
        if (c.estimated) hasEstimates = true;
        out.push(c.estimated ? { ...t, amount: c.cents, estimated: true } : t);
      }
      return out;
    };
    const ownTx = conv(data.transactions);
    const sharedTx = conv(data.sharedTransactions);
    const finance: FinanceData = { categories: data.categories, transactions: ownTx, manualEntries: data.manualEntries, monthSettings: data.monthSettings };
    const ledger = buildLedger(finance, { ownerId: data.userId });
    const sharedLedger = buildLedger({ categories: data.sharedCategories, transactions: sharedTx, manualEntries: [], monthSettings: [] }, { ownerId: '' });
    const catById = new Map<string, Category>([...data.sharedCategories, ...data.categories].map((c) => [c.id, c]));
    const topOf = (id: string | null) => {
      if (!id) return null;
      const c = catById.get(id);
      return c?.parent_id ?? id;
    };
    const names = new Map(data.members.map((m) => [m.user_id, m.display_name]));
    const dateFmt = data.profile.date_format;
    return {
      data,
      finance,
      ledger,
      sharedLedger,
      currency,
      today,
      convert,
      toDisplay,
      missingCurrencies: [...missing].sort(),
      unconvertedCount: unconverted,
      hasEstimates,
      fmt: (c, cur = currency, opts) => formatMoney(c, cur, opts),
      fmtDate: (iso) => formatDate(iso, dateFmt),
      catById,
      topOf,
      memberName: (id) => (id === data.userId ? 'You' : (id && names.get(id)) || 'A member'),
      reload: () => load(allHistory),
      loadAllHistory: async () => {
        setAllHistory(true);
        await load(true);
      },
      allHistoryLoaded: allHistory || data.historyFrom === null,
      month: month ?? monthOf(today),
      setMonth,
    };
  }, [data, allHistory, load, month]);

  if (error) {
    return (
      <div className="container">
        <Alert kind="error">
          {error}{' '}
          <button className="small secondary" onClick={() => load(allHistory)}>
            Try again
          </button>
        </Alert>
      </div>
    );
  }
  if (!value || needsVerify || needsOnboarding) {
    return (
      <div className="container">
        <LoadingPage label="Loading your money…" />
      </div>
    );
  }
  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
}
