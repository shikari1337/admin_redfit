import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { EmptyState, SectionCard } from '@/components/erp';
import { ErrorNote, Loading, useLoad } from '@/pages/panels/erp/shared';
import { formatDay } from '../../utils/date';
import { getUnmapped } from '../../lib/v2/flow';

/**
 * WHAT HAS NO MATCH (program FLOW, plan 35 section 8a): an unmapped SKU is listed, never guessed. Two lists from
 * `GET /commerce/channels/{id}/sku-mappings/unmapped` (`channels.read`): your products that carry no code for this
 * channel, and the codes the channel sent in files or pulled orders that matched none of your SKUs.
 */
const ChannelUnmapped: React.FC<{ channelId: string }> = ({ channelId }) => {
  const un = useLoad(() => getUnmapped(channelId), [channelId]);
  return (
    <SectionCard title="Codes with no match" description="Nothing is guessed. A channel code that matches none of your SKUs holds its order until you map it.">
      {un.loading && !un.data ? <Loading label="Reading what has no match" /> : un.error ? <ErrorNote error={un.error} what="The list of unmatched codes" onRetry={() => void un.reload()} /> : (
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <h3 className="mb-1 text-sm font-medium text-gray-900">Channel codes that match none of your SKUs</h3>
            {(un.data?.theirs ?? []).length === 0 ? <EmptyState icon={CheckCircle2} title="None" description="Every code the channel has sent is mapped." className="py-6" /> : (
              <ul className="max-h-60 divide-y divide-gray-100 overflow-auto text-sm">
                {un.data!.theirs.map((t, i) => <li key={`${t.code}-${i}`} className="flex flex-wrap justify-between gap-2 py-1.5"><span className="font-mono text-xs">{t.code}</span><span className="text-xs text-gray-500">{t.lines ?? 0} lines, last seen {formatDay(t.last_seen, 'unknown')}</span></li>)}
              </ul>
            )}
          </div>
          <div>
            <h3 className="mb-1 text-sm font-medium text-gray-900">Your products with no code on this channel</h3>
            {(un.data?.ours ?? []).length === 0 ? <EmptyState icon={CheckCircle2} title="None" description="Every product has a code on this channel." className="py-6" /> : (
              <ul className="max-h-60 divide-y divide-gray-100 overflow-auto text-sm">
                {un.data!.ours.map((o, i) => <li key={`${o.variation_id}-${i}`} className="py-1.5"><span className="font-mono text-xs">{o.sku}</span> <span className="text-xs text-gray-500">{o.name}</span></li>)}
              </ul>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
};

export default ChannelUnmapped;
