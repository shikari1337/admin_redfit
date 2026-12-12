/**
 * Step 1, Stage (INTL-ADMIN-3): preview what the catalogue would stage, then stage it after a confirm, a page at a time
 * (the server reads up to 2,000 rows a call). Staging writes only the staging list; no product id is issued by it.
 */
import React, { useState } from 'react';
import { Btn, EmptyRow, Field, SectionCard, TableShell, TBody, TextInput, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Loading, Notice } from '@/pages/panels/erp/shared';
import { SEED_DEFAULT, SEED_MAX, productIdsApi, type SeedAnswer } from '@/lib/v2/productIds';
import { potencyText } from '../intlWords';
import { IdsNotSetUp, WriteFailure } from './parts';
import { idsNotSetUp } from '@/lib/v2/productIds';

export const StageStep: React.FC<{ storeId: string }> = ({ storeId }) => {
  const [limit, setLimit] = useState('');
  const [preview, setPreview] = useState<SeedAnswer | null>(null);
  const [done, setDone] = useState<SeedAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  const n = limit.trim() === '' ? undefined : Number(limit);
  const badLimit = n !== undefined && (!Number.isInteger(n) || n < 1 || n > SEED_MAX);
  const per = n ?? SEED_DEFAULT;

  const run = async (apply: boolean) => {
    setBusy(true);
    setFailure(null);
    try {
      const out = await productIdsApi.seed(storeId, { ...(n !== undefined ? { limit: n } : {}), ...(apply ? { apply: true } : {}) });
      if (apply) { setDone(out); setPreview(null); setAsking(false); } else { setPreview(out); setDone(null); }
    } catch (e) {
      setFailure(e);
      setAsking(false);
    } finally {
      setBusy(false);
    }
  };

  const byMaker = new Map<string, number>();
  preview?.preview.forEach((r) => byMaker.set(r.keys.brand ?? 'Maker not named', (byMaker.get(r.keys.brand ?? 'Maker not named') ?? 0) + 1));

  return (
    <SectionCard
      title={<>Stage the catalogue <InfoTip text="Staging copies each catalogue pack's maker, remedy, form, potency, pack, barcode and HSN code into a working list. Nothing is issued by it. You can correct every row afterwards." /></>}
      description="Look at what would be staged, then stage it. Staging reads a page of rows at a time; do it again until nothing is left."
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label={<>Rows to look at <InfoTip text={`Leave empty for ${SEED_DEFAULT}. The most the server reads in one go is ${SEED_MAX}.`} /></>} className="w-44">
          <TextInput value={limit} inputMode="numeric" placeholder={String(SEED_DEFAULT)} disabled={busy} onChange={(e) => setLimit(e.target.value)} />
        </Field>
        <Btn variant="outline" disabled={busy || badLimit} onClick={() => void run(false)}>{busy ? 'Reading' : 'Preview'}</Btn>
        <Btn disabled={busy || badLimit || !preview || preview.read === 0} onClick={() => { setFailure(null); setAsking(true); }}>Stage these rows</Btn>
      </div>
      {badLimit && <p className="mt-2 text-xs text-amber-700">Type a whole number from 1 to {SEED_MAX}, or leave it empty.</p>}
      {failure && !asking ? <div className="mt-3">{idsNotSetUp(failure) ? <IdsNotSetUp /> : <WriteFailure error={failure} />}</div> : null}
      {busy && !asking && <Loading label="Reading the catalogue" className="mt-3" />}

      {done && (
        <Notice tone="good" title={`${done.written} ${done.written === 1 ? 'row' : 'rows'} staged`} className="mt-4">
          <p>{done.read} {done.read === 1 ? 'row was' : 'rows were'} read. {done.read >= per ? 'There may be more: preview again to see what is left.' : 'Nothing more is left to stage.'}</p>
        </Notice>
      )}
      {preview && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-gray-800">
            {preview.read === 0 ? 'Nothing is left to stage: every catalogue pack in this page is staged already.'
              : `${preview.read} ${preview.read === 1 ? 'row would' : 'rows would'} be staged${preview.read >= per ? '. There may be more after these.' : '. That is all that is left.'}`}
          </p>
          {preview.preview.length > 0 && (
            <>
              <p className="text-xs text-gray-600">The first {preview.preview.length} of them, from {byMaker.size} {byMaker.size === 1 ? 'maker' : 'makers'}: {[...byMaker].map(([m, c]) => `${m} (${c})`).join(', ')}.</p>
              <TableShell>
                <table className="w-full text-sm">
                  <THead><Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Potency</Th><Th>Pack</Th><Th>Barcode</Th><Th>HSN code</Th></THead>
                  <TBody>
                    {preview.preview.length === 0 && <EmptyRow colSpan={7}>Nothing to show.</EmptyRow>}
                    {preview.preview.map((r) => (
                      <Tr key={r.variation_id}>
                        <Td muted>{r.keys.brand ?? ''}</Td><Td className="text-gray-900">{r.keys.remedy ?? ''}</Td><Td muted>{r.keys.form ?? ''}</Td>
                        <Td muted>{potencyText(r.keys.potency)}</Td><Td muted>{r.keys.pack ? `${r.keys.pack.quantity} ${r.keys.pack.unit}` : ''}</Td>
                        <Td muted>{r.keys.gtin ?? ''}</Td><Td muted>{r.keys.hsn ?? ''}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </table>
              </TableShell>
            </>
          )}
        </div>
      )}
      <ConfirmDialog open={asking} title="Stage these rows" confirmLabel="Stage" busy={busy} onClose={() => { if (!busy) setAsking(false); }} onConfirm={() => void run(true)}>
        <p>{preview?.read ?? 0} catalogue {preview?.read === 1 ? 'pack is' : 'packs are'} copied into the staging list. No product id is issued. Rows already staged are left as they are.</p>
        {failure ? <WriteFailure error={failure} /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export default StageStep;
