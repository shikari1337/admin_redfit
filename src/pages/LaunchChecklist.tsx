import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, AlertTriangle, XCircle, Loader2, Rocket, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { launchChecklistAPI } from '../services/api';
import { formatDay } from '../utils/date';

/**
 * Ready to take orders (LAUNCH-0 L8): every line of the store's launch checklist from
 * GET /api/v2/commerce/launch-checklist, each with the setting or area that fixes it, and the
 * seller's own "my store is live" mark once every blocking line is done. Read only apart from
 * that mark; the backend decides every line (commerce domain/launch_check.rs).
 */

interface Line {
  code: string;
  ok: boolean;
  blocking: boolean;
  title: string;
  detail: string;
  setting?: string | null;
  area?: string | null;
}
interface Checklist { ready: boolean; lines: Line[]; went_live_at?: string | null; }

/** Where an area line is fixed. */
const AREA_PATH: Record<string, string> = {
  products: '/products',
  pages: '/appearance/pages',
  orders: '/orders',
};

const errorText = (e: any, fallback: string): string => e?.response?.data?.message || e?.message || fallback;

const LaunchChecklist: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<Checklist | null>(null);
  const [busy, setBusy] = useState<'load' | 'live' | null>('load');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy('load');
    setError(null);
    try {
      setData(await launchChecklistAPI.get());
    } catch (e) {
      setError(errorText(e, 'The checklist could not be read. Try again in a minute.'));
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const markLive = async () => {
    setBusy('live');
    setError(null);
    try {
      setData(await launchChecklistAPI.markLive());
    } catch (e) {
      setError(errorText(e, 'The store could not be marked live.'));
    } finally {
      setBusy(null);
    }
  };

  const fix = (l: Line) => {
    if (l.setting) navigate(`/settings?key=${encodeURIComponent(l.setting)}`);
    else if (l.area && AREA_PATH[l.area]) navigate(AREA_PATH[l.area]);
  };

  const open = data ? data.lines.filter((l) => l.blocking && !l.ok).length : 0;

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Ready to take orders</h1>
          <p className="mt-1 text-sm text-gray-600">Finish each step below. Your store is ready when every step that is needed is done.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy !== null}>
          {busy === 'load' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Check again
        </Button>
      </div>

      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}

      {data && (
        <div className={`rounded-xl border px-4 py-3 text-sm ${data.ready ? 'border-green-200 bg-green-50 text-green-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {data.went_live_at
            ? <span>Your store is live since {formatDay(data.went_live_at)}.</span>
            : data.ready
              ? <span>Every needed step is done. Mark your store live when you are happy with it.</span>
              : <span>{open} {open === 1 ? 'step is' : 'steps are'} left before your store can take orders.</span>}
        </div>
      )}

      {data && (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
          {data.lines.map((l) => (
            <li key={l.code} className="flex items-start gap-3 p-4">
              {l.ok
                ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" aria-label="Done" />
                : l.blocking
                  ? <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-label="Needed" />
                  : <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" aria-label="Optional" />}
              <div className="min-w-0 flex-1">
                <p className="font-medium text-gray-900">
                  {l.title}
                  {!l.blocking && !l.ok && <span className="ml-2 text-xs font-normal text-gray-500">optional</span>}
                </p>
                <p className="mt-0.5 text-sm text-gray-600">{l.detail}</p>
                {l.code === 'products' && !l.ok && (
                  <button type="button" onClick={() => navigate('/products/listing-import')} className="mt-1 text-sm font-medium text-red-700 hover:underline">
                    Import from Amazon or your own sheet
                  </button>
                )}
              </div>
              {!l.ok && (l.setting || (l.area && AREA_PATH[l.area])) && (
                <Button size="sm" variant="outline" onClick={() => fix(l)}>Fix</Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {data && !data.went_live_at && (
        <div className="flex justify-end">
          <Button onClick={() => void markLive()} disabled={!data.ready || busy !== null} className="bg-red-600 hover:bg-red-700">
            {busy === 'live' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Rocket className="mr-2 h-4 w-4" />}
            My store is live
          </Button>
        </div>
      )}
    </div>
  );
};

export default LaunchChecklist;
