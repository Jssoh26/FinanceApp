'use client';

import { useMemo, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { SettingsHead } from '@/components/settings';
import { Alert, Field, useToast } from '@/components/ui';
import { CurrencySelect } from '@/components/inputs';
import { deleteFxRate, saveFxRates, updateProfile } from '@/lib/data';
import { fetchEcbRates, FX_PROVIDER_NAME } from '@/lib/fx';
import { currencyName } from '@/lib/locale';
import type { FxRate } from '@/lib/types';

export default function CurrencyPage() {
  const { data, currency, today, missingCurrencies, reload } = useFinance();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState(missingCurrencies[0] ?? (currency === 'USD' ? 'EUR' : 'USD'));
  const [date, setDate] = useState(today);
  const [rateText, setRateText] = useState('');

  // Every currency that appears in the user's own records, and the months they appear in.
  const used = useMemo(() => {
    const months = new Map<string, Set<string>>();
    const note = (cur: string | null | undefined, d: string | null | undefined) => {
      if (!cur || cur === currency) return;
      const set = months.get(cur) ?? new Set<string>();
      if (d) set.add(d.slice(0, 7));
      months.set(cur, set);
    };
    for (const t of data.transactions) note(t.currency, t.txn_date);
    for (const g of data.goals) note(g.currency, today);
    for (const t of data.trips) note(t.currency, t.start_date);
    for (const r of data.recurring) note(r.currency, today);
    for (const a of data.assets) note(a.currency, today);
    for (const l of data.liabilities) note(l.currency, today);
    return months;
  }, [data, currency, today]);

  const rates = [...data.fxRates].sort((a, b) => b.rate_date.localeCompare(a.rate_date) || a.base.localeCompare(b.base));

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    try {
      const msg = await fn();
      await reload();
      toast(msg, 'ok');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const fetchLatest = () =>
    run(async () => {
      const list = [...used.keys()];
      if (!list.length) return 'All your records are already in your main currency.';
      const got: FxRate[] = [];
      for (const cur of list) got.push(...(await fetchEcbRates(cur, [currency])));
      await saveFxRates(got);
      return `Saved ${got.length} rate${got.length === 1 ? '' : 's'} for ${got[0]?.rate_date ?? today}.`;
    });

  const fetchHistory = () =>
    run(async () => {
      const jobs: { cur: string; day: string }[] = [];
      for (const [cur, months] of used) for (const m of months) jobs.push({ cur, day: `${m}-15` > today ? today : `${m}-15` });
      if (jobs.length > 60) throw new Error(`That would need ${jobs.length} look-ups. Fetch today's rates instead, or enter the rates you need manually.`);
      const got: FxRate[] = [];
      for (const j of jobs) got.push(...(await fetchEcbRates(j.cur, [currency], j.day)));
      await saveFxRates(got);
      return `Saved ${got.length} historical rate${got.length === 1 ? '' : 's'}.`;
    });

  const addManual = (e: React.FormEvent) => {
    e.preventDefault();
    const rate = Number(rateText.replace(',', '.'));
    if (!(rate > 0) || !Number.isFinite(rate)) return setError('Enter a rate greater than zero.');
    if (from === currency) return setError('Choose a currency different from your main currency.');
    void run(async () => {
      await saveFxRates([{ base: from, quote: currency, rate_date: date, rate, source: 'manual' }]);
      setRateText('');
      return 'Rate saved.';
    });
  };

  return (
    <div className="settings-page">
      <SettingsHead title="Currencies & rates" subtitle="Each amount keeps the currency it was spent in. Totals are converted to your main currency and marked as estimates." />
      <div className="stack">
        {error && <Alert kind="error">{error}</Alert>}
        <section className="card stack-sm" aria-labelledby="cur-main">
          <h2 id="cur-main" className="card-title">
            Main currency
          </h2>
          <Field label="Show totals in" htmlFor="cur-select">
            <CurrencySelect id="cur-select" value={currency} disabled={busy} onChange={(v) => void run(async () => (await updateProfile({ currency: v }), `Totals now shown in ${v}.`))} />
          </Field>
        </section>

        <section className="card stack-sm" aria-labelledby="cur-used">
          <h2 id="cur-used" className="card-title">
            Currencies in your records
          </h2>
          {used.size === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              Everything is in {currency}. Nothing to convert.
            </p>
          ) : (
            <ul className="plain-list small">
              {[...used.keys()].sort().map((c) => (
                <li key={c} className="row between">
                  <span>
                    <strong>{c}</strong> {currencyName(c)}
                  </span>
                  {missingCurrencies.includes(c) ? <span className="badge warn">No rate yet</span> : <span className="badge good">Has a rate</span>}
                </li>
              ))}
            </ul>
          )}
          <div className="btn-row">
            <button type="button" disabled={busy || used.size === 0} onClick={() => void fetchLatest()}>
              Get today&apos;s rates
            </button>
            <button type="button" className="secondary" disabled={busy || used.size === 0} onClick={() => void fetchHistory()}>
              Get rates for past months
            </button>
          </div>
          <p className="xs muted" style={{ margin: 0 }}>
            Rates come from {FX_PROVIDER_NAME}. Only currency codes and dates are sent — never amounts. Some currencies aren&apos;t published; enter those yourself below.
          </p>
        </section>

        <form className="card stack-sm" onSubmit={addManual} aria-labelledby="cur-manual">
          <h2 id="cur-manual" className="card-title">
            Enter a rate yourself
          </h2>
          <div className="grid grid-3">
            <Field label="Currency" htmlFor="cur-from">
              <CurrencySelect id="cur-from" value={from} onChange={setFrom} />
            </Field>
            <Field label="Date" htmlFor="cur-date">
              <input id="cur-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label={`1 ${from} = ? ${currency}`} htmlFor="cur-rate">
              <input id="cur-rate" inputMode="decimal" value={rateText} placeholder="e.g. 1.35" onChange={(e) => setRateText(e.target.value)} />
            </Field>
          </div>
          <div className="btn-row">
            <button type="submit" disabled={busy || !rateText}>
              Save rate
            </button>
          </div>
        </form>

        <section className="card stack-sm" aria-labelledby="cur-list">
          <h2 id="cur-list" className="card-title">
            Saved rates ({rates.length})
          </h2>
          {rates.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              No rates saved yet.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Pair</th>
                    <th className="num">Rate</th>
                    <th>Source</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rates.slice(0, 200).map((r) => (
                    <tr key={`${r.base}${r.quote}${r.rate_date}`}>
                      <td>{r.rate_date}</td>
                      <td>
                        1 {r.base} → {r.quote}
                      </td>
                      <td className="num">{Number(r.rate.toPrecision(6))}</td>
                      <td>{r.source === 'ecb' ? 'ECB' : r.source === 'manual' ? 'You' : 'Statement'}</td>
                      <td>
                        <button type="button" className="ghost danger small" disabled={busy} aria-label={`Delete ${r.base} to ${r.quote} rate for ${r.rate_date}`} onClick={() => void run(async () => (await deleteFxRate(r), 'Rate deleted.'))}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
