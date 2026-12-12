/**
 * Product ids (INTL-ADMIN-3, program INTL-3): the steps a person takes to issue product ids, from the catalogue to the issue.
 * Each step reads its own state from the server; only the step shown is mounted and read. The chosen group (1 to 8) is a
 * screen choice kept in this component's memory, never stored. Contract: growcord-rs `docs/PORT_NOTES/REG-2.md`; the typed
 * calls are `lib/v2/productIds.ts`.
 */
import React, { useState } from 'react';
import { TabBar } from '@/components/erp';
import { ChecksStep } from './ChecksStep';
import { GroupsStep } from './GroupsStep';
import { IssueStep } from './IssueStep';
import { ReportStep } from './ReportStep';
import { RowsStep } from './RowsStep';
import { SampleStep } from './SampleStep';
import { StageStep } from './StageStep';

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

export const ProductIds: React.FC<{ storeId: string }> = ({ storeId }) => {
  const [step, setStep] = useState<StepKey>('stage');
  const [group, setGroup] = useState<number | null>(null);
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-700">
        A pack needs its product id before it can hold product facts. Take the steps in order, one group of makers at a time. You can leave and come back: every step reads where things stand from the server.
      </p>
      <TabBar tabs={STEPS} active={step} onChange={(k) => setStep(k as StepKey)} />
      {step === 'stage' && <StageStep storeId={storeId} />}
      {step === 'rows' && <RowsStep storeId={storeId} group={group} onGroup={setGroup} />}
      {step === 'groups' && <GroupsStep storeId={storeId} onGroup={setGroup} />}
      {step === 'checks' && <ChecksStep storeId={storeId} group={group} onGroup={setGroup} />}
      {step === 'sample' && <SampleStep storeId={storeId} group={group} onGroup={setGroup} />}
      {step === 'report' && <ReportStep storeId={storeId} group={group} onGroup={setGroup} />}
      {step === 'issue' && <IssueStep storeId={storeId} group={group} onGroup={setGroup} />}
    </div>
  );
};

export default ProductIds;
