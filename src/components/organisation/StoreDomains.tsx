/**
 * A store's domains, set by the organisation (INTL-LAUNCH lane B, B1; owner 6 Dec 2026: "each country individual store
 * with domain conigriatable"). Every period of the store's addresses (host, path, language, role, from, to, live or
 * not), "Add domain" (host, role, an optional path prefix, language and start) and "End" on an address serving now,
 * with a confirmation naming it. A scheduled address (its start still ahead) has no End: the organisation's close
 * sets its end to now, before its start, which the server can only refuse; Growcord withdraws one (review 1 R-S1).
 *
 * Writes need `settings.manage` in the organisation membership and a session reaching every store (the server is the
 * authority and refuses anyone else with its code); the form shows only to such a session (`canManage`). Every
 * refusal is shown in the server's words with its code (held by another organisation's store, one of Growcord's own,
 * another route in that period, already a main address for that language, a time in the past). An added domain
 * serves only once its DNS points to Growcord; no DNS value is given here, none is known to the admin.
 *
 * On a server without lane B the read answers the host's 404 and the section says "Not switched on yet".
 */
import React, { useState } from 'react';
import { Globe, Plus } from 'lucide-react';
import {
  Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, TextInput, Th, THead, Tr,
} from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Loading, Notice, useLoad } from '@/pages/panels/erp/shared';
import { formatDateTime, fromStoreDateTimeInput } from '@/utils/date';
import { HOST_ROLES, orgApi, type HostRoute, type NewHost, type OrgStore } from '@/lib/v2/org';
import { OrgFailure, ReadFailure } from './OrgParts';
import { addressText, languageName, roleWords } from './orgWords';

/** Where an address is in its life: serving, scheduled (its start ahead), or ended (the server's `live`, then its dates). */
function stateOf(r: HostRoute, now: number): { label: string; tone: 'green' | 'amber' | 'neutral' } {
  if (r.live) return { label: 'Live', tone: 'green' };
  if (scheduled(r, now)) return { label: 'Scheduled', tone: 'amber' };
  return { label: 'Ended', tone: 'neutral' };
}

/** Its start is still ahead. */
function scheduled(r: HostRoute, now: number): boolean {
  const starts = Date.parse(r.valid_from);
  return Number.isFinite(starts) && starts > now;
}

const EMPTY_FORM = { host: '', role: '', path_prefix: '', root_locale: '', starts: '' };

/** The add form's body: only what was typed (an empty optional field is the server's default). */
function bodyOf(f: typeof EMPTY_FORM): { body: NewHost | null; problem: string | null } {
  const host = f.host.trim().toLowerCase();
  if (!host) return { body: null, problem: 'Type the domain, for example the store\'s own web address without https.' };
  if (!f.role) return { body: null, problem: 'Choose what this address does.' };
  const body: NewHost = { host, role: f.role };
  if (f.path_prefix.trim()) body.path_prefix = f.path_prefix.trim();
  if (f.root_locale.trim()) body.root_locale = f.root_locale.trim();
  if (f.starts) {
    const at = fromStoreDateTimeInput(f.starts);
    if (!at) return { body: null, problem: 'The start is not a date and time.' };
    body.valid_from = at;
  }
  return { body, problem: null };
}

const AddDomainForm: React.FC<{ store: OrgStore; onAdded: (address: string) => void; onCancel: () => void }> = ({ store, onAdded, onCancel }) => {
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setProblem(null);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const { body, problem: why } = bodyOf(form);
    if (!body) { setProblem(why); return; }
    setBusy(true);
    setFailure(null);
    try {
      await orgApi.addHost(store.store_id, body);
      setForm(EMPTY_FORM);
      onAdded(addressText({ host: body.host, path_prefix: body.path_prefix && body.path_prefix !== '/' ? body.path_prefix : '' }));
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 border-t border-gray-100 px-5 py-4" data-add-domain>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Domain">
          <TextInput value={form.host} onChange={set('host')} placeholder="Domain name" autoComplete="off" spellCheck={false} required />
        </Field>
        <Field label={<span className="inline-flex items-center gap-1">What it does<InfoTip text="Main address: the store answers here and search engines index it. Alias or redirect: visitors are sent to the main address. Fallback: the store answers but search engines do not index it." /></span>}>
          <SelectInput value={form.role} onChange={set('role')} required>
            <option value="">Choose</option>
            {HOST_ROLES.map((r) => <option key={r} value={r}>{roleWords(r)}</option>)}
          </SelectInput>
        </Field>
        <Field label={<span className="inline-flex items-center gap-1">Path (optional)<InfoTip text="Empty for the whole domain. A path such as /en-SG serves the store only under it." /></span>}>
          <TextInput value={form.path_prefix} onChange={set('path_prefix')} placeholder="Whole domain" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={<span className="inline-flex items-center gap-1">Language (optional)<InfoTip text="A language tag such as en-SG. Empty for the store's own language." /></span>}>
          <TextInput value={form.root_locale} onChange={set('root_locale')} placeholder={store.locale ?? 'Store language'} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={<span className="inline-flex items-center gap-1">Starts (optional)<InfoTip text="Empty to start now. A later time, on this admin's store clock, switches it on then; never a time already past." /></span>}>
          <TextInput type="datetime-local" value={form.starts} onChange={set('starts')} />
        </Field>
      </div>
      {problem && <Notice tone="warn">{problem}</Notice>}
      {failure ? <OrgFailure error={failure} /> : null}
      <div className="flex flex-wrap gap-2">
        <Btn type="submit" disabled={busy}>{busy ? 'Adding' : 'Add domain'}</Btn>
        <Btn type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Btn>
      </div>
    </form>
  );
};

export const StoreDomains: React.FC<{ store: OrgStore; canManage: boolean; manageWhy: string | null }> = ({ store, canManage, manageWhy }) => {
  const hosts = useLoad(() => orgApi.hosts(store.store_id), [store.store_id]);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState('');
  const [ending, setEnding] = useState<HostRoute | null>(null);
  const [endBusy, setEndBusy] = useState(false);
  const [endFailure, setEndFailure] = useState<unknown>(null);
  const now = Date.now();
  const routes = hosts.data?.routes ?? [];
  const served = !hosts.error;

  const end = async () => {
    if (!ending) return;
    setEndBusy(true);
    setEndFailure(null);
    try {
      await orgApi.closeHost(store.store_id, ending.id);
      setEnding(null);
      setAdded('');
      await hosts.reload();
    } catch (e) {
      setEndFailure(e);
    } finally {
      setEndBusy(false);
    }
  };

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5"><Globe className="h-4 w-4 text-gray-400" aria-hidden />Domains</span>}
      description="The addresses this store answers on, every period. Set by the organisation."
      action={served && canManage && !adding ? <Btn size="sm" onClick={() => { setAdding(true); setAdded(''); }}><Plus aria-hidden />Add domain</Btn> : undefined}
      flush
    >
      {hosts.loading ? (
        <Loading label="Reading the store's domains" className="px-5" />
      ) : hosts.error ? (
        <ReadFailure error={hosts.error} what="Domains" onRetry={() => void hosts.reload()} className="m-4" />
      ) : (
        <>
          {added && (
            <Notice tone="good" className="m-4">
              {added} is added. It serves only once the domain&apos;s DNS points to Growcord: ask Growcord for the records to set at the domain&apos;s registrar.
            </Notice>
          )}
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Domain</Th><Th>Path</Th><Th>Language</Th><Th>What it does</Th><Th>From</Th><Th>To</Th><Th>State</Th>
                <Th><span className="sr-only">End</span></Th>
              </THead>
              <TBody>
                {routes.length === 0 && <EmptyRow colSpan={8}>No domain set for this store yet.</EmptyRow>}
                {routes.map((r) => {
                  const st = stateOf(r, now);
                  return (
                    <Tr key={r.id}>
                      <Td className="font-medium">
                        <span className="inline-flex items-center gap-1">{r.host}{r.notes && <InfoTip text={r.notes} />}</span>
                        <div className="text-xs font-normal text-gray-500">{r.dns_verified_at ? `DNS checked ${formatDateTime(r.dns_verified_at, '')}` : 'DNS not checked'}</div>
                      </Td>
                      <Td muted>{r.path_prefix || 'Whole domain'}</Td>
                      <Td muted>{r.root_locale ? languageName(r.root_locale) : 'Store language'}</Td>
                      <Td>{roleWords(r.role)}</Td>
                      <Td muted className="whitespace-nowrap">{formatDateTime(r.valid_from, 'Not given')}</Td>
                      <Td muted className="whitespace-nowrap">{r.valid_to ? formatDateTime(r.valid_to, 'Not given') : 'Open'}</Td>
                      <Td><Chip tone={st.tone}>{st.label}</Chip></Td>
                      <Td className="text-right">
                        {canManage && r.live && (
                          <Btn size="sm" variant="dangerOutline" onClick={() => { setEndFailure(null); setEnding(r); }}>End</Btn>
                        )}
                        {!r.live && scheduled(r, now) && (
                          <span className="text-xs text-gray-500">Growcord withdraws a scheduled domain</span>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
          {adding && canManage && (
            <AddDomainForm
              store={store}
              onCancel={() => setAdding(false)}
              onAdded={(address) => { setAdding(false); setAdded(address); void hosts.reload(); }}
            />
          )}
          {!canManage && manageWhy && <p className="px-5 py-3 text-xs text-gray-500">{manageWhy}</p>}
        </>
      )}
      <ConfirmDialog
        open={!!ending}
        title={ending ? `End ${addressText(ending)}?` : 'End this domain?'}
        confirmLabel="End"
        danger
        busy={endBusy}
        onClose={() => { if (!endBusy) setEnding(null); }}
        onConfirm={() => void end()}
      >
        <p>{ending ? `${addressText(ending)} stops serving ${store.name} now. The record of when it served is kept.` : ''}</p>
        {endFailure ? <OrgFailure error={endFailure} /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export default StoreDomains;
