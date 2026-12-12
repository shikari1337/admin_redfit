/**
 * Step 4, Checks (INTL-ADMIN-3): the ten checks of one group as the server names and explains them, each passed or failed
 * with its count, and what to do next. The label is plain words; the server's own rule text stays beside it.
 */
import React from 'react';
import { Btn, Chip, SectionCard } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Notice } from '@/pages/panels/erp/shared';
import { ID_CHECK_WORDS, idCheckLabel } from '../intlWords';
import { GatesState, GroupPicker, useGates } from './parts';

export const ChecksStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void }> = ({ storeId, group, onGroup }) => {
  const read = useGates(storeId, group);
  return (
    <SectionCard
      title={<>Checks <InfoTip text="All ten checks must pass before a report can be signed and product ids issued. The checks read the rows as they are now." /></>}
      description="Where one group stands."
      action={group !== null ? <Btn variant="outline" size="sm" disabled={read.loading} onClick={() => void read.reload()}>Check again</Btn> : undefined}
    >
      <GroupPicker value={group} onChange={onGroup} />
      <div className="mt-4">
        <GatesState read={read} group={group}>
          {(g) => (
            <div className="space-y-3">
              <Notice tone={g.passed ? 'good' : 'warn'} title={g.passed ? 'All ten checks pass' : 'Some checks do not pass yet'}>
                <p>{g.rows} staged {g.rows === 1 ? 'row' : 'rows'} in group {g.stratum}. {g.passed ? 'Draw and judge the sample if that is not done, then sign the report.' : 'Work through the failed checks below, then check again.'}</p>
              </Notice>
              <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
                {g.gates.map((c) => (
                  <li key={c.gate} className="flex flex-wrap items-start gap-3 px-4 py-3">
                    <Chip tone={c.passed ? 'green' : 'red'}>{c.passed ? 'Passed' : 'Failed'}</Chip>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-900">{idCheckLabel(c.gate)} <InfoTip text={c.rule} /></p>
                      {!c.passed && (
                        <>
                          <p className="text-xs text-gray-700">{c.failing} {c.failing === 1 ? 'row fails' : 'rows fail'} this check.</p>
                          <p className="text-xs text-gray-600">{ID_CHECK_WORDS[c.gate]?.todo ?? ''}</p>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </GatesState>
      </div>
    </SectionCard>
  );
};

export default ChecksStep;
