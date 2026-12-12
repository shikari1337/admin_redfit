/**
 * A filled sheet (INTL-ADMIN-4, part 4): one line per pack that holds a base price this quarter, for a country store, a track
 * and a factor the person types (`GET /pricing/store-prices/sheet/template` with store, track, multiplier, brand_id:
 * store_prices.rs `template` :564, `TemplateQuery` :525). It downloads a file and writes nothing; the person still checks the file
 * and applies it. No store, track or factor is chosen for the person.
 */
import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { Btn, Field, SectionCard, SelectInput, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { CatalogItemPicker } from '@/components/common/CatalogItemPicker';
import { Loading, Notice } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { intlApi } from '@/lib/v2/intlCheckout';
import type { OrgStore } from '@/lib/v2/org';
import { saveBlob } from '@/lib/saveBlob';
import { isNotServed } from '@/lib/v2/erp';
import { NextRelease, PriceWriteFailure, type OverviewRead } from './parts';

/** The route takes any number of makers; the screen stops at 100 so the address stays short (the route names no limit). */
const MAKERS_MAX = 100;
const FACTOR = /^\d{1,3}(\.\d{1,4})?$/;

export const FilledSheet: React.FC<{ stores: readonly OrgStore[]; overview: OverviewRead }> = ({ stores, overview }) => {
  const { hasPerm } = useAuth();
  const allowed = hasPerm('products.read');
  const country = useMemo(() => stores.filter((s) => s.form !== 'operating' && !!s.currency), [stores]);
  const [storeId, setStoreId] = useState('');
  const [track, setTrack] = useState<'retail' | 'b2b' | ''>('');
  const [factor, setFactor] = useState('');
  const [byMaker, setByMaker] = useState(false);
  const [makers, setMakers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const [empty, setEmpty] = useState(false);

  const f = factor.trim();
  const factorOk = FACTOR.test(f) && Number(f) > 0 && Number(f) <= 100;
  const noMakers = byMaker && makers.length === 0;
  const ready = !!storeId && !!track && factorOk && !noMakers;
  const followsAnother = !!storeId && (overview.data?.stores.find((s) => s.store_id === storeId)?.source_state ?? 'own') !== 'own';
  const storeName = country.find((s) => s.store_id === storeId)?.name ?? '';

  const download = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setFailure(null);
    setDone('');
    setEmpty(false);
    try {
      const blob = await intlApi.sheetFilled({ store: storeId, track: track as 'retail' | 'b2b', multiplier: f, brandIds: byMaker ? makers : [] });
      // Say what the file holds: count the data lines of what came back (the first line is the header).
      const lines = (await blob.text()).split(/\r?\n/).filter((l) => l.trim() !== '').length - 1;
      if (lines <= 0) {
        setEmpty(true);
      } else {
        saveBlob(blob, 'store-prices-filled.csv');
        setDone(`The file for ${storeName} has ${lines} ${lines === 1 ? 'line' : 'lines'}. Nothing was written. Check it in the price sheet below, then apply it.`);
      }
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>Download a filled sheet <InfoTip text="One line per pack, each priced by a multiplier of its base price. You name the store, the track and the factor. The file is only a sheet to check: nothing is written until you check it and apply it." /></>}
      description="A sheet with every pack filled in for one store. Packs with no base price this quarter are not in the file."
    >
      {!allowed ? (
        <p className="text-sm text-gray-600">You do not have permission to download a sheet.</p>
      ) : isNotServed(overview.error) ? (
        <NextRelease what="The filled sheet" />
      ) : country.length === 0 ? (
        <p className="text-sm text-gray-600">No country store with a selling currency yet.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Store">
              <SelectInput value={storeId} disabled={busy} onChange={(e) => { setStoreId(e.target.value); setDone(''); }}>
                <option value="">Choose a store</option>
                {country.map((s) => <option key={s.store_id} value={s.store_id}>{s.name}, {s.currency}</option>)}
              </SelectInput>
            </Field>
            <Field label="Track">
              <SelectInput value={track} disabled={busy} onChange={(e) => { setTrack(e.target.value as '' | 'retail' | 'b2b'); setDone(''); }}>
                <option value="">Choose a track</option>
                <option value="retail">Retail</option>
                <option value="b2b">Business buyers</option>
              </SelectInput>
            </Field>
            <Field label={<>Factor <InfoTip text="The base price is multiplied by this. Above 0, at most 100, up to 4 decimals. You type it; nothing suggests one." /></>}>
              <TextInput inputMode="decimal" value={factor} disabled={busy} className="w-28" onChange={(e) => { setFactor(e.target.value); setDone(''); }} />
            </Field>
            <label className="flex items-center gap-2 pb-2 text-sm text-gray-700">
              <input type="checkbox" checked={byMaker} disabled={busy} onChange={(e) => { setByMaker(e.target.checked); setDone(''); }} /> Only the packs of these makers
            </label>
            <Btn disabled={!ready || busy} onClick={() => void download()}><Download aria-hidden />{busy ? 'Preparing' : 'Download the filled sheet'}</Btn>
          </div>
          {byMaker && (
            <div className="max-w-xl space-y-1">
              <CatalogItemPicker kind="brand" value={makers} max={MAKERS_MAX} ordered={false} disabled={busy} label="Makers" onChange={(v) => { setMakers(v); setDone(''); }} />
              <p className="text-xs text-gray-600">Up to {MAKERS_MAX} makers.{makers.length === 0 ? ' Add at least one maker, or untick the box for every maker.' : ''}</p>
            </div>
          )}
          {followsAnother && <p className="text-xs text-amber-700">This store takes its prices from another store, so a sheet for it only reports that. Choose the store whose prices it takes, or change where its prices come from.</p>}
          {factor.trim() !== '' && !factorOk && <p className="text-xs text-amber-700">Type a number above 0 and at most 100, with up to 4 decimals.</p>}
          {busy && <Loading label="Preparing the file" />}
          {failure ? <PriceWriteFailure error={failure} what="The filled sheet" /> : null}
          {done && <Notice tone="good">{done}</Notice>}
          {empty && <Notice tone="warn">The file has no lines: no pack of this choice holds a base price for this quarter. No file was saved. Freeze base prices first.</Notice>}
        </div>
      )}
    </SectionCard>
  );
};
