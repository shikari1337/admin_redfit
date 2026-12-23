import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Btn, StatusChip, THead, Th, TBody, Tr, Td, BlockSkeleton } from '@/components/erp';
import { TimeSeries } from '@/components/panelAnalytics/Kit';
import { SERIES } from '@/components/panelAnalytics/vizTheme';
import { fmtRupees } from '@/lib/money';
import { useAuth } from '@/contexts/AuthContext';
import { canOpenPath } from '@/lib/routePermissions';
import {
  GROUP_INFO, count, coverText, dayText, errorText, nextStep, pctText, readFocusSku, signalsText, windowText,
  type FocusKnobsState, type FocusRow, type FocusSkuAnswer,
} from '@/lib/inventoryFocus';

/**
 * One product, opened from Product focus, its search tab or Reorder (From sales). Asks the server only when it opens
 * (`GET /analytics/panels/inventory/focus/:sku`): the daily figures of the window, the search words that led to it
 * and its lots. Links to the product, its stock (the Stock levels drawer, through `onStock`) and its batches.
 */
const FocusDrawer: React.FC<{
  /** The SKU to show; null keeps the drawer closed. */
  sku: string | null;
  /** The row it was opened from, shown until the product's own answer comes. */
  row?: FocusRow | null;
  /** The opener's thresholds: the drawer sends the same `sent` as the list, so the group matches (CONTRACT A2). */
  state: FocusKnobsState;
  lotsOn: boolean;
  onClose: () => void;
  /** Opens the stock drawer of Stock levels for this SKU. */
  onStock?: (variationId: string) => void;
}> = ({ sku, row, state, lotsOn, onClose, onStock }) => {
  const { knobs, sent, noteKnobs, rev } = state;
  const sentKey = JSON.stringify(sent);
  const { hasPerm, canAccess } = useAuth();
  const [data, setData] = useState<FocusSkuAnswer | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!sku) { setData(null); setError(''); return undefined; }
    let live = true;
    setLoading(true); setError(''); setData(null);
    readFocusSku(sku, sent)
      .then((d) => { if (live) { setData(d); noteKnobs(d.knobs); } })
      .catch((e) => { if (live) setError(errorText(e, 'Could not read this product.')); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sku, sentKey, rev]);

  // The product's own answer, worked out with the same thresholds; the opener's row until it comes.
  const p: FocusRow | null = data?.product ?? row ?? null;
  const g = p ? GROUP_INFO[p.group] : null;
  const editHref = p?.product_id ? `/products/${p.product_id}/edit` : null;
  const canEdit = !!editHref && canOpenPath(editHref, hasPerm, canAccess);
  const canBatches = lotsOn && canOpenPath('/panel/inventory/batches', hasPerm, canAccess);
  const lots = data?.lots ?? [];

  const figures: Array<[string, string]> = p ? [
    ['Stock', count(p.stock)],
    ['Sells out in', coverText(p)],
    ['Units sold', count(p.units)],
    ['Orders', count(p.orders)],
    ['Sales', fmtRupees(p.sales)],
    ['Last sale', p.last_sold ? dayText(p.last_sold) : 'Never'],
    ['Visits', count(p.visits)],
    ['Views', count(p.views)],
    ['Added to cart', count(p.cart_visits)],
    ['Shown in search', count(p.search_visits)],
    ['Opened from search', count(p.search_opens)],
    ['Search open rate', pctText(p.open_rate) || 'None'],
    ['View to cart', pctText(p.view_to_cart) || 'None'],
    ['Visit to order', pctText(p.visit_to_order) || 'None'],
    ['MRP', p.mrp === null || p.mrp === undefined ? 'Not set' : fmtRupees(p.mrp)],
    ['Selling price', p.price === null || p.price === undefined ? 'Not set' : fmtRupees(p.price)],
    ['Stock value at selling price', fmtRupees(p.retail_value)],
    ...(p.group === 'reorder' || p.group === 'wanted_out'
      ? [['Suggested units', p.suggest_units === null || p.suggest_units === undefined ? 'No sales yet' : count(p.suggest_units)] as [string, string]]
      : []),
  ] : [];

  return (
    <Sheet open={!!sku} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto bg-white sm:max-w-2xl" data-testid="focus-drawer">
        <SheetHeader className="pr-8">
          <SheetTitle className="text-base">{p?.name ?? (loading ? 'Loading' : sku)}</SheetTitle>
          <SheetDescription className="truncate">
            SKU <span className="font-mono">{p?.sku ?? sku}</span>
            {p?.variant ? `, ${p.variant}` : ''}{p?.brand ? `, ${p.brand}` : ''}{p?.category ? `, ${p.category}` : ''}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-5 text-sm">
          {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</div>}

          {p && g && (
            <div className="rounded-md border border-gray-200 bg-white px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip status={p.group} tone={g.tone} label={g.label} />
                {nextStep(p) && <span className="font-medium text-gray-900">{nextStep(p)}</span>}
              </div>
              <div className="mt-1 text-xs text-gray-600">{g.help(knobs)}</div>
            </div>
          )}

          {p && (
            <div className="flex flex-wrap gap-2">
              {canEdit && editHref && <Btn asChild variant="outline" size="sm"><Link to={editHref}>Edit product</Link></Btn>}
              {onStock && p.variation_id && (
                <Btn variant="outline" size="sm" onClick={() => onStock(p.variation_id)}>Stock and lots</Btn>
              )}
              {canBatches && <Btn asChild variant="ghost" size="sm"><Link to="/panel/inventory/batches">Batches &amp; expiry</Link></Btn>}
            </div>
          )}

          {loading && !p && <BlockSkeleton lines={5} />}

          {p && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
              {figures.map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="truncate text-xs text-gray-500">{k}</dt>
                  <dd className="truncate font-medium tabular-nums text-gray-900">{v}</dd>
                </div>
              ))}
            </dl>
          )}

          {data && (
            <section>
              <div className="mb-1 font-semibold text-gray-900">Day by day</div>
              <div className="mb-2 text-xs text-gray-500">{windowText(data.window, knobs.window_days)}. {signalsText(data.window)}</div>
              {data.days.length > 0 ? (
                <TimeSeries data={data.days} xKey="day" granularity="day" height={200}
                  series={[
                    { key: 'visits', name: 'Visits', color: SERIES[0] },
                    { key: 'cart_visits', name: 'Added to cart', color: SERIES[1] },
                    { key: 'search_opens', name: 'Opened from search', color: SERIES[2] },
                    { key: 'units', name: 'Units sold', color: SERIES[3] },
                  ]} />
              ) : <div className="text-gray-500">No days to show yet.</div>}
            </section>
          )}

          {data && (
            <section>
              <div className="mb-1 font-semibold text-gray-900">Search words that led to it</div>
              {data.searches.length === 0 ? (
                <div className="text-gray-500">No visit opened it from a search in these days.</div>
              ) : (
                <ul className="divide-y divide-gray-100 rounded-md border border-gray-200">
                  {data.searches.map((s) => (
                    <li key={s.query} className="flex items-center justify-between gap-3 px-3 py-1.5">
                      <span className="min-w-0 truncate text-gray-800" title={s.query}>{s.query}</span>
                      <span className="shrink-0 tabular-nums text-gray-600">{count(s.visits)} {s.visits === 1 ? 'visit' : 'visits'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {data && lotsOn && (
            <section>
              <div className="mb-1 font-semibold text-gray-900">Lots</div>
              {lots.length === 0 ? <div className="text-gray-500">No lot with stock.</div> : (
                <div className="overflow-x-auto rounded-md border border-gray-200">
                  <table className="w-full text-sm">
                    <THead sticky={false}><Th>Batch</Th><Th>Expires</Th><Th num>Units</Th><Th num>MRP</Th><Th>Status</Th></THead>
                    <TBody>
                      {lots.map((l, i) => (
                        <Tr key={`${l.batch_number}-${i}`}>
                          <Td className="font-mono text-xs">{l.batch_number}</Td>
                          <Td className="whitespace-nowrap">{l.expiry_date ? dayText(l.expiry_date) : 'No expiry set'}</Td>
                          <Td num>{count(l.qty_on_hand)}</Td>
                          <Td num>{l.mrp === null || l.mrp === undefined ? '' : fmtRupees(l.mrp)}</Td>
                          <Td><StatusChip status={l.status} label={l.status ? undefined : 'Not set'} /></Td>
                        </Tr>
                      ))}
                    </TBody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default FocusDrawer;
