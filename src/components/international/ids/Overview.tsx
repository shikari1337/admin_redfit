/**
 * The overview at the top of "Product ids" (INTL-ADMIN-3 round 2): how many packs the catalogue holds and how they stand, and
 * per group its makers with their counts. Read once when the section opens (by the Product facts tab) and again after a step
 * changes something. The groups table is secondary, so it sits behind a toggle.
 */
import React, { useState } from 'react';
import { Btn, EmptyRow, SectionCard, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading } from '@/pages/panels/erp/shared';
import type { Overview } from '@/lib/v2/productIds';
import { IdsReadFailure, type OverviewRead } from './parts';

const Figure: React.FC<{ label: string; value: number; tip?: string }> = ({ label, value, tip }) => (
  <div className="min-w-[8rem]">
    <div className="text-xl font-semibold tabular-nums text-gray-900">{value.toLocaleString()}</div>
    <div className="text-xs text-gray-600">{label}{tip ? <> <InfoTip text={tip} /></> : null}</div>
  </div>
);

const Body: React.FC<{ o: Overview }> = ({ o }) => {
  const [open, setOpen] = useState(false);
  const grouped = o.groups.filter((g) => g.makers.length > 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-6">
        <Figure label="Packs in the catalogue" value={o.active_packs} />
        <Figure label="Still to stage" value={o.to_stage} tip="Active packs that are not in the staging list yet." />
        <Figure label="Staged" value={o.staged} tip="Staged and waiting for their product id." />
        <Figure label="Left out" value={o.left_out} />
        <Figure label="Have a product id" value={o.issued} />
      </div>
      <Btn variant="outline" size="sm" onClick={() => setOpen(!open)}>{open ? 'Hide the groups' : 'Show the groups and their makers'}</Btn>
      {open && (
        <>
          <TableShell>
            <table className="w-full text-sm">
              <THead><Th>Group</Th><Th>Makers</Th><Th num>Staged</Th><Th num>Left out</Th><Th num>Have an id</Th></THead>
              <TBody>
                {grouped.length === 0 && <EmptyRow colSpan={5}>No maker is in a group yet. Put makers in groups in step 3.</EmptyRow>}
                {grouped.map((g) => (
                  <Tr key={g.stratum}>
                    <Td className="text-gray-900">Group {g.stratum}</Td>
                    <Td muted>{g.makers.map((m) => `${m.name ?? 'Maker not named'}${m.pilot ? ' (pilot)' : ''}`).join(', ')}</Td>
                    <Td num>{g.staged}</Td><Td num>{g.left_out}</Td><Td num>{g.issued}</Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
          <p className="text-xs text-gray-600">
            {o.ungrouped.length === 0 ? 'Every maker with staged rows is in a group.' : `${o.ungrouped.length}${o.ungrouped_truncated ? ' or more' : ''} ${o.ungrouped.length === 1 ? 'maker has' : 'makers have'} staged rows and no group yet.`}
          </p>
        </>
      )}
    </div>
  );
};

export const OverviewPanel: React.FC<{ read: OverviewRead }> = ({ read }) => (
  <SectionCard title="Where product ids stand" description="Read when this section opens.">
    {read.loading && !read.data ? <Loading label="Reading the overview" /> : read.error ? <IdsReadFailure error={read.error} what="The overview" onRetry={() => void read.reload()} /> : read.data ? <Body o={read.data} /> : null}
  </SectionCard>
);

export default OverviewPanel;
