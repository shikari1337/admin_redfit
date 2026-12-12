/**
 * Step 1, Stage (INTL-ADMIN-3): preview what the catalogue would stage, then stage it after a confirm, a page at a time (the
 * server reads up to 2,000 rows a call). The person may stage the packs of chosen makers only (at most 200 makers), so one
 * maker can be staged without staging the whole catalogue. Staging writes only the staging list; nothing is sent to the
 * register by it. Changing what is asked clears the preview, so the confirm always names what is sent.
 */
import React, { useState } from 'react';
import { Btn, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, TextInput, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Loading, Notice } from '@/pages/panels/erp/shared';
import { productFactsApi } from '@/lib/v2/productFacts';
import { SEED_DEFAULT, SEED_MAX, productIdsApi, type SeedAnswer } from '@/lib/v2/productIds';
import { packWords, potencyText } from '../intlWords';
import { WriteFailure } from './parts';

const MAKERS_MAX = 200;

export const StageStep: React.FC<{ storeId: string; makers: Array<{ id: string; name: string }>; onChanged: () => void }> = ({ storeId, makers, onChanged }) => {
  const [limit, setLimit] = useState('');
  const [chosen, setChosen] = useState<Array<{ id: string; name: string }>>([]);
  const [byMaker, setByMaker] = useState(false);
  const [catalogueMakers, setCatalogueMakers] = useState<Array<{ id: string; name: string }> | null>(null);
  const [pick, setPick] = useState('');
  const [preview, setPreview] = useState<SeedAnswer | null>(null);
  const [sent, setSent] = useState<{ makers: number; limit: number } | null>(null);
  const [done, setDone] = useState<SeedAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  const n = limit.trim() === '' ? undefined : Number(limit);
  const badLimit = n !== undefined && (!Number.isInteger(n) || n < 1 || n > SEED_MAX);
  const per = n ?? SEED_DEFAULT;
  const ids = byMaker ? chosen.map((c) => c.id) : [];
  const noMakers = byMaker && chosen.length === 0;

  const forget = () => { setPreview(null); setSent(null); };

  const openByMaker = async (on: boolean) => {
    setByMaker(on);
    forget();
    if (on && catalogueMakers === null) {
      // Read only when the person asks to choose makers: the catalogue's makers, beside those the overview names.
      try {
        const g = await productFactsApi.groups(storeId, { limit: 1 });
        setCatalogueMakers((g.makers ?? []).filter((m) => m.name).map((m) => ({ id: m.brand_id, name: m.name as string })));
      } catch {
        setCatalogueMakers([]);
      }
    }
  };
  const all = new Map<string, string>([...makers, ...(catalogueMakers ?? [])].map((m) => [m.id, m.name]));
  const options = [...all].map(([id, name]) => ({ id, name })).filter((m) => !chosen.some((c) => c.id === m.id)).sort((a, b) => a.name.localeCompare(b.name));

  const run = async (apply: boolean) => {
    setBusy(true);
    setFailure(null);
    try {
      const out = await productIdsApi.seed(storeId, { ...(n !== undefined ? { limit: n } : {}), ...(ids.length > 0 ? { brand_ids: ids } : {}), ...(apply ? { apply: true } : {}) });
      if (apply) { setDone(out); setPreview(null); setSent(null); setAsking(false); onChanged(); } else { setPreview(out); setSent({ makers: ids.length, limit: per }); setDone(null); }
    } catch (e) {
      setFailure(e);
      setAsking(false);
    } finally {
      setBusy(false);
    }
  };

  const byName = new Map<string, number>();
  preview?.preview.forEach((r) => byName.set(r.keys.brand ?? 'Maker not named', (byName.get(r.keys.brand ?? 'Maker not named') ?? 0) + 1));

  return (
    <SectionCard
      title={<>Stage the catalogue <InfoTip text="Staging copies each catalogue pack's maker, remedy, form, potency, pack, barcode and HSN code into a working list. Nothing is sent to the register by it. You can correct every row afterwards." /></>}
      description="Look at what would be staged, then stage it. Staging reads a page of rows at a time; do it again until nothing is left."
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label={<>Rows to look at <InfoTip text={`Leave empty for ${SEED_DEFAULT}. The most the server reads in one go is ${SEED_MAX}.`} /></>} className="w-44">
          <TextInput value={limit} inputMode="numeric" placeholder={String(SEED_DEFAULT)} disabled={busy} onChange={(e) => { setLimit(e.target.value); forget(); }} />
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm text-gray-700">
          <input type="checkbox" checked={byMaker} disabled={busy} onChange={(e) => void openByMaker(e.target.checked)} /> Stage the packs of these makers only
        </label>
        <Btn variant="outline" disabled={busy || badLimit || noMakers} onClick={() => void run(false)}>{busy ? 'Reading' : 'Preview'}</Btn>
        <Btn disabled={busy || badLimit || noMakers || !preview || preview.read === 0} onClick={() => { setFailure(null); setAsking(true); }}>Stage these rows</Btn>
      </div>
      {byMaker && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={<>Maker <InfoTip text="The makers the catalogue holds. Add up to 200." /></>} className="w-72">
              <SelectInput value={pick} disabled={busy} onChange={(e) => setPick(e.target.value)}>
                <option value="">{catalogueMakers === null ? 'Reading the makers' : 'Choose a maker'}</option>
                {options.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </SelectInput>
            </Field>
            <Btn variant="outline" size="sm" disabled={busy || !pick || chosen.length >= MAKERS_MAX} onClick={() => { const m = options.find((o) => o.id === pick); if (m) { setChosen([...chosen, m]); setPick(''); forget(); } }}>Add this maker</Btn>
          </div>
          {chosen.length === 0 ? <p className="text-xs text-gray-600">Add at least one maker.</p> : (
            <p className="flex flex-wrap items-center gap-2 text-sm text-gray-800">
              {chosen.map((c) => (
                <span key={c.id} className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-0.5 text-xs">
                  {c.name}
                  <button type="button" aria-label={`Remove ${c.name}`} disabled={busy} className="text-gray-500 hover:text-gray-900" onClick={() => { setChosen(chosen.filter((x) => x.id !== c.id)); forget(); }}>x</button>
                </span>
              ))}
            </p>
          )}
        </div>
      )}
      {badLimit && <p className="mt-2 text-xs text-amber-700">Type a whole number from 1 to {SEED_MAX}, or leave it empty.</p>}
      {failure && !asking ? <div className="mt-3"><WriteFailure error={failure} /></div> : null}
      {busy && !asking && <Loading label="Reading the catalogue" className="mt-3" />}

      {done && (
        <Notice tone="good" title={`${done.written} ${done.written === 1 ? 'row' : 'rows'} staged`} className="mt-4">
          <p>{done.read} {done.read === 1 ? 'row was' : 'rows were'} read. {done.read >= per ? 'There may be more: preview again to see what is left.' : 'Nothing more is left to stage.'}</p>
        </Notice>
      )}
      {preview && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-gray-800">
            {preview.read === 0 ? 'Nothing is left to stage here.'
              : `${preview.read} ${preview.read === 1 ? 'row would' : 'rows would'} be staged${preview.read >= per ? '. There may be more after these.' : '. That is all that is left.'}`}
          </p>
          {preview.preview.length > 0 && (
            <>
              <p className="text-xs text-gray-600">The first {preview.preview.length} of them, from {byName.size} {byName.size === 1 ? 'maker' : 'makers'}: {[...byName].map(([m, c]) => `${m} (${c})`).join(', ')}.</p>
              <TableShell>
                <table className="w-full text-sm">
                  <THead><Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Potency</Th><Th>Pack</Th><Th>Barcode</Th><Th>HSN code</Th></THead>
                  <TBody>
                    {preview.preview.length === 0 && <EmptyRow colSpan={7}>Nothing to show.</EmptyRow>}
                    {preview.preview.map((r) => (
                      <Tr key={r.variation_id}>
                        <Td muted>{r.keys.brand ?? ''}</Td><Td className="text-gray-900">{r.keys.remedy ?? ''}</Td><Td muted>{r.keys.form ?? ''}</Td>
                        <Td muted>{potencyText(r.keys.potency)}</Td><Td muted>{r.keys.pack ? packWords(r.keys.pack.quantity, r.keys.pack.unit) : ''}</Td>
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
        <p>
          The next {sent?.limit ?? per} catalogue rows {sent && sent.makers > 0 ? `of ${sent.makers} chosen ${sent.makers === 1 ? 'maker' : 'makers'}` : ''} that are not staged yet are copied into the staging list; the preview found {preview?.read ?? 0}. Nothing is sent to the register. Rows already staged are left as they are.
        </p>
        {failure ? <WriteFailure error={failure} /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export default StageStep;
