/**
 * Small shared parts of the "Product ids" section (INTL-ADMIN-3): the calm "not set up yet" line, the group picker, the maker
 * list, the failure line, and one group's checks read. Nothing here is kept in the browser: every step reads its state from
 * the server.
 */
import React, { useEffect, useState } from 'react';
import { Field, SelectInput } from '@/components/erp';
import { Loading, useLoad } from '@/pages/panels/erp/shared';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { Notice } from '@/pages/panels/erp/shared';
import { productFactsApi, lostConnection } from '@/lib/v2/productFacts';
import { GROUPS_MAX, idsNotSetUp, productIdsApi, type GatesAnswer } from '@/lib/v2/productIds';

/** The register or the store's tables are not set up yet: plain words, no error styling, no retry. */
export const IdsNotSetUp: React.FC = () => (
  <p className="px-1 py-3 text-sm text-gray-700">
    This part fills in once the product register is set up. Growcord sets that up for you, and product ids are issued after
    that. Nothing is wrong with your catalogue and there is nothing to do yet.
  </p>
);

/** A failed write: lost connection (nothing typed is lost) or the server's own words. */
export const WriteFailure: React.FC<{ error: unknown }> = ({ error }) => (
  idsNotSetUp(error) ? <IdsNotSetUp /> : lostConnection(error)
    ? <Notice tone="warn">The server could not be reached. What you typed is kept; try again when the connection is back.</Notice>
    : <OrgFailure error={error} />
);

/** A failed read. */
export const IdsReadFailure: React.FC<{ error: unknown; what: string; onRetry: () => void }> = ({ error, what, onRetry }) => (
  idsNotSetUp(error) ? <IdsNotSetUp /> : <ReadFailure error={error} what={what} onRetry={onRetry} />
);

/** Which group (1 to 8). Nothing is chosen for the person. */
export const GroupPicker: React.FC<{ value: number | null; onChange: (n: number | null) => void; disabled?: boolean; label?: string }> = ({ value, onChange, disabled, label = 'Group' }) => (
  <Field label={label} className="w-40">
    <SelectInput value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">Choose a group</option>
      {Array.from({ length: GROUPS_MAX }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Group {n}</option>)}
    </SelectInput>
  </Field>
);

/** The makers: the groups read's whole list (reused from Product facts), else the makers of rows no group holds. */
export function useMakers(storeId: string) {
  const [makers, setMakers] = useState<Array<{ id: string; name: string }>>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const g = await productFactsApi.groups(storeId, { limit: 1 });
        let list = (g.makers ?? []).filter((m) => m.name).map((m) => ({ id: m.brand_id, name: m.name as string }));
        if (list.length === 0) {
          const p = await productIdsApi.staging(storeId);
          const seen = new Map<string, string>();
          p.rows.forEach((r) => { if (r.keys.brand_id && r.keys.brand) seen.set(r.keys.brand_id, r.keys.brand); });
          list = [...seen].map(([id, name]) => ({ id, name }));
        }
        if (live) { setMakers(list.sort((a, b) => a.name.localeCompare(b.name))); setTruncated(g.makers_truncated === true); }
      } catch (e) {
        if (live) setError(e);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [storeId]);
  return { makers, truncated, loading, error };
}

/** The ten checks of one group now (a read; nothing is read until a group is chosen). */
export function useGates(storeId: string, group: number | null) {
  return useLoad<GatesAnswer | null>(async () => (group ? productIdsApi.gates(storeId, group) : null), [storeId, group], group !== null);
}

/** Loading, failure or the content, for a group's checks read. */
export const GatesState: React.FC<{ read: ReturnType<typeof useGates>; group: number | null; children: (g: GatesAnswer) => React.ReactNode }> = ({ read, group, children }) => {
  if (group === null) return <p className="text-sm text-gray-600">Choose a group to see where it stands.</p>;
  if (read.loading) return <Loading label="Reading the group" />;
  if (read.error) return <IdsReadFailure error={read.error} what="The group" onRetry={() => void read.reload()} />;
  return read.data ? <>{children(read.data)}</> : null;
};
