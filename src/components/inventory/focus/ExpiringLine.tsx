import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { canOpenPath } from '@/lib/routePermissions';
import { FOCUS_ROUTE, count, focusLink, plural, readFocus, useFocusKnobs, windowText, type FocusWindow } from '@/lib/inventoryFocus';

/**
 * Batches & expiry: one line, "N products have lots that expire before they sell", opening Product focus on the
 * expiring group. Only where lots are kept, and only when there are some. One question (one row, the group counts).
 */
const ExpiringLine: React.FC = () => {
  const { canAccess, hasPerm } = useAuth();
  const lotsOn = canAccess('batches');
  const allowed = lotsOn && canOpenPath(FOCUS_ROUTE, hasPerm, canAccess);
  // Nothing is sent: the server uses the store's saved thresholds and says which.
  const { knobs, noteKnobs } = useFocusKnobs();
  const [n, setN] = useState(0);
  const [w, setW] = useState<FocusWindow | null>(null);

  useEffect(() => {
    if (!allowed) return undefined;
    let live = true;
    readFocus({ limit: 1 })
      .then((a) => {
        if (!live) return;
        noteKnobs(a.knobs);
        setN(Number(a.groups.find((g) => g.group === 'expiring')?.skus) || 0);
        setW(a.window ?? null);
      })
      .catch(() => { /* the line is left out */ });
    return () => { live = false; };
  }, [allowed, noteKnobs]);

  if (!allowed || n <= 0) return null;
  return (
    <Link to={focusLink('expiring')} data-testid="batches-expire-unsold"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 hover:underline">
      <CalendarClock className="h-4 w-4 shrink-0" aria-hidden />
      <span className="font-medium">{plural(n, 'product has', 'products have')} lots that expire before they sell</span>
      <span className="text-xs text-amber-800">
        {knobs.expiry_days === undefined ? 'Lots that stop selling soon' : `Lots that stop selling within ${count(knobs.expiry_days)} days`}
        {w ? `, against sales in the ${windowText(w, knobs.window_days).replace(/^Last/, 'last')}.` : '.'}
      </span>
    </Link>
  );
};

export default ExpiringLine;
