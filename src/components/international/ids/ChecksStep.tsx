/**
 * Step 4, Checks (INTL-ADMIN-3): the ten checks of one group as the server names and explains them, each passed or failed
 * with its count, and what to do next. The label is plain words; the server's own rule text stays beside it. A failing check
 * lists up to a handful of its rows in words (maker, remedy, potency, pack) from the server's `example_rows`, and the rows can
 * be opened in Review rows (the group's rows, or for the potency check only those whose potency was not read).
 */
import React, { useState } from 'react';
import { Btn, Chip, SectionCard } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Notice } from '@/pages/panels/erp/shared';
import type { ExampleRow, StatusFilter } from '@/lib/v2/productIds';
import { ID_CHECK_WORDS, idCheckLabel, potencyText } from '../intlWords';
import { GatesState, GroupPicker, rowsWords, useGates } from './parts';

/** What Review rows opens with. */
export interface RowsPreset { group: number; potency?: 'unread'; status?: StatusFilter }

const SHOWN = 5;
const words = (r: ExampleRow): string => {
  if (!r.staged) return [r.brand ?? 'Maker not named', r.remedy ?? 'Remedy not named', 'not staged yet'].join(', ');
  return [r.brand, r.remedy, r.form, potencyText(r.potency ?? null) || (r.potency_unread ? 'potency not read' : ''), r.pack ? `${r.pack.quantity} ${r.pack.unit}` : ''].filter(Boolean).join(', ');
};

export const ChecksStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void; onOpenRows: (p: RowsPreset) => void }> = ({ storeId, group, onGroup, onOpenRows }) => {
  const read = useGates(storeId, group);
  const [more, setMore] = useState<Record<string, boolean>>({});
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
                <p>Group {g.stratum}: {rowsWords(g.rows, g.staged)}. {g.passed ? 'Draw and judge the sample if that is not done, then sign the report.' : 'Work through the failed checks below, then check again.'}</p>
              </Notice>
              <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
                {g.gates.map((c) => {
                  const rows = (c.example_rows ?? []).filter((r): r is ExampleRow => !!r);
                  const list = more[c.gate] ? rows : rows.slice(0, SHOWN);
                  // A failure of the group as a whole (no sample, an empty group) is not a row: it is left out of the row count.
                  const whole = c.whole_group === true || (c.example_rows ?? []).some((r) => r === null);
                  const rowCount = Math.max(0, c.failing - (whole ? 1 : 0));
                  return (
                    <li key={c.gate} className="flex flex-wrap items-start gap-3 px-4 py-3">
                      <Chip tone={c.passed ? 'green' : 'red'}>{c.passed ? 'Passed' : 'Failed'}</Chip>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-900">{idCheckLabel(c.gate)} <InfoTip text={c.rule} /></p>
                        {!c.passed && (
                          <>
                            <p className="text-xs text-gray-700">
                              {whole ? 'The group as a whole does not pass this check.' : ''}{whole && rowCount > 0 ? ' ' : ''}
                              {rowCount > 0 ? `${rowCount} ${rowCount === 1 ? 'row fails' : 'rows fail'} this check.` : ''}
                            </p>
                            <p className="text-xs text-gray-600">{c.fix ?? ID_CHECK_WORDS[c.gate]?.todo ?? ''}</p>
                            {list.length > 0 && (
                              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-gray-800">
                                {list.map((r) => <li key={r.variation_id}>{words(r)}</li>)}
                              </ul>
                            )}
                            <div className="mt-1 flex flex-wrap gap-2">
                              {rows.length > SHOWN && <Btn size="sm" variant="ghost" onClick={() => setMore({ ...more, [c.gate]: !more[c.gate] })}>{more[c.gate] ? 'Show fewer' : `Show ${rows.length - SHOWN} more`}</Btn>}
                              {c.gate !== 'G0' && c.gate !== 'G8' && c.gate !== 'G9' && (
                                <Btn size="sm" variant="outline" onClick={() => onOpenRows({ group: g.stratum, ...(c.gate === 'G3' ? { potency: 'unread' as const } : {}) })}>
                                  {c.gate === 'G3' ? 'Open the rows with a potency not read' : 'Open this group in Review rows'}
                                </Btn>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </GatesState>
      </div>
    </SectionCard>
  );
};

export default ChecksStep;
