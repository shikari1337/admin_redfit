/**
 * Accept in the store (INTL-ADMIN-2 part 1): packs whose facts are published and wait for a person to accept them in this
 * store. A person ticks the packs (nothing is ticked for them) and accepts at most 500 at a time; the answer of each pack is
 * shown as the server sent it: accepted, or its own reason.
 */
import React, { useMemo, useState } from 'react';
import { Btn, Chip, EmptyRow, SectionCard, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Loading, Notice } from '@/pages/panels/erp/shared';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { ACCEPT_PACKS_MAX, lostConnection, productFactsApi, registerNotSetUp, type AcceptResult, type FactGroup } from '@/lib/v2/productFacts';
import { groupName, keyOf, NotSetUp, packLine, useFactGroups, useGroupPacks } from './parts';

// The server shows only groups that hold a waiting version (`facts=pending`); an older server is read page by page.
const PENDING_ONLY = { brand_id: '', form: '', facts: 'pending' as const };

const PackList: React.FC<{ storeId: string; group: FactGroup; onClose: () => void }> = ({ storeId, group, onClose }) => {
  const gk = useMemo(() => keyOf(group), [group]);
  const packs = useGroupPacks(storeId, gk);
  const waiting = packs.rows.filter((p) => !!p.gpid && p.pending_version != null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [result, setResult] = useState<AcceptResult | null>(null);

  const toggle = (gpid: string, on: boolean) => {
    const n = new Set(ticked);
    if (on) n.add(gpid); else n.delete(gpid);
    setTicked(n);
  };
  const tooMany = ticked.size > ACCEPT_PACKS_MAX;

  const accept = async () => {
    const items = waiting.filter((p) => ticked.has(p.gpid as string)).map((p) => ({ gpid: p.gpid as string, version: p.pending_version as number }));
    setBusy(true);
    setFailure(null);
    try {
      const out = await productFactsApi.accept(storeId, items);
      setResult(out);
      setAsking(false);
      setTicked(new Set());
      await packs.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const nameOf = new Map(waiting.map((p) => [p.gpid as string, packLine(p)]));
  return (
    <SectionCard
      title={groupName(group)}
      description={`${group.brand ?? 'Maker not named'}. ${group.with_pending_facts} ${group.with_pending_facts === 1 ? 'pack waits' : 'packs wait'} to be accepted.`}
      action={<Btn variant="outline" size="sm" onClick={onClose} disabled={busy}>Close</Btn>}
    >
      {result && (
        <Notice tone={result.refused > 0 ? 'warn' : 'good'} title={`${result.accepted} accepted, ${result.refused} refused`} className="mb-3">
          {result.items.filter((i) => !i.accepted).map((i) => <p key={i.gpid}>{nameOf.get(i.gpid) ?? i.gpid}: {i.message ?? 'Refused.'}</p>)}
        </Notice>
      )}
      {packs.error ? (registerNotSetUp(packs.error) ? <NotSetUp /> : <ReadFailure error={packs.error} what="The packs" onRetry={packs.reload} />) : packs.loading && packs.rows.length === 0 ? <Loading label="Reading the packs" /> : (
        <>
          <TableShell>
            <table className="w-full text-sm">
              <THead><Th><span className="sr-only">Tick</span></Th><Th>Pack</Th><Th num>Version waiting</Th></THead>
              <TBody>
                {waiting.length === 0 && <EmptyRow colSpan={3}>No pack of this group is waiting.</EmptyRow>}
                {waiting.map((p) => (
                  <Tr key={p.variation_id}>
                    <Td><input type="checkbox" aria-label={`Accept ${packLine(p)}`} disabled={busy} checked={ticked.has(p.gpid as string)} onChange={(e) => toggle(p.gpid as string, e.target.checked)} /></Td>
                    <Td className="text-gray-900">{packLine(p)}</Td>
                    <Td num>{p.pending_version}</Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
          {packs.hasMore && <div className="pt-2"><Btn variant="outline" size="sm" onClick={packs.more} disabled={packs.loading}>{packs.loading ? 'Reading' : 'Show more packs'}</Btn></div>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Btn variant="outline" size="sm" disabled={busy || waiting.length === 0} onClick={() => setTicked(new Set(waiting.slice(0, ACCEPT_PACKS_MAX).map((p) => p.gpid as string)))}>Tick all waiting</Btn>
            <Btn size="sm" disabled={busy || ticked.size === 0 || tooMany} onClick={() => { setFailure(null); setAsking(true); }}>Accept the ticked packs</Btn>
            <span className="text-xs text-gray-600">{ticked.size} ticked. {`At most ${ACCEPT_PACKS_MAX} at a time.`}</span>
          </div>
        </>
      )}
      <ConfirmDialog open={asking} title="Accept these facts in the store" confirmLabel="Accept" busy={busy} onClose={() => { if (!busy) setAsking(false); }} onConfirm={() => void accept()}>
        <p>{ticked.size} {ticked.size === 1 ? 'pack takes' : 'packs take'} the waiting facts in this store. A person accepts them; nothing follows by itself.</p>
        {failure ? (lostConnection(failure)
          ? <p className="text-amber-700">The server could not be reached. Nothing was accepted; try again.</p>
          : <OrgFailure error={failure} />) : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export const AcceptInStore: React.FC<{ storeId: string }> = ({ storeId }) => {
  const groups = useFactGroups(storeId, PENDING_ONLY);
  const [open, setOpen] = useState<FactGroup | null>(null);
  const waiting = groups.rows.filter((g) => g.with_pending_facts > 0);
  return (
    <div className="space-y-6">
      <SectionCard
        title={<>Accept in the store <InfoTip text="Published facts reach this store as a waiting version. They take effect only when a person accepts them here. Groups are read a page at a time; show more groups to look further." /></>}
        description="Groups with published facts that wait for a person to accept them."
        flush
      >
        {groups.error ? (
          registerNotSetUp(groups.error) ? <NotSetUp /> : <ReadFailure error={groups.error} what="The groups" onRetry={groups.reload} className="m-4" />
        ) : groups.loading && groups.rows.length === 0 ? <Loading label="Reading the groups" className="px-5" /> : groups.rows.length === 0 && !groups.hasMore ? (
          <p className="px-5 py-4 text-sm text-gray-700">Nothing is waiting to be accepted.</p>
        ) : (
          <>
            <TableShell className="rounded-none border-0 shadow-none">
              <table className="w-full text-sm">
                <THead><Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Pack</Th><Th num>Waiting to be accepted</Th><Th><span className="sr-only">Action</span></Th></THead>
                <TBody>
                  {waiting.length === 0 && <EmptyRow colSpan={6}>{groups.hasMore ? `Nothing waiting among the ${groups.looked} groups looked through so far. Show more groups to look further.` : 'Nothing is waiting to be accepted.'}</EmptyRow>}
                  {waiting.map((g, i) => (
                    <Tr key={`${g.brand_id ?? ''}|${g.remedy_key}|${g.pack_quantity ?? ''}|${g.pack_unit ?? ''}|${i}`}>
                      <Td muted>{g.brand ?? ''}</Td><Td className="font-medium text-gray-900">{g.remedy ?? ''}</Td><Td muted>{g.form ?? ''}</Td>
                      <Td muted>{`${g.pack_quantity ?? ''} ${g.pack_unit ?? ''}`.trim()}</Td>
                      <Td num><Chip tone="amber">{g.with_pending_facts}</Chip></Td>
                      <Td className="text-right"><Btn size="sm" variant="outline" onClick={() => setOpen(g)}>Open</Btn></Td>
                    </Tr>
                  ))}
                </TBody>
              </table>
            </TableShell>
            <p className="px-5 pt-3 text-xs text-gray-600">
              {groups.serverFiltered
                ? `${groups.rows.length} ${groups.rows.length === 1 ? 'group' : 'groups'} shown${groups.hasMore ? ' so far; more are left' : ''}.`
                : `Looked through ${groups.looked} ${groups.looked === 1 ? 'group' : 'groups'} so far${groups.hasMore ? '; more are left' : '; that is all of them'}.`}
            </p>
            {groups.hasMore && <div className="p-4"><Btn variant="outline" size="sm" onClick={groups.more} disabled={groups.loading}>{groups.loading ? 'Reading' : 'Show more groups'}</Btn></div>}
          </>
        )}
      </SectionCard>
      {open && <PackList key={`${open.brand_id}|${open.remedy_key}|${open.pack_quantity}|${open.pack_unit}`} storeId={storeId} group={open} onClose={() => setOpen(null)} />}
    </div>
  );
};

export default AcceptInStore;
