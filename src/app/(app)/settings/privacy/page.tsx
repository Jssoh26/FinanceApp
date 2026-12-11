'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useFinance } from '@/components/FinanceProvider';
import { SettingsHead } from '@/components/settings';
import { Alert, Progress, useToast } from '@/components/ui';
import { clearReceiptImagePaths, deleteAccount, deleteAllReceiptImages, EXPORT_TABLES, exportMyData, updateProfile } from '@/lib/data';
import { supabaseBrowser } from '@/lib/supabase/client';

type Format = 'xlsx' | 'json' | 'csv';
const CONFIRM = 'DELETE MY ACCOUNT';

export default function PrivacyPage() {
  const { data, reload, today } = useFinance();
  const toast = useToast();
  const [progress, setProgress] = useState<number | null>(null);
  const [csvTable, setCsvTable] = useState('transactions');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const keptPhotos = data.profile.receipt_retention === 'keep';

  async function exportAs(format: Format) {
    setBusy(true);
    setProgress(0);
    try {
      const { toCsv, toJson, toXlsx, download } = await import('@/lib/export/full');
      const tables = await exportMyData((done, total) => setProgress(done / total));
      const stamp = today;
      if (format === 'xlsx') download(await toXlsx(tables), `stashit-data-${stamp}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      else if (format === 'json') download(toJson(tables, new Date().toISOString()), `stashit-data-${stamp}.json`, 'application/json');
      else {
        const t = tables.find((x) => x.table === csvTable)!;
        download(toCsv(t.rows), `stashit-${t.table.replace(/_/g, '-')}-${stamp}.csv`, 'text/csv;charset=utf-8');
      }
      toast('Download ready.', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The export failed.', 'error');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function setRetention(v: 'discard' | 'keep') {
    setBusy(true);
    try {
      await updateProfile({ receipt_retention: v });
      await reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deletePhotos() {
    if (!window.confirm('Delete every receipt photo you kept? The receipts and their items stay.')) return;
    setBusy(true);
    try {
      await deleteAllReceiptImages();
      await clearReceiptImagePaths();
      toast('Receipt photos deleted.', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not delete the photos.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function removeAccount() {
    setDeleteError(null);
    if (confirm !== CONFIRM) return;
    setBusy(true);
    try {
      await deleteAccount();
      await supabaseBrowser().auth.signOut({ scope: 'local' }).catch(() => {});
      try {
        localStorage.clear();
      } catch {
        // ignore
      }
      window.location.assign('/login?deleted=1');
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Your account could not be deleted. Nothing was removed.');
      setBusy(false);
    }
  }

  return (
    <div className="settings-page">
      <SettingsHead title="Privacy & data" subtitle="What StashIt keeps, how to take it with you, and how to delete it." />
      <div className="stack">
        <section className="card stack-sm" aria-labelledby="pv-what">
          <h2 id="pv-what" className="card-title">
            What&apos;s stored
          </h2>
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Transactions and receipts you confirmed, monthly totals, budgets, goals, plans, bills, debts and assets you entered.</li>
            <li>Statement files are read on your device and never uploaded. Account numbers and printed balances aren&apos;t saved.</li>
            <li>Receipt photos are only stored if you choose to keep them, in private storage only you can open.</li>
            <li>Ask Hazel answers on your device. Optional AI answers send only monthly totals and goal progress — never transactions.</li>
            <li>Partners and family see only what you share. Change it under <Link href="/together">Together → Privacy</Link>.</li>
          </ul>
        </section>

        <section className="card stack-sm" aria-labelledby="pv-export">
          <h2 id="pv-export" className="card-title">
            Download all my data
          </h2>
          <p className="small muted" style={{ margin: 0 }}>
            Everything you own in StashIt across {EXPORT_TABLES.length} tables, with full history. The file is built in your browser.
          </p>
          {progress != null && <Progress value={progress} max={1} label="Export progress" />}
          <div className="btn-row">
            <button type="button" disabled={busy} onClick={() => void exportAs('xlsx')}>
              Excel (.xlsx)
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => void exportAs('json')}>
              JSON
            </button>
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
            <div className="field" style={{ marginBottom: 0, flex: '1 1 200px' }}>
              <label htmlFor="pv-csv">One table as CSV</label>
              <select id="pv-csv" value={csvTable} onChange={(e) => setCsvTable(e.target.value)}>
                {EXPORT_TABLES.map((t) => (
                  <option key={t.table} value={t.table}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="secondary" disabled={busy} onClick={() => void exportAs('csv')}>
              Download CSV
            </button>
          </div>
        </section>

        <section className="card stack-sm" aria-labelledby="pv-photos">
          <h2 id="pv-photos" className="card-title">
            Receipt photos
          </h2>
          <div className="stack-sm" role="radiogroup" aria-labelledby="pv-photos">
            <label className="radio-row">
              <input type="radio" name="retention" checked={!keptPhotos} disabled={busy} onChange={() => void setRetention('discard')} />
              <span>
                <strong>Discard after reading</strong> <span className="badge">Default</span>
                <span className="small muted" style={{ display: 'block' }}>
                  Only the details you confirm are saved.
                </span>
              </span>
            </label>
            <label className="radio-row">
              <input type="radio" name="retention" checked={keptPhotos} disabled={busy} onChange={() => void setRetention('keep')} />
              <span>
                <strong>Keep a copy</strong>
                <span className="small muted" style={{ display: 'block' }}>
                  Stored privately so you can look at the original later. You can still choose per receipt.
                </span>
              </span>
            </label>
          </div>
          <div className="btn-row">
            <button type="button" className="ghost danger" disabled={busy} onClick={() => void deletePhotos()}>
              Delete all kept receipt photos
            </button>
          </div>
        </section>

        <section className="card stack-sm" aria-labelledby="pv-clear">
          <h2 id="pv-clear" className="card-title">
            Clear data, keep the account
          </h2>
          <p className="small muted" style={{ margin: 0 }}>
            Remove imports, transactions and rules from <Link href="/data">Imports &amp; rules</Link>.
          </p>
        </section>

        <section className="card stack-sm danger-zone" aria-labelledby="pv-delete">
          <h2 id="pv-delete" className="card-title">
            Delete my account
          </h2>
          <p className="small" style={{ margin: 0 }}>
            This permanently deletes your account, every record you own and any receipt photos you kept. You leave any shared spaces; shared expenses others recorded stay with them. This can&apos;t be
            undone — download your data first if you want a copy.
          </p>
          {deleteError && <Alert kind="error">{deleteError}</Alert>}
          <div className="field">
            <label htmlFor="pv-confirm">
              Type <strong>{CONFIRM}</strong> to confirm
            </label>
            <input id="pv-confirm" value={confirm} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          <div className="btn-row">
            <button type="button" className="danger" disabled={busy || confirm !== CONFIRM} onClick={() => void removeAccount()}>
              Delete my account permanently
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
