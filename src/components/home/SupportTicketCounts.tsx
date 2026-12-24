/**
 * The store's tickets to Growcord, counted on the Dashboard (GT-1078, TICKET-DESK-24 A3: "ticket counts displayed on
 * the dashboard for easy tracking and monitoring").
 *
 * One read of the support page's own Open list (`supportAPI.list('open')`: every ticket not closed, at most 200),
 * counted per status in the browser, so a count here always matches the list it opens. Each count opens
 * `/support?status=` on the Open list narrowed to that status.
 *
 * Shown only to people the support page opens for (the route guard's own table, `canOpenPath`). Asked when the
 * dashboard opens and on its Refresh, only while this browser tab is on screen, and again when the person comes back
 * to the tab (at most every 30 seconds); never on a timer. A failed read shows nothing: the dashboard keeps no error
 * box for it, and the support page itself says what went wrong.
 *
 * Not a line of the attention board on purpose: the board lists only queues with work in them and names a source it
 * could not read, while these counts stay on screen at zero for tracking and stay silent when the read fails.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, LifeBuoy } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { supportAPI } from '../../services/api';
import { canOpenPath } from '../../lib/routePermissions';
import { pageVisible, useRefetchOnReturn } from '../../lib/pageActive';
import {
  OPEN_STATUSES, STATUS_TONE, asTickets, openTicketCounts, openTotalText, statusText, TICKET_LIST_CAP,
  type OpenTicketCounts,
} from '../../lib/support';
import { usePanelsGeneration } from '../panelAnalytics/usePanelStats';
import { StatusChip } from '../erp/StatusChip';
import { CARD } from '../erp/Card';
import { cn } from '@/lib/utils';

/** A return to the tab asks again at most this often (the support page's own pace). */
const RETURN_MS = 30_000;

export const SupportTicketCounts: React.FC = () => {
  const { hasPerm, canAccess, modulesLoaded } = useAuth();
  // Wait for the module map: canAccess fails open before it lands.
  const allowed = modulesLoaded && canOpenPath('/support', hasPerm, canAccess);
  const gen = usePanelsGeneration();
  const [counts, setCounts] = useState<OpenTicketCounts | null>(null);
  const seq = useRef(0);
  const lastAt = useRef(0);

  /** Reads the Open list unless it was read less than `minMs` ago; only the newest answer lands. */
  const ask = useCallback((minMs = 0) => {
    if (Date.now() - lastAt.current < minMs) return;
    lastAt.current = Date.now();
    const n = (seq.current += 1);
    supportAPI.list('open')
      .then((d) => { if (n === seq.current) setCounts(openTicketCounts(asTickets(d))); })
      .catch(() => { if (n === seq.current) setCounts(null); });
  }, []);

  useEffect(() => {
    if (!allowed) { seq.current += 1; setCounts(null); return undefined; }
    if (pageVisible()) {
      ask();
      return () => { seq.current += 1; };
    }
    // Opened in a tab that is not on screen: ask when the person first looks at it.
    const first = () => {
      if (!pageVisible()) return;
      document.removeEventListener('visibilitychange', first);
      ask(RETURN_MS);
    };
    document.addEventListener('visibilitychange', first);
    return () => { document.removeEventListener('visibilitychange', first); seq.current += 1; };
    // `gen` is the dashboard's Refresh press.
  }, [allowed, gen, ask]);

  useRefetchOnReturn(() => ask(RETURN_MS), RETURN_MS, allowed);

  if (!allowed || !counts) return null;

  return (
    <section aria-label="Help and support tickets" data-support-counts className={cn(CARD, 'px-4 py-3')}>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
          <LifeBuoy aria-hidden className="size-4 text-gray-400" />Help and support tickets
        </h2>
        <Link to="/support" className="group inline-flex items-center gap-0.5 text-xs text-gray-600 hover:text-gray-900">
          {openTotalText(counts)} not closed
          <ChevronRight aria-hidden className="size-3.5 text-gray-300 group-hover:text-gray-500" />
        </Link>
      </div>
      <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {OPEN_STATUSES.map((s) => (
          <li key={s}>
            <Link to={`/support?status=${s}`} data-support-count={s}
              className="flex h-full flex-col gap-1.5 rounded-lg border border-gray-200 px-3 py-2 hover:border-gray-400 focus-visible:border-gray-400 focus-visible:outline-none">
              <span className="text-xl font-semibold tabular-nums text-gray-900">{counts.byStatus[s].toLocaleString('en-IN')}</span>
              <StatusChip status={s} tone={STATUS_TONE[s] ?? 'neutral'} label={statusText(s)} className="self-start" />
            </Link>
          </li>
        ))}
      </ul>
      {counts.capped && (
        <p className="mt-2 text-xs text-gray-500">Counted from the {TICKET_LIST_CAP} tickets with the latest activity.</p>
      )}
    </section>
  );
};

export default SupportTicketCounts;
