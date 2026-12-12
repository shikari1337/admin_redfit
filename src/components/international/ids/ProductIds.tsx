/**
 * Product ids (INTL-ADMIN-3, program INTL-3): the steps a person takes to issue product ids, from the catalogue to the issue.
 * The overview is read once by the Product facts tab and handed in; each step reads its own state from the server when it is
 * opened, so a person can leave and come back. Only the step shown is mounted. The chosen group (1 to 8) is a screen choice
 * kept in memory, never stored. On an older server that does not serve the new reads, one calm line is shown and nothing else.
 * Contract: growcord-rs `docs/PORT_NOTES/REG-2.md`; the typed calls are `lib/v2/productIds.ts`.
 */
import React, { useState } from 'react';
import { TabBar } from '@/components/erp';
import { Loading } from '@/pages/panels/erp/shared';
import { idsNotServed, idsNotSetUp } from '@/lib/v2/productIds';
import { ChecksStep, type RowsPreset } from './ChecksStep';
import { GroupsStep } from './GroupsStep';
import { IssueStep } from './IssueStep';
import { OverviewPanel } from './Overview';
import { ReportStep } from './ReportStep';
import { RowsStep } from './RowsStep';
import { SampleStep } from './SampleStep';
import { StageStep } from './StageStep';
import { IdsNotSetUp, IdsReadFailure, NextUpdate, makersOf, type OverviewRead } from './parts';

const STEPS = [
  { key: 'stage', label: '1 Stage' },
  { key: 'rows', label: '2 Review rows' },
  { key: 'groups', label: '3 Groups' },
  { key: 'checks', label: '4 Checks' },
  { key: 'sample', label: '5 Sample' },
  { key: 'report', label: '6 Report' },
  { key: 'issue', label: '7 Trial run and issue' },
] as const;
type StepKey = (typeof STEPS)[number]['key'];

export const ProductIds: React.FC<{ storeId: string; overview: OverviewRead }> = ({ storeId, overview }) => {
  const [step, setStep] = useState<StepKey>('stage');
  const [group, setGroup] = useState<number | null>(null);
  const [preset, setPreset] = useState<RowsPreset | null>(null);
  const [presetKey, setPresetKey] = useState(0);
  const changed = () => void overview.reload();

  if (overview.loading && !overview.data) return <Loading label="Reading where product ids stand" />;
  if (overview.error && idsNotServed(overview.error)) return <NextUpdate />;
  if (overview.error && idsNotSetUp(overview.error)) return <IdsNotSetUp />;
  if (overview.error) return <IdsReadFailure error={overview.error} what="The overview" onRetry={() => void overview.reload()} />;

  const makers = makersOf(overview.data);
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-700">
        A pack needs its product id before it can hold product facts. Take the steps in order, one group of makers at a time. You can leave and come back: every step reads where things stand from the server.
      </p>
      <OverviewPanel read={overview} />
      <TabBar tabs={STEPS} active={step} onChange={(k) => setStep(k as StepKey)} />
      {step === 'stage' && <StageStep storeId={storeId} onChanged={changed} />}
      {step === 'rows' && <RowsStep key={presetKey} storeId={storeId} group={group} onGroup={setGroup} makers={makers} preset={preset} onChanged={changed} />}
      {step === 'groups' && <GroupsStep storeId={storeId} onGroup={setGroup} makers={makers} truncated={overview.data?.ungrouped_truncated === true} onChanged={changed} />}
      {step === 'checks' && (
        <ChecksStep storeId={storeId} group={group} onGroup={setGroup} onOpenRows={(p) => { setPreset(p); setPresetKey((k) => k + 1); setGroup(p.group); setStep('rows'); }} />
      )}
      {step === 'sample' && <SampleStep storeId={storeId} group={group} onGroup={setGroup} />}
      {step === 'report' && <ReportStep storeId={storeId} group={group} onGroup={setGroup} />}
      {step === 'issue' && <IssueStep storeId={storeId} group={group} onGroup={setGroup} onChanged={changed} />}
    </div>
  );
};

export default ProductIds;
