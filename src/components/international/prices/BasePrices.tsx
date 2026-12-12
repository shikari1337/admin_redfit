/**
 * Base prices (INTL-ADMIN-4, part 3): freeze the quarter's export base of every pack that can hold one
 * (`POST /pricing/export-bases/freeze`, store_prices.rs `freeze` :984, `FreezeBody` :977, reply views.rs `ExportFreezeView`;
 * accounting.post). The person chooses the quarter; before the confirm the overview's own count of what would be frozen and
 * skipped is shown. After, the server's counts; the skipped packs are counts on screen and their ids a file.
 */
import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { Btn, SectionCard } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Notice } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { intlApi, type FreezeOutcome, type OverviewBases } from '@/lib/v2/intlCheckout';
import { saveBlob } from '@/lib/saveBlob';
import { formatDay } from '@/utils/date';
import { packsCount } from '../intlWords';
import { PriceWriteFailure, QuarterPicker, quarterRefused, quarterDate, quarterWords, type OverviewRead, type QuarterChoice } from './parts';

const idsFile = (out: FreezeOutcome): Blob => {
  const rows = [
    ...out.skipped_no_list_price.map((id) => `${id},No selling price above zero`),
    ...out.skipped_no_gst_rate.map((id) => `${id},No tax rate`),
  ];
  return new Blob([['variation_id,reason', ...rows].join('\r\n'), '\r\n'], { type: 'text/csv' });
};

export const BasePrices: React.FC<{ overview: OverviewRead; onWritten: () => void }> = ({ overview, onWritten }) => {
  const { hasPerm } = useAuth();
  const allowed = hasPerm('accounting.post');
  const o = overview.data;
  const [choice, setChoice] = useState<QuarterChoice>('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState<FreezeOutcome | null>(null);

  const date = quarterDate(o, choice);
  const bases: OverviewBases | null | undefined = choice === 'next' ? o?.next_quarter?.bases : choice === 'this' ? o?.quarter.bases : null;
  const skipped = bases ? Math.max(0, bases.without_base - bases.would_freeze) : 0;
  // A write needs a quarter by name; where the overview cannot name it, only "this quarter" can be sent (the server's own default).
  const named = choice === 'this' || (choice === 'next' && !!date);

  const freeze = async () => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const out = await intlApi.freezeBases(date ? { quarter: date } : {});
      setDone(out);
      setAsking(false);
      onWritten();
    } catch (e) {
      setFailure(e);
      // The days offered are the server's as of the last read: read again so they are its current ones.
      if (quarterRefused(e)) void overview.reload();
    } finally {
      setBusy(false);
    }
  };

  const skippedTotal = done ? done.skipped_no_list_price.length + done.skipped_no_gst_rate.length : 0;
  return (
    <SectionCard
      title={<>Base prices <InfoTip text="The base is the pack's selling price before tax at the time you freeze it. Prices set by a multiplier in a country store are worked from it. It is never a cost, a margin or a tax value." /></>}
      description="Freeze the base prices of a quarter so that multiplier prices can be worked out. A frozen base cannot be frozen again or changed for that quarter."
    >
      <div className="space-y-3">
        {!allowed ? (
          <p className="text-sm text-gray-600">You do not have permission to freeze base prices.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <QuarterPicker overview={o} value={choice} required disabled={busy} onChange={(c) => { setChoice(c); setDone(null); setFailure(null); }} />
              <Btn disabled={!named || busy || (!!o && !!bases && !bases.available)} onClick={() => { setFailure(null); setAsking(true); }}>Freeze base prices</Btn>
            </div>
            {choice !== '' && !o && <p className="text-xs text-gray-600">What would be frozen cannot be counted now. The server will count it when you freeze.</p>}
            {choice !== '' && bases && !bases.available && <p className="text-xs text-gray-600">Base prices are not set up on this server yet.</p>}
            {choice !== '' && bases?.available && (
              <p className="text-sm text-gray-800">
                For {quarterWords(date)}, up to {packsCount(bases.would_freeze)} would be frozen now. {packsCount(bases.frozen)} already hold a frozen base.
                {skipped > 0 ? ` At least ${packsCount(skipped)} would be skipped: ${bases.no_selling_price} have no selling price and ${bases.no_tax_rate} have no tax rate (a pack can lack both).` : ' None is known to be skipped.'}
              </p>
            )}
          </>
        )}
        {failure && !asking ? <PriceWriteFailure error={failure} what="Freezing base prices" /> : null}
        {done && (
          <Notice tone="good" title={`${packsCount(done.frozen)} frozen for ${quarterWords(done.quarter)}`}>
            <p>
              {skippedTotal === 0 ? 'No pack was skipped.'
                : `${packsCount(skippedTotal)} were skipped: ${done.skipped_no_list_price.length} with no selling price above zero and ${done.skipped_no_gst_rate.length} with no tax rate. A skipped pack holds no base price.`}
            </p>
            {skippedTotal > 0 && (
              <Btn variant="outline" size="sm" onClick={() => saveBlob(idsFile(done), 'skipped-packs.csv')}><Download aria-hidden />Download the skipped pack ids</Btn>
            )}
          </Notice>
        )}
      </div>
      <ConfirmDialog open={asking} title="Freeze base prices" confirmLabel="Freeze" busy={busy} onClose={() => { if (!busy) setAsking(false); }} onConfirm={() => void freeze()}>
        <p>
          The base price of every pack that can hold one is frozen for {choice === 'this' && !date ? 'this quarter' : quarterWords(date)}{date ? ` (from ${formatDay(date)})` : ''}.
          {bases?.available ? ` The overview counts up to ${packsCount(bases.would_freeze)} to freeze and at least ${packsCount(skipped)} to skip; the server's own count is shown afterwards.` : ''}
          {' '}A frozen base cannot be frozen again or changed for that quarter.
        </p>
        {failure ? <PriceWriteFailure error={failure} what="Freezing base prices" /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};
