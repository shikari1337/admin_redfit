/**
 * Step 2, Review rows (INTL-ADMIN-3): the staged rows of a group, of a maker, or the rows no group holds, 50 at a time.
 * Each row can be corrected (sent with the row version read; a row that changed meanwhile shows the server's words and is
 * read again) or left out with a reason. Rows with no potency keyed are marked and can be filtered: a potency written as a
 * bare number has no scale until a person keys one.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, TextInput, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Loading, Notice, ReasonDialog } from '@/pages/panels/erp/shared';
import { OrgFailure } from '@/components/organisation/OrgParts';
import { lostConnection } from '@/lib/v2/productFacts';
import { REASON_RULE, STAGING_PAGE, productIdsApi, rowChanged, type RowEdit, type StagedRow } from '@/lib/v2/productIds';
import { POTENCY_SCALES, ROW_STATUS_WORDS, potencyText } from '../intlWords';
import { GroupPicker, IdsReadFailure, useMakers } from './parts';

type By = 'none' | 'group' | 'maker';

const EditDialog: React.FC<{ storeId: string; row: StagedRow | null; onClose: () => void; onSaved: () => void; onStale: () => void }> = ({ storeId, row, onClose, onSaved, onStale }) => {
  const k = row?.keys;
  const [f, setF] = useState({ brand: '', remedy: '', form: '', scale: '', value: '', qty: '', unit: '', gtin: '', hsn: '' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!row) return;
    setF({
      brand: row.keys.brand ?? '', remedy: row.keys.remedy ?? '', form: row.keys.form ?? '',
      scale: row.keys.potency?.scale ?? '', value: row.keys.potency?.value ?? '',
      qty: row.keys.pack?.quantity ?? '', unit: row.keys.pack?.unit ?? '', gtin: row.keys.gtin ?? '', hsn: row.keys.hsn ?? '',
    });
    setFailure(null);
    setProblem('');
  }, [row]);
  const set = (key: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [key]: e.target.value });

  const save = async () => {
    if (!row) return;
    if (!f.brand.trim() || !f.remedy.trim() || !f.form.trim()) { setProblem('Maker, remedy and form are needed on every row.'); return; }
    if (f.scale && !(f.value.trim() || f.scale === 'MT')) { setProblem('Type the potency number that goes with the scale.'); return; }
    if (!f.scale && f.value.trim()) { setProblem('Choose the potency scale that goes with the number.'); return; }
    if ((f.qty.trim() && !f.unit.trim()) || (!f.qty.trim() && f.unit.trim())) { setProblem('A pack needs both its quantity and its unit.'); return; }
    setProblem('');
    const body: RowEdit = {
      row_version: row.row_version, brand: f.brand.trim(), remedy: f.remedy.trim(), form: f.form.trim(),
      ...(f.scale ? { potency: { scale: f.scale, value: f.scale === 'MT' && !f.value.trim() ? 'MT' : f.value.trim() } } : {}),
      ...(f.qty.trim() ? { pack: { quantity: f.qty.trim(), unit: f.unit.trim().toUpperCase() } } : {}),
      ...(f.gtin.trim() ? { gtin: f.gtin.trim() } : {}), ...(f.hsn.trim() ? { hsn: f.hsn.trim() } : {}),
    };
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.edit(storeId, row.variation_id, body);
      onSaved();
    } catch (e) {
      setFailure(e);
      if (rowChanged(e)) onStale();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog open={!!row} title="Correct this row" confirmLabel="Save" busy={busy} onClose={() => { if (!busy) onClose(); }} onConfirm={() => void save()}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Maker"><TextInput value={f.brand} disabled={busy} onChange={set('brand')} /></Field>
        <Field label="Remedy"><TextInput value={f.remedy} disabled={busy} onChange={set('remedy')} /></Field>
        <Field label="Form"><TextInput value={f.form} disabled={busy} onChange={set('form')} /></Field>
        <Field label={<>Potency scale <InfoTip text="Choose the scale printed on the label. A bare number such as 30 is not read as a scale; it stays unkeyed until you choose one." /></>}>
          <SelectInput value={f.scale} disabled={busy} onChange={set('scale')}>
            <option value="">No potency</option>
            {POTENCY_SCALES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </SelectInput>
        </Field>
        <Field label="Potency number"><TextInput value={f.value} disabled={busy || f.scale === 'MT'} onChange={set('value')} /></Field>
        <Field label="Pack quantity"><TextInput value={f.qty} inputMode="decimal" disabled={busy} onChange={set('qty')} /></Field>
        <Field label={<>Pack unit <InfoTip text="The unit's short code as the register writes it, for example MLT for millilitre, GRM for gram, H87 for piece." /></>}><TextInput value={f.unit} disabled={busy} onChange={set('unit')} /></Field>
        <Field label="Barcode"><TextInput value={f.gtin} inputMode="numeric" disabled={busy} onChange={set('gtin')} /></Field>
        <Field label="HSN code"><TextInput value={f.hsn} inputMode="numeric" disabled={busy} onChange={set('hsn')} /></Field>
      </div>
      {k && <p className="text-xs text-gray-600">Any change to a row makes a signed report and a trial run of its group out of date.</p>}
      {problem && <p className="text-xs text-amber-700">{problem}</p>}
      {failure ? (rowChanged(failure)
        ? <Notice tone="warn">{(failure as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'The row changed since it was read.'} The rows were read again; open the row again to see its current values. What you typed is gone from this window, so type it again.</Notice>
        : lostConnection(failure) ? <Notice tone="warn">The server could not be reached. What you typed is kept; save again when the connection is back.</Notice> : <OrgFailure error={failure} />) : null}
    </ConfirmDialog>
  );
};

export const RowsStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void }> = ({ storeId, group, onGroup }) => {
  const [by, setBy] = useState<By>('none');
  const [maker, setMaker] = useState('');
  const makers = useMakers(storeId);
  const [rows, setRows] = useState<StagedRow[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [noPotencyOnly, setNoPotencyOnly] = useState(false);
  const [editing, setEditing] = useState<StagedRow | null>(null);
  const [excluding, setExcluding] = useState<StagedRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [exFailure, setExFailure] = useState<unknown>(null);
  const [said, setSaid] = useState('');
  const seq = useRef(0);
  const shown = useRef(0);
  shown.current = rows.length;

  const query = useCallback((after?: string) => ({
    ...(by === 'group' && group ? { stratum: group } : {}), ...(by === 'maker' && maker ? { brand_id: maker } : {}), ...(after ? { after } : {}),
  }), [by, group, maker]);
  const ready = by === 'none' || (by === 'group' && group !== null) || (by === 'maker' && maker !== '');

  /** Reads the first page, or `pages` pages (a read again after a change keeps what was shown). */
  const load = useCallback(async (pages = 1) => {
    if (!ready) { setRows([]); setMore(false); return; }
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      let all: StagedRow[] = [];
      let after: string | undefined;
      let last = false;
      for (let i = 0; i < pages; i += 1) {
        const p = await productIdsApi.staging(storeId, query(after));
        if (mine !== seq.current) return;
        all = [...all, ...p.rows];
        after = p.next_after ?? undefined;
        last = p.rows.length < STAGING_PAGE;
        if (last) break;
      }
      setRows(all);
      setMore(!last);
    } catch (e) {
      if (mine === seq.current) { setError(e); setRows([]); }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [ready, storeId, query]);

  useEffect(() => { void load(); return () => { seq.current += 1; }; }, [load]);

  const next = async () => {
    const after = rows[rows.length - 1]?.variation_id;
    if (!after) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const p = await productIdsApi.staging(storeId, query(after));
      if (mine !== seq.current) return;
      setRows((old) => [...old, ...p.rows]);
      setMore(p.rows.length >= STAGING_PAGE);
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  };

  const exclude = async (reason: string) => {
    if (!excluding) return;
    setBusy(true);
    setExFailure(null);
    try {
      await productIdsApi.exclude(storeId, excluding.variation_id, reason);
      setExcluding(null);
      setSaid('The row is left out. A signed report and a trial run of its group are out of date now.');
      await load(Math.max(1, Math.ceil(shown.current / STAGING_PAGE)));
    } catch (e) {
      setExFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const view = noPotencyOnly ? rows.filter((r) => !r.keys.potency) : rows;
  return (
    <SectionCard
      title={<>Review rows <InfoTip text="Correct what the catalogue proposed. Rows with no potency keyed are marked; if the label names a potency, key its scale here. Any change makes a signed report and a trial run of the group out of date." /></>}
      description="The staged rows of a group or of a maker, 50 at a time."
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Show" className="w-56">
          <SelectInput value={by} onChange={(e) => setBy(e.target.value as By)}>
            <option value="none">Rows no group holds yet</option>
            <option value="group">The rows of a group</option>
            <option value="maker">The rows of a maker</option>
          </SelectInput>
        </Field>
        {by === 'group' && <GroupPicker value={group} onChange={onGroup} />}
        {by === 'maker' && (
          <Field label="Maker" className="w-64">
            <SelectInput value={maker} disabled={makers.loading} onChange={(e) => setMaker(e.target.value)}>
              <option value="">{makers.loading ? 'Reading the makers' : 'Choose a maker'}</option>
              {makers.makers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </SelectInput>
          </Field>
        )}
        <label className="flex items-center gap-2 pb-2 text-sm text-gray-700">
          <input type="checkbox" checked={noPotencyOnly} onChange={(e) => setNoPotencyOnly(e.target.checked)} /> Only rows with no potency keyed
        </label>
      </div>
      {makers.truncated && by === 'maker' && <p className="mt-1 text-xs text-gray-600">The list of makers is cut short by the server.</p>}
      {said && <Notice tone="good" className="mt-3">{said}</Notice>}
      <div className="mt-3">
        {!ready ? <p className="text-sm text-gray-600">Choose {by === 'group' ? 'a group' : 'a maker'} to see its rows.</p>
          : error ? <IdsReadFailure error={error} what="The rows" onRetry={() => void load()} />
            : loading && rows.length === 0 ? <Loading label="Reading the rows" /> : (
              <>
                <TableShell>
                  <table className="w-full text-sm">
                    <THead><Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Potency</Th><Th>Pack</Th><Th>Barcode</Th><Th>HSN code</Th><Th>State</Th><Th><span className="sr-only">Actions</span></Th></THead>
                    <TBody>
                      {view.length === 0 && <EmptyRow colSpan={9}>{rows.length === 0 ? 'No staged row here.' : 'No row of the rows read has an empty potency.'}</EmptyRow>}
                      {view.map((r) => {
                        const st = ROW_STATUS_WORDS[r.status] ?? { text: r.status, tone: 'neutral' as const };
                        return (
                          <Tr key={r.variation_id}>
                            <Td muted>{r.keys.brand ?? ''}</Td><Td className="text-gray-900">{r.keys.remedy ?? ''}</Td><Td muted>{r.keys.form ?? ''}</Td>
                            <Td muted>{r.keys.potency ? potencyText(r.keys.potency) : <Chip tone="amber">No potency keyed</Chip>}</Td>
                            <Td muted>{r.keys.pack ? `${r.keys.pack.quantity} ${r.keys.pack.unit}` : ''}</Td>
                            <Td muted>{r.keys.gtin ?? ''}</Td><Td muted>{r.keys.hsn ?? ''}</Td>
                            <Td><Chip tone={st.tone}>{st.text}</Chip></Td>
                            <Td className="whitespace-nowrap text-right">
                              <Btn size="sm" variant="outline" disabled={busy || r.status !== 'staged'} onClick={() => { setSaid(''); setEditing(r); }}>Correct</Btn>{' '}
                              <Btn size="sm" variant="dangerOutline" disabled={busy || r.status !== 'staged'} onClick={() => { setSaid(''); setExFailure(null); setExcluding(r); }}>Leave out</Btn>
                            </Td>
                          </Tr>
                        );
                      })}
                    </TBody>
                  </table>
                </TableShell>
                <p className="mt-2 text-xs text-gray-600">{rows.length} {rows.length === 1 ? 'row' : 'rows'} read{more ? '; more are left' : '; that is all of them'}.</p>
                {more && <div className="pt-2"><Btn variant="outline" size="sm" disabled={loading} onClick={() => void next()}>{loading ? 'Reading' : 'Show 50 more rows'}</Btn></div>}
              </>
            )}
      </div>
      <EditDialog
        storeId={storeId} row={editing} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); setSaid('The row is saved. A signed report and a trial run of its group are out of date now.'); void load(Math.max(1, Math.ceil(shown.current / STAGING_PAGE))); }}
        onStale={() => void load(Math.max(1, Math.ceil(shown.current / STAGING_PAGE)))}
      />
      <ReasonDialog
        open={!!excluding} title="Leave this row out" confirmLabel="Leave out" label="Why this row is left out"
        min={REASON_RULE.min} max={REASON_RULE.max} danger busy={busy} error={exFailure}
        onClose={() => { if (!busy) setExcluding(null); }} onConfirm={(r) => void exclude(r)}
      >
        <p>{excluding ? `${excluding.keys.remedy ?? 'This row'} gets no product id. ` : ''}It is kept in the list, marked as left out.</p>
      </ReasonDialog>
    </SectionCard>
  );
};

export default RowsStep;
