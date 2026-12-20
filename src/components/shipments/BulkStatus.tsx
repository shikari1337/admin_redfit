import { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { v2call } from '@/lib/v2/http';
import { syncResults, SYNC_PAGE_SIZE, type SyncOutcome } from '@/lib/deliverySupport';

const outcomeText: Record<SyncOutcome, string> = {
  updated: 'Updated', unchanged: 'No change', failed: 'Check failed', skipped: 'Skipped',
};
type Row = { id: string; label: string };
interface Props {
  rows: Row[];
  selected: string[];
  disabled: boolean;
  onDone: () => void;
}

/** Deliberately scoped to the visible page. Never fall back to store-wide sync. */
export function BulkStatus({ rows, selected, disabled, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState(false);
  const [results, setResults] = useState<(Row & { outcome: SyncOutcome })[]>([]);
  const picked = selected.length ? rows.filter(row => selected.includes(row.id)) : rows;
  const latest = useRef(onDone);
  latest.current = onDone;
  const submit = async () => {
    if (lock.current || disabled || !picked.length || picked.length > SYNC_PAGE_SIZE) return;
    const ids = picked.map(row => row.id);
    lock.current = true; setBusy(true); setResults([]); setError(false);
    try {
      const response = await v2call<unknown>('POST', '/api/v2/ship/shipments/status-sync/bulk', { data: { ids }, timeout: 180_000 });
      const outcome = syncResults(response, ids);
      setResults(picked.map(row => ({ ...row, outcome: outcome.get(row.id)! })));
      latest.current();
    } catch {
      setError(true);
    } finally {
      lock.current = false; setBusy(false);
    }
  };
  if (!rows.length && !busy && !results.length && !error) return null;
  return (
    <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong className="text-slate-900">Courier status</strong>
          <div className="text-xs text-slate-600">Select shipments or check every tracked parcel on this page.</div>
        </div>
        <Button size="sm" variant="outline" onClick={submit} className="gap-2 bg-white"
          disabled={busy || disabled || !picked.length || picked.length > SYNC_PAGE_SIZE}>
          <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
          {busy ? 'Checking couriers…' : (selected.length ? 'Refresh selected' : 'Refresh page') + ' (' + picked.length + ')'}
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-amber-900">The courier checks could not be confirmed. Reload the list before trying again.</p>}
      {!!results.length && (
        <details className="mt-2 text-sm" role="status">
          <summary className="cursor-pointer font-medium text-slate-800">
            Last check · {Object.entries(outcomeText).map(([outcome, text]) => text + ' ' + results.filter(r => r.outcome === outcome).length).join(' · ')}
          </summary>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {results.map(r => <li key={r.id} className="flex flex-wrap justify-between gap-2 rounded-md border bg-white px-2 py-1.5 text-xs">
              <span className="break-all">{r.label}</span>
              <span className={r.outcome === 'failed' ? 'text-red-700' : 'text-slate-700'}>{outcomeText[r.outcome]}</span>
            </li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
