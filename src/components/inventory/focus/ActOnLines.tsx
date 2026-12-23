import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BlockSkeleton, Card } from '@/components/erp';
import { fmtRupees } from '@/lib/money';
import { useAuth } from '@/contexts/AuthContext';
import { useInventoryLock } from '@/hooks/useInventoryLock';
import { canOpenPath } from '@/lib/routePermissions';
import { cn } from '@/lib/utils';
import InfoTip from '@/components/common/InfoTip';
import type { Tone } from '@/components/erp/StatusChip';
import {
  FOCUS_ROUTE, GROUP_INFO, SEARCH_GROUP_INFO, TONE_MARK, count, errorText, focusLink, plural, readFocus,
  readSearchDemand, searchDemandLink, signalsText, useFocusKnobs, windowText,
  type FocusAnswer, type FocusGroup, type SearchDemandAnswer,
} from '@/lib/inventoryFocus';

/**
 * What to act on, at the top of the Stock desk: one sentence each, with its count, opening Product focus already
 * filtered. Two questions to the server: one focus read (one row, for the group counts) and one search demand read.
 * A store that cannot open Product focus sees nothing here.
 */
/** Each line takes its group's colour, the same as on Product focus. */
interface Line { key: string; tone: Tone; text: string; to: string }

const ActOnLines: React.FC = () => {
  const { canAccess, hasPerm } = useAuth();
  const lotsOn = canAccess('batches');
  const allowed = canOpenPath(FOCUS_ROUTE, hasPerm, canAccess);
  // Nothing is changed on this screen, so nothing is sent: the server uses the store's saved thresholds and says which.
  const { knobs, noteKnobs } = useFocusKnobs();
  const lock = useInventoryLock();
  const fromErp = lock.locked && String(lock.state?.source ?? '').startsWith('erp:');
  const [focus, setFocus] = useState<FocusAnswer | null>(null);
  const [search, setSearch] = useState<SearchDemandAnswer | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!allowed) return undefined;
    let live = true;
    setError('');
    readFocus({ limit: 1 })
      .then((a) => { if (live) { noteKnobs(a.knobs); setFocus(a); } })
      .catch((e) => { if (live) setError(errorText(e, 'Could not read what to act on.')); });
    readSearchDemand({ limit: 1 })
      .then((a) => { if (live) { noteKnobs(a.knobs); setSearch(a); } })
      .catch(() => { /* the search line is left out */ });
    return () => { live = false; };
  }, [allowed, noteKnobs]);

  if (!allowed) return null;

  const g = (name: FocusGroup) => focus?.groups.find((x) => x.group === name);
  const lines: Line[] = [];
  const wanted = g('wanted_out');
  if (wanted && wanted.skus > 0) {
    lines.push({
      key: 'wanted', tone: GROUP_INFO.wanted_out.tone, to: focusLink('wanted_out'),
      text: `${plural(wanted.skus, 'product is', 'products are')} out of stock and shoppers asked for ${wanted.skus === 1 ? 'it' : 'them'} (${plural(wanted.visits, 'visit', 'visits')})`,
    });
  }
  const reorder = g('reorder');
  if (reorder && reorder.skus > 0) {
    lines.push({
      key: 'reorder', tone: GROUP_INFO.reorder.tone, to: focusLink('reorder'),
      text: `${plural(reorder.skus, 'product needs', 'products need')} reordering: out of stock or ${knobs.cover_days === undefined ? 'selling out soon' : `selling out within ${count(knobs.cover_days)} days`}`,
    });
  }
  const expiring = g('expiring');
  if ((lotsOn || focus?.lots) && expiring && expiring.skus > 0) {
    lines.push({
      key: 'expiring', tone: GROUP_INFO.expiring.tone, to: focusLink('expiring'),
      text: `${plural(expiring.skus, 'product has', 'products have')} lots that expire before they sell`,
    });
  }
  const dead = g('dead');
  if (dead && dead.skus > 0) {
    lines.push({
      key: 'dead', tone: GROUP_INFO.dead.tone, to: focusLink('dead'),
      text: `${plural(dead.skus, 'product', 'products')} in stock ${dead.skus === 1 ? 'has' : 'have'} not sold ${knobs.dead_days === undefined ? 'for a long time' : `in ${count(knobs.dead_days)} days`}, ${fmtRupees(dead.retail_value)} at selling price`,
    });
  }
  const nothing = search?.groups.find((x) => x.group === 'nothing_found');
  if (nothing && nothing.queries > 0) {
    lines.push({
      key: 'nothing', tone: SEARCH_GROUP_INFO.nothing_found.tone, to: searchDemandLink('nothing_found'),
      text: `${plural(nothing.queries, 'search word', 'search words')} found nothing (${plural(nothing.visits, 'visit', 'visits')})`,
    });
  }

  const w = focus?.window;
  return (
    <Card className="p-4" data-testid="stock-act-on">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-1 font-display font-bold text-gray-900">
          What to act on
          <InfoTip text="Each product sits in one group only, the first that fits, so these counts can differ from the Reorder suggestions and Dead stock cards below, which count by their own rules." />
        </div>
        <div className="text-xs text-gray-500">
          {w ? `${windowText(w, knobs.window_days)}.` : ''}{fromErp ? ' Stock comes from your ERP every hour.' : ''}
        </div>
      </div>
      {error && <div className="mt-2 text-sm text-red-700">{error}</div>}
      {!focus && !error && <BlockSkeleton lines={3} className="mt-3" />}
      {focus && (
        <ul className="mt-2 divide-y divide-gray-100">
          {lines.length === 0 && (
            <li className="py-2 text-sm text-gray-600">Nothing to act on in these days: no product is wanted while out of stock, about to sell out, expiring unsold or sitting unsold.</li>
          )}
          {lines.map((l) => (
            <li key={l.key}>
              <Link to={l.to} className="flex items-start gap-2.5 py-2 text-sm text-gray-800 hover:text-gray-950 hover:underline">
                <span aria-hidden className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-sm', TONE_MARK[l.tone])} />
                <span className="tabular-nums">{l.text}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {w && !w.signals_ready && <div className="mt-2 text-xs text-amber-800">{signalsText(w)}</div>}
      {focus && (
        <div className="mt-2 text-xs text-gray-500">
          <Link to={FOCUS_ROUTE} className="font-medium text-gray-700 hover:underline">Open Product focus</Link>
          {' '}for every group, with {count(focus.groups.reduce((n, x) => n + (Number(x.skus) || 0), 0))} active products.
        </div>
      )}
    </Card>
  );
};

export default ActOnLines;
