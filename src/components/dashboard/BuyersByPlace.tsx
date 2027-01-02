/**
 * Dashboard, Overview tab: Buyers by place (CHANNEL-MONEY-2JAN D): where a channel's buyers are and what they buy, by
 * state, city or PIN code, with a file of the rows. Closed until opened, and only then asked for. The answer holds place
 * names and counts only, never a buyer.
 */
import React, { useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { Segmented, TwinTable, Unavailable, type TwinColumn } from '../panelAnalytics/Kit';
import { usePanelStats } from '../panelAnalytics/usePanelStats';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Button } from '@/components/ui/button';
import { fmtRupees } from '@/lib/money';
import { cn } from '@/lib/utils';
import type { PanelRange } from './periods';
import type { ChannelRow } from './ChannelSales';
import { BlockTitle, csvMoney, downloadCsv, fmtInt, fmtPct } from './shared';

type Level = 'state' | 'city' | 'pincode';
interface PlaceRow { place: string | null; state?: string | null; city?: string | null; orders: number; units: number; value: number; share: number }
interface PlacesAnswer {
  level?: Level;
  rows?: PlaceRow[];
  truncated?: boolean;
  unplaced_orders?: number;
  products?: Array<{ product_id: string | null; name: string; units: number; orders: number; value: number }>;
  contact?: { with_phone?: number; without_phone?: number };
}

const LEVELS: Array<{ key: Level; label: string }> = [
  { key: 'state', label: 'State' }, { key: 'city', label: 'City' }, { key: 'pincode', label: 'PIN code' },
];
const PLACE_WORDS: Record<Level, string> = { state: 'state', city: 'city', pincode: 'PIN code' };

/** The columns that name a place at each level, in the order shown and written to the file. */
const placeColumns = (level: Level): TwinColumn[] => [
  { key: 'place', label: LEVELS.find((l) => l.key === level)!.label, align: 'left' },
  ...(level === 'pincode' ? [{ key: 'city', label: 'City', align: 'left' as const }] : []),
  ...(level !== 'state' ? [{ key: 'state', label: 'State', align: 'left' as const }] : []),
];

/** What the list can be used for, said where its buyers cannot be written to. */
function contactLine(contact: PlacesAnswer['contact']): string {
  const without = Number(contact?.without_phone) || 0;
  const all = without + (Number(contact?.with_phone) || 0);
  if (!without) return '';
  const use = 'Use the list to choose places for your ads and where to keep stock.';
  return without === all
    ? `These orders carry no phone number, so the buyers cannot be messaged. ${use}`
    : `${fmtInt(without)} of ${fmtInt(all)} orders carry no phone number, so those buyers cannot be messaged. ${use}`;
}

export const BuyersByPlace: React.FC<{ range: PanelRange; channels: ChannelRow[] | undefined }> = ({ range, channels }) => {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState('');
  const [level, setLevel] = useState<Level>('state');
  const options = (channels ?? []).filter((c) => c.channel);
  // A channel with no orders in a newly picked period leaves the list: the section goes back to every channel.
  const channel = options.some((c) => c.channel === picked) ? picked : '';
  const { data, loading, error, status } = usePanelStats<PlacesAnswer>('places', range, open, { channel: channel || undefined, level });
  // While another level loads, the last answer stays on screen under its own level's words.
  const shown = data?.level ?? level;
  const rows = data?.rows ?? [];
  const products = data?.products ?? [];
  const unplaced = Number(data?.unplaced_orders) || 0;
  const contact = contactLine(data?.contact);

  const download = () => {
    const places = placeColumns(shown);
    downloadCsv(
      ['buyers-by', shown, channel || 'all-channels', range.from ?? 'start', 'to', range.to ?? 'today'].join('-') + '.csv',
      [
        [...places.map((c) => c.label), 'Orders', 'Units', 'Sales', 'Share of sales %'],
        ...rows.map((r) => [...places.map((c) => r[c.key as 'place' | 'state' | 'city'] ?? ''), r.orders, r.units, csvMoney(r.value), csvMoney(r.share)]),
      ],
    );
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen} data-testid="buyers-by-place">
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-left text-sm font-semibold text-gray-900 shadow-sm">
        Buyers by place
        <ChevronDown aria-hidden className={cn('h-4 w-4 text-gray-500 transition-transform', open && 'rotate-180')} />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Channel" value={channel} onChange={(e) => setPicked(e.target.value)}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm font-medium text-gray-900 shadow-sm">
            <option value="">All channels</option>
            {options.map((c) => <option key={c.channel} value={c.channel!}>{c.label}</option>)}
          </select>
          <Segmented label="Show places by" value={level} onChange={(k) => setLevel(k as Level)} options={LEVELS} />
          <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={loading || !!error || !rows.length} onClick={download}>
            <Download className="mr-1.5 h-4 w-4" />Download
          </Button>
        </div>

        {error ? (
          status === 404
            ? <Unavailable>Buyers by place needs the next server update.</Unavailable>
            : <p role="alert" className="text-sm text-red-700">Could not load buyers by place: {error}</p>
        ) : !data ? (
          <p role="status" className="text-sm text-gray-500">Loading</p>
        ) : (
          <div className={cn('space-y-3', loading && 'opacity-60')} aria-busy={loading || undefined}>
            {contact && <p className="text-sm text-gray-700">{contact}</p>}
            <TwinTable testId="places-table" rows={rows} empty="No orders in this period."
              columns={[
                ...placeColumns(shown),
                { key: 'orders', label: 'Orders', format: (v) => fmtInt(v) },
                { key: 'units', label: 'Units', format: (v) => fmtInt(v) },
                { key: 'value', label: 'Sales', format: (v) => fmtRupees(v) },
                { key: 'share', label: 'Share of sales', format: (v) => (v === null || v === undefined ? '' : fmtPct(Number(v))) },
              ]} />
            {(data.truncated || unplaced > 0) && (
              <p className="text-xs text-gray-500">
                {[
                  data.truncated ? `Only the ${fmtInt(rows.length)} largest places are listed.` : '',
                  unplaced > 0 ? `${fmtInt(unplaced)} ${unplaced === 1 ? 'order has' : 'orders have'} no ${PLACE_WORDS[shown]} and ${unplaced === 1 ? 'is' : 'are'} not listed.` : '',
                ].filter(Boolean).join(' ')}
              </p>
            )}
            {products.length > 0 && (
              <div className="space-y-2">
                <BlockTitle>Top products</BlockTitle>
                <TwinTable testId="places-products" rows={products}
                  columns={[
                    { key: 'name', label: 'Product' },
                    { key: 'orders', label: 'Orders', format: (v) => fmtInt(v) },
                    { key: 'units', label: 'Units', format: (v) => fmtInt(v) },
                    { key: 'value', label: 'Sales', format: (v) => fmtRupees(v) },
                  ]} />
              </div>
            )}
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};
