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
import { lostConnection, refusalOf } from '@/lib/v2/productFacts';
import { REASON_RULE, STAGING_PAGE, productIdsApi, refusedWhy, type RowEdit, type StagedRow, type StatusFilter } from '@/lib/v2/productIds';
import { POTENCY_SCALES, ROW_STATE_WORDS, packWords, potencyText } from '../intlWords';
import { GroupPicker, IdsReadFailure } from './parts';
import type { RowsPreset } from './ChecksStep';

/** The server refuses an edit of a row that changed since it was read with its own code and words; the rows are read again. */
const rowRefused = (e: unknown): boolean => refusalOf(e).code === 'commerce.registry_mint_refused' && refusedWhy(e) !== 'ids_being_issued';
/** The server refuses an edit or a leave out while ids are being issued for the row's group: its own sentence, shown calmly. */
const beingIssued = (e: unknown): boolean => refusedWhy(e) === 'ids_being_issued';

type By = 'none' | 'group' | 'maker';

const EditDialog: React.FC<{ storeId: string; row: StagedRow | null; onClose: () => void; onSaved: () => void; onStale: () => void; missing: boolean }> = ({ storeId, row, onClose, onSaved, onStale, missing }) => {
  const k = row?.keys;
  const [f, setF] = useState({ brand: '', remedy: '', form: '', scale: '', value: '', qty: '', unit: '', gtin: '', hsn: '' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [problem, setProblem] = useState('');
  // The fields are set when a row is opened. When the same row comes back with a newer version (a refused save, the rows read
  // again), only the version is taken; what the person typed is kept.
  const [version, setVersion] = useState(0);
  const [reloaded, setReloaded] = useState(false);
  const [sure, setSure] = useState(false);
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!row) { opened.current = null; return; }
    if (opened.current !== row.variation_id) {
      opened.current = row.variation_id;
      setF({
        brand: row.keys.brand ?? '', remedy: row.keys.remedy ?? '', form: row.keys.form ?? '',
        scale: row.keys.potency?.scale ?? '', value: row.keys.potency?.value ?? '',
        qty: row.keys.pack?.quantity ?? '', unit: row.keys.pack?.unit ?? '', gtin: row.keys.gtin ?? '', hsn: row.keys.hsn ?? '',
      });
      setVersion(row.row_version);
      setReloaded(false);
      setSure(false);
      setFailure(null);
      setProblem('');
    } else {
      setVersion(row.row_version);
      setReloaded(true);
      setSure(false);
    }
  }, [row?.variation_id, row?.row_version]);
  const set = (key: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [key]: e.target.value, ...(key === 'scale' && e.target.value === 'MT' ? { value: '' } : {}) });

  const save = async () => {
    if (!row) return;
    if (!f.brand.trim() || !f.remedy.trim() || !f.form.trim()) { setProblem('Maker, remedy and form are needed on every row.'); return; }
    if (f.scale && !(f.value.trim() || f.scale === 'MT')) { setProblem('Type the potency number that goes with the scale.'); return; }
    if (!f.scale && f.value.trim()) { setProblem('Choose the potency scale that goes with the number.'); return; }
    if ((f.qty.trim() && !f.unit.trim()) || (!f.qty.trim() && f.unit.trim())) { setProblem('A pack needs both its quantity and its unit.'); return; }
    setProblem('');
    // Someone else changed this row: saving now is a deliberate second step.
    if (reloaded && !sure) { setSure(true); return; }
    const body: RowEdit = {
      row_version: version, brand: f.brand.trim(), remedy: f.remedy.trim(), form: f.form.trim(),
      ...(f.scale ? { potency: { scale: f.scale, value: f.scale === 'MT' ? 'MT' : f.value.trim() } } : {}),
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
      setSure(false);
      if (rowRefused(e)) onStale();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog open={!!row} title="Correct this row" confirmLabel={reloaded ? (sure ? 'Yes, save my values over theirs' : 'Save my values over theirs') : 'Save'} confirmDisabled={missing} busy={busy} onClose={() => { if (!busy) onClose(); }} onConfirm={() => void save()}>
      {reloaded && row && (() => {
        const theirs = { brand: row.keys.brand ?? '', remedy: row.keys.remedy ?? '', form: row.keys.form ?? '', scale: row.keys.potency?.scale ?? '', value: row.keys.potency?.value ?? '', qty: row.keys.pack?.quantity ?? '', unit: row.keys.pack?.unit ?? '', gtin: row.keys.gtin ?? '', hsn: row.keys.hsn ?? '' };
        const names: Record<string, string> = { brand: 'Maker', remedy: 'Remedy', form: 'Form', scale: 'Potency scale', value: 'Potency number', qty: 'Pack quantity', unit: 'Pack unit', gtin: 'Barcode', hsn: 'HSN code' };
        const diff = (Object.keys(names) as Array<keyof typeof f>).filter((k) => !(k === 'value' && f.scale === 'MT') && f[k].trim() !== theirs[k].trim());
        return (
          <Notice tone="warn" title="This row was changed by someone else after you opened it">
            <p>{diff.length === 0 ? 'What you typed is the same as the row now.' : 'The row now holds these values. Yours are what you typed:'}</p>
            {diff.length > 0 && <ul className="list-disc pl-5">{diff.map((k) => <li key={k}>{names[k]}: now "{theirs[k] || 'empty'}", yours "{f[k].trim() || 'empty'}"</li>)}</ul>}
            <p>{sure ? 'Press the button again to replace their values with yours. Nothing else is lost.' : 'Nothing you typed is lost. Saving replaces their values with yours, and asks you once more.'}</p>
          </Notice>
        );
      })()}
      {missing && <Notice tone="warn">This row is no longer in the list (it was changed, left out or filtered out). Close this window and open it again from the list.</Notice>}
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
      {failure && beingIssued(failure) ? <Notice tone="warn"><p>{refusalOf(failure).message}</p><p>What you typed is kept.</p></Notice> : failure ? (rowRefused(failure)
        ? <Notice tone="warn"><p>{refusalOf(failure).message || 'The row changed since it was read.'}</p><p>{reloaded ? 'Its newest values are shown above.' : 'The row is being read again. What you typed is kept.'}</p></Notice>
        : lostConnection(failure) ? <Notice tone="warn">The server could not be reached. What you typed is kept; save again when the connection is back.</Notice> : <OrgFailure error={failure} />) : null}
    </ConfirmDialog>
  );
};

export const RowsStep: React.FC<{
  storeId: string; group: number | null; onGroup: (n: number | null) => void; makers: Array<{ id: string; name: string }>;
  preset: RowsPreset | null; onChanged: () => void;
}> = ({ storeId, group, onGroup, makers, preset, onChanged }) => {
  const editingId = useRef<string | null>(null);
  const [by, setBy] = useState<By>(preset ? 'group' : 'none');
  const [maker, setMaker] = useState('');
  const [status, setStatus] = useState<StatusFilter | ''>(preset?.status ?? '');
  const [unreadOnly, setUnreadOnly] = useState(preset?.potency === 'unread');
  const [matching, setMatching] = useState<number | null>(null);
  const [rows, setRows] = useState<StagedRow[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState<StagedRow | null>(null);
  const [missing, setMissing] = useState(false);
  editingId.current = editing?.variation_id ?? null;
  const [excluding, setExcluding] = useState<StagedRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [exFailure, setExFailure] = useState<unknown>(null);
  const [said, setSaid] = useState('');
  const seq = useRef(0);
  const shown = useRef(0);
  const latest = useRef<StagedRow[]>([]);
  shown.current = rows.length;

  const query = useCallback((after?: string) => ({
    ...(by === 'group' && group ? { stratum: group } : {}), ...(by === 'maker' && maker ? { brand_id: maker } : {}),
    ...(status ? { status } : {}), ...(unreadOnly ? { potency: 'unread' as const } : {}), ...(after ? { after } : {}),
  }), [by, group, maker, status, unreadOnly]);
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
        if (p.matching !== undefined) setMatching(p.matching);
        after = p.next_after ?? undefined;
        last = p.rows.length < STAGING_PAGE;
        if (last) break;
      }
      setRows(all);
      latest.current = all;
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
      if (p.matching !== undefined) setMatching(p.matching);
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
      onChanged();
      await load(Math.max(1, Math.ceil(shown.current / STAGING_PAGE)));
    } catch (e) {
      setExFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const view = rows;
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
            <SelectInput value={maker} onChange={(e) => setMaker(e.target.value)}>
              <option value="">Choose a maker</option>
              {makers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </SelectInput>
          </Field>
        )}
        <Field label="State" className="w-52">
          <SelectInput value={status} onChange={(e) => setStatus(e.target.value as StatusFilter | '')}>
            <option value="">All states</option>
            <option value="staged">Staged</option>
            <option value="left_out">Left out</option>
            <option value="issued">Has its product id</option>
          </SelectInput>
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm text-gray-700">
          <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} /> Only rows whose potency was not read <InfoTip text="The catalogue names a potency that could not be turned into a scale. Open the row and choose the scale from the label." />
        </label>
      </div>
      {said && <Notice tone="good" className="mt-3">{said}</Notice>}
      <div className="mt-3">
        {!ready ? <p className="text-sm text-gray-600">Choose {by === 'group' ? 'a group' : 'a maker'} to see its rows.</p>
          : error ? <IdsReadFailure error={error} what="The rows" onRetry={() => void load()} />
            : loading && rows.length === 0 ? <Loading label="Reading the rows" /> : (
              <>
                <TableShell>
                  <table className="w-full text-sm">
                    <THead><Th>Group</Th><Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Potency</Th><Th>Pack</Th><Th>Barcode</Th><Th>HSN code</Th><Th>State</Th><Th><span className="sr-only">Actions</span></Th></THead>
                    <TBody>
                      {view.length === 0 && <EmptyRow colSpan={10}>No row matches.</EmptyRow>}
                      {view.map((r) => {
                        const st = ROW_STATE_WORDS[r.status_word ?? r.status] ?? { text: r.status_word ?? r.status, tone: 'neutral' as const };
                        return (
                          <Tr key={r.variation_id}>
                            <Td muted>{r.stratum ? `Group ${r.stratum}` : 'No group'}</Td>
                            <Td muted>{r.keys.brand ?? ''}</Td><Td className="text-gray-900">{r.keys.remedy ?? ''}</Td><Td muted>{r.keys.form ?? ''}</Td>
                            <Td muted>{r.keys.potency ? potencyText(r.keys.potency) : r.potency_unread ? <Chip tone="amber">Potency not read</Chip> : ''}</Td>
                            <Td muted>{r.keys.pack ? packWords(r.keys.pack.quantity, r.keys.pack.unit) : ''}</Td>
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
                <p className="mt-2 text-xs text-gray-600">{matching !== null ? `${matching.toLocaleString()} ${matching === 1 ? 'row matches' : 'rows match'}. ` : ''}{rows.length} shown{more ? '; more are left' : '; that is all of them'}.</p>
                {more && <div className="pt-2"><Btn variant="outline" size="sm" disabled={loading} onClick={() => void next()}>{loading ? 'Reading' : 'Show 50 more rows'}</Btn></div>}
              </>
            )}
      </div>
      <EditDialog
        storeId={storeId} row={editing} missing={missing} onClose={() => { setEditing(null); setMissing(false); }}
        onSaved={() => { setEditing(null); setSaid('The row is saved. A signed report and a trial run of its group are out of date now.'); onChanged(); void load(Math.max(1, Math.ceil(shown.current / STAGING_PAGE))); }}
        onStale={() => { void load(Math.max(1, Math.ceil(shown.current / STAGING_PAGE))).then(() => { const id = editingId.current; const fresh = latest.current.find((r) => r.variation_id === id); if (fresh && fresh.status === 'staged') setEditing(fresh); else setMissing(true); }); }}
      />
      <ReasonDialog
        open={!!excluding} title="Leave this row out" confirmLabel="Leave out" label="Why this row is left out"
        min={REASON_RULE.min} max={REASON_RULE.max} danger busy={busy} error={beingIssued(exFailure) ? null : exFailure}
        onClose={() => { if (!busy) setExcluding(null); }} onConfirm={(r) => void exclude(r)}
      >
        <p>{excluding ? `${excluding.keys.remedy ?? 'This row'} gets no product id. ` : ''}It is kept in the list, marked as left out.</p>
        {beingIssued(exFailure) ? <p className="text-amber-700">{refusalOf(exFailure).message} What you typed is kept.</p> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

export default RowsStep;
