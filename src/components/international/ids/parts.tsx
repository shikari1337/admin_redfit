/**
 * Small shared parts of the "Product ids" section (INTL-ADMIN-3): the calm lines for a register not set up and for an older
 * server, the group picker, the makers of the overview, the failure lines, and the reads of one group (its state, its checks).
 * Nothing is kept in the browser: every step reads its state from the server.
 */
import React from 'react';
import { Field, SelectInput } from '@/components/erp';
import { Loading, Notice, useLoad } from '@/pages/panels/erp/shared';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { lostConnection } from '@/lib/v2/productFacts';
import { GROUPS_MAX, idsNotServed, idsNotSetUp, productIdsApi, type GatesAnswer, type GroupState, type Overview } from '@/lib/v2/productIds';
import { ID_NEXT_UPDATE_LINE } from '../intlWords';

/** The register or the store's tables are not set up yet: plain words, no error styling, no retry. */
export const IdsNotSetUp: React.FC = () => (
  <p className="px-1 py-3 text-sm text-gray-700">
    This part fills in once the product register is set up. Growcord sets that up for you. Nothing is wrong with your
    catalogue and there is nothing to do yet.
  </p>
);

/** The server is older than this screen: one calm line. */
export const NextUpdate: React.FC = () => <p className="px-1 py-3 text-sm text-gray-700">{ID_NEXT_UPDATE_LINE}</p>;

/** A failed write: an older server, not set up, a lost connection (nothing typed is lost) or the server's own words. */
export const WriteFailure: React.FC<{ error: unknown }> = ({ error }) => (
  idsNotServed(error) ? <NextUpdate /> : idsNotSetUp(error) ? <IdsNotSetUp /> : lostConnection(error)
    ? <Notice tone="warn">The server could not be reached. What you typed is kept; try again when the connection is back.</Notice>
    : <OrgFailure error={error} />
);

/** A failed read. */
export const IdsReadFailure: React.FC<{ error: unknown; what: string; onRetry: () => void }> = ({ error, what, onRetry }) => (
  idsNotServed(error) ? <NextUpdate /> : idsNotSetUp(error) ? <IdsNotSetUp /> : <ReadFailure error={error} what={what} onRetry={onRetry} />
);

/** "12 rows" or "12 rows, 9 staged" (the staged count only when the server sends it). */
export const rowsWords = (rows: number, staged?: number): string =>
  `${rows} ${rows === 1 ? 'row' : 'rows'}${staged !== undefined ? `, ${staged} staged` : ''}`;

/** Which group (1 to 8). Nothing is chosen for the person. */
export const GroupPicker: React.FC<{ value: number | null; onChange: (n: number | null) => void; disabled?: boolean; label?: string }> = ({ value, onChange, disabled, label = 'Group' }) => (
  <Field label={label} className="w-40">
    <SelectInput value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">Choose a group</option>
      {Array.from({ length: GROUPS_MAX }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Group {n}</option>)}
    </SelectInput>
  </Field>
);

/** The makers the overview names (in a group or in none), once each, by name. */
export function makersOf(o: Overview | null | undefined): Array<{ id: string; name: string }> {
  const seen = new Map<string, string>();
  [...(o?.groups.flatMap((g) => g.makers) ?? []), ...(o?.ungrouped ?? [])].forEach((m) => { if (m.brand_id && m.name) seen.set(m.brand_id, m.name); });
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The overview, as every step receives it. */
export interface OverviewRead { data: Overview | null; error: unknown; loading: boolean; reload: () => Promise<void> }

/** The ten checks of one group now, with the failing rows in words (nothing is read until a group is chosen). */
export function useGates(storeId: string, group: number | null) {
  return useLoad<GatesAnswer | null>(async () => (group ? productIdsApi.gates(storeId, group) : null), [storeId, group], group !== null);
}

/** Where one group stands, read when the step opens (nothing is read until a group is chosen). */
export function useGroupState(storeId: string, group: number | null) {
  return useLoad<GroupState | null>(async () => (group ? productIdsApi.state(storeId, group) : null), [storeId, group], group !== null);
}

function Reading<T>({ read, group, what, children }: { read: { data: T | null; error: unknown; loading: boolean; reload: () => Promise<void> }; group: number | null; what: string; children: (d: T) => React.ReactNode }) {
  if (group === null) return <p className="text-sm text-gray-600">Choose a group to see where it stands.</p>;
  // The previous group's answer stays in the read while the new group is read: it is not shown as the new group's.
  const stale = !!read.data && (read.data as { stratum?: number }).stratum !== undefined && (read.data as { stratum?: number }).stratum !== group;
  if ((read.loading && !read.data) || stale) return <Loading label="Reading the group" />;
  if (read.error) return <IdsReadFailure error={read.error} what={what} onRetry={() => void read.reload()} />;
  return read.data ? <>{children(read.data)}</> : null;
}

/** Loading, failure or the content, for a group's checks read. */
export const GatesState: React.FC<{ read: ReturnType<typeof useGates>; group: number | null; children: (g: GatesAnswer) => React.ReactNode }> = ({ read, group, children }) => (
  <Reading read={read} group={group} what="The checks">{children}</Reading>
);

/** Loading, failure or the content, for a group's state read. */
export const StateView: React.FC<{ read: ReturnType<typeof useGroupState>; group: number | null; children: (s: GroupState) => React.ReactNode }> = ({ read, group, children }) => (
  <Reading read={read} group={group} what="The group">{children}</Reading>
);
