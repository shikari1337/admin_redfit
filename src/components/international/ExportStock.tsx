/**
 * Export stock (INTL-ADMIN-CHK-1, design D3): which lots a person has marked fit to leave India for a country order,
 * and marking or unmarking one with a reason. With no pack chosen it lists the store's lots a page at a time (B-CHK-2
 * contract R3: `GET /country-checkout/lots` with `export_eligible`, `limit`, `offset`; never with `variation_id`);
 * choosing a pack (the admin's own pack search, `reviews/ProductPicker`) narrows it to that pack's lots, the call
 * with `variation_id`. A lot never marked counts as not eligible, so "not fit" below includes lots never marked. Until
 * the store-wide list is live (404) the screen says so and the pack search still works.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Boxes } from 'lucide-react';
import { Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ProductPicker, type PickedProduct } from '@/components/reviews/ProductPicker';
import { Loading, Notice, ReasonDialog } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { lotsOf, REASON, setExportEligibility, storeLots, type Lot } from '@/lib/v2/intlCheckout';
import { isNotServed } from '@/lib/v2/erp';
import { formatDay } from '@/utils/date';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { wallTimeText } from '@/components/organisation/orgWords';
import { daysUntil } from './intlWords';

const daysText = (days: number | null): string => {
  if (days === null) return 'No expiry date';
  if (days < 0) return `Expired ${-days} ${-days === 1 ? 'day' : 'days'} ago`;
  return `${days} ${days === 1 ? 'day' : 'days'}`;
};

const PAGE = 50;
type Filter = 'all' | 'fit' | 'not_fit';

export const ExportStock: React.FC = () => {
  const { hasPerm } = useAuth();
  const canMark = hasPerm('products.manage');
  const [pack, setPack] = useState<PickedProduct | null>(null);
  const variationId = pack?.variation_id ?? null;
  const [filter, setFilter] = useState<Filter>('all');
  const [rows, setRows] = useState<Lot[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);
  const load = useCallback(async (offset: number) => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      if (variationId) {
        const l = await lotsOf(variationId);
        if (mine !== seq.current) return;
        setRows(l);
        setTotal(l.length);
      } else {
        const page = await storeLots({
          limit: PAGE, offset, ...(filter === 'fit' ? { export_eligible: true } : filter === 'not_fit' ? { export_eligible: false } : {}),
        });
        if (mine !== seq.current) return;
        setRows((old) => (offset ? [...old, ...page.lots] : page.lots));
        setTotal(page.total);
      }
    } catch (e) {
      if (mine === seq.current) { setError(e); if (!offset) setRows([]); }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [variationId, filter]);
  useEffect(() => { void load(0); return () => { seq.current += 1; }; }, [load]);
  const lots = { reload: () => load(0) };
  const [asking, setAsking] = useState<{ lot: Lot; eligible: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const mark = async (reason: string) => {
    if (!asking) return;
    setBusy(true);
    setFailure(null);
    try {
      await setExportEligibility(asking.lot.batch_id, { export_eligible: asking.eligible, reason });
      setDone(`Lot ${asking.lot.batch_number ?? ''} is now ${asking.eligible ? 'marked fit for export' : 'not fit for export'}.`);
      setAsking(null);
      await lots.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5"><Boxes className="h-4 w-4 text-gray-400" aria-hidden />Export stock</span>}
      description="Only lots a person has marked fit for export can fill a country order. The store's lots are listed here; choose a pack to narrow them to one pack."
    >
      <div className="space-y-4">
        <div className="max-w-xl">
          <ProductPicker value={pack} onChange={(p) => { setPack(p); setDone(''); }} label="Pack" />
          {pack && !pack.variation_id && (
            <p className="mt-1 text-xs text-amber-700">That is a product, not one pack. Choose one pack of it.</p>
          )}
        </div>
        {!variationId && (
          <Field label="Show">
            <SelectInput value={filter} onChange={(e) => setFilter(e.target.value as Filter)} className="max-w-xs">
              <option value="all">All lots</option>
              <option value="fit">Fit for export</option>
              <option value="not_fit">Not fit, or never marked</option>
            </SelectInput>
          </Field>
        )}
        {done && <Notice tone="good">{done}</Notice>}
        {!canMark && <p className="text-xs text-gray-500">You do not have permission to mark lots.</p>}
        {error && !variationId && isNotServed(error) ? (
          <p className="text-sm text-gray-700">The list of all the store's lots arrives with the next release. Choose a pack to see its lots now.</p>
        ) : loading && rows.length === 0 ? (
          <Loading label="Reading the lots" />
        ) : error ? (
          <ReadFailure error={error} what="The lots" onRetry={() => void load(0)} />
        ) : (
          <TableShell>
            <table className="w-full text-sm">
              <THead>
                <Th>Batch</Th>
                <Th num>On hand</Th>
                <Th>Expires</Th>
                <Th num>Days left</Th>
                <Th>Fit for export <InfoTip text="A lot that was never marked counts as not fit. Marking or unmarking keeps the earlier mark with its reason." /></Th>
                <Th>Reason</Th>
                <Th><span className="sr-only">Action</span></Th>
              </THead>
              <TBody>
                {rows.length === 0 && <EmptyRow colSpan={7}>No lots to show. They appear here once stock is received into a batch.</EmptyRow>}
                {rows.map((lot) => {
                  const left = daysUntil(lot.expiry_date);
                  const fit = lot.export_eligible === true;
                  return (
                    <Tr key={lot.batch_id}>
                      <Td className="font-medium text-gray-900">{lot.batch_number ?? 'No batch number'}</Td>
                      <Td num>{lot.qty_on_hand}</Td>
                      <Td muted>{lot.expiry_date ? formatDay(lot.expiry_date, lot.expiry_date) : 'Not given'}</Td>
                      <Td num className={left !== null && left < 0 ? 'text-red-700' : undefined}>{daysText(left)}</Td>
                      <Td>
                        {lot.export_eligible === null
                          ? <Chip>Not marked</Chip>
                          : <Chip tone={fit ? 'green' : 'amber'}>{fit ? 'Fit for export' : 'Not fit'}</Chip>}
                        {lot.set_at && <div className="text-xs text-gray-500">{wallTimeText(lot.set_at)}</div>}
                      </Td>
                      <Td muted className="max-w-xs truncate" title={lot.reason ?? undefined}>{lot.reason ?? ''}</Td>
                      <Td className="whitespace-nowrap text-right">
                        <Btn size="sm" variant="outline" disabled={!canMark} onClick={() => { setFailure(null); setDone(''); setAsking({ lot, eligible: !fit }); }}>
                          {fit ? 'Unmark' : 'Mark fit for export'}
                        </Btn>
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
        )}
        {!variationId && !error && rows.length < total && (
          <div><Btn variant="outline" size="sm" disabled={loading} onClick={() => void load(rows.length)}>{loading ? 'Reading' : 'Show more lots'}</Btn></div>
        )}
      </div>
      <ReasonDialog
        open={!!asking}
        title={asking?.eligible ? 'Mark this lot fit for export' : 'Take this lot off export'}
        confirmLabel={asking?.eligible ? 'Mark fit for export' : 'Unmark'}
        label={asking?.eligible ? 'Why this lot is fit to leave India' : 'Why this lot is not fit to leave India'}
        min={REASON.min}
        max={REASON.max}
        busy={busy}
        onClose={() => { if (!busy) setAsking(null); }}
        onConfirm={(reason) => void mark(reason)}
      >
        <p>
          {asking?.eligible
            ? `Lot ${asking.lot.batch_number ?? ''} can fill country orders from now on.`
            : `Lot ${asking?.lot.batch_number ?? ''} is no longer offered to country orders.`}
        </p>
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

export default ExportStock;
