/**
 * Export stock (INTL-ADMIN-CHK-1, design D3): which lots of a pack a person has marked fit to leave India for a
 * country order, and marking or unmarking one with a reason. The backend lists lots per pack (`GET
 * /country-checkout/lots?variation_id`, country_checkout.rs:42) and has no list across packs, so the screen starts
 * from the admin's own pack search (`reviews/ProductPicker`, over `productsAPI.searchVariations`). A lot never marked
 * counts as not eligible.
 */
import React, { useState } from 'react';
import { Boxes } from 'lucide-react';
import { Btn, Chip, EmptyRow, SectionCard, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ProductPicker, type PickedProduct } from '@/components/reviews/ProductPicker';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { lotsOf, REASON, setExportEligibility, type Lot } from '@/lib/v2/intlCheckout';
import { formatDay } from '@/utils/date';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { wallTimeText } from '@/components/organisation/orgWords';
import { daysUntil } from './intlWords';

const daysText = (days: number | null): string => {
  if (days === null) return 'No expiry date';
  if (days < 0) return `Expired ${-days} ${-days === 1 ? 'day' : 'days'} ago`;
  return `${days} ${days === 1 ? 'day' : 'days'}`;
};

export const ExportStock: React.FC = () => {
  const { hasPerm } = useAuth();
  const canMark = hasPerm('products.manage');
  const [pack, setPack] = useState<PickedProduct | null>(null);
  const variationId = pack?.variation_id ?? null;
  const lots = useLoad(() => lotsOf(variationId as string), [variationId], !!variationId);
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

  const rows = lots.data ?? [];
  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5"><Boxes className="h-4 w-4 text-gray-400" aria-hidden />Export stock</span>}
      description="Only lots a person has marked fit for export can fill a country order. Choose a pack to see its lots."
    >
      <div className="space-y-4">
        <div className="max-w-xl">
          <ProductPicker value={pack} onChange={(p) => { setPack(p); setDone(''); }} label="Pack" />
          {pack && !pack.variation_id && (
            <p className="mt-1 text-xs text-amber-700">That is a product, not one pack. Choose one pack of it.</p>
          )}
        </div>
        {done && <Notice tone="good">{done}</Notice>}
        {!canMark && <p className="text-xs text-gray-500">Marking a lot needs the products.manage permission in this store.</p>}
        {!variationId ? (
          <p className="text-sm text-gray-500">The lots of the pack you choose appear here, soonest expiry first, each with whether it is marked fit for export.</p>
        ) : lots.loading ? (
          <Loading label="Reading the lots" />
        ) : lots.error ? (
          <ReadFailure error={lots.error} what="The lots of this pack" onRetry={() => void lots.reload()} />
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
                {rows.length === 0 && <EmptyRow colSpan={7}>This pack has no lots yet. They appear here once stock is received into a batch.</EmptyRow>}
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
