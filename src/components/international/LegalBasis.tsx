/**
 * Legal basis (INTL-ADMIN-BASIS-1, program INTL-3): the signed risk papers a company holds before a country store may
 * sell to buyers abroad (backend `apps/commerce/core/src/api/legal_basis.rs`, doc INTL-BASIS-1). One list with each
 * paper's kind, state, countries, signer, dates, document fingerprint and history; a form to enter a signed paper
 * (multipart, the server hashes the file and names the signed-in person as signer); and per paper Confirm, Renew,
 * Withdraw and Replace, each with a person's reason. A paper counts only once a SECOND person confirmed it, so the
 * person who entered it is not offered Confirm. Reads only while this tab is shown; the server stays the authority.
 */
import React, { useMemo, useRef, useState } from 'react';
import {
  Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, TextInput, Th, THead, Tr,
} from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useCountries } from '@/lib/v2/reference';
import {
  intlApi, RISK_CAPACITIES, RISK_FILE_MAX_BYTES, RISK_FILE_TYPES, RISK_PRESETS, RISK_REASON, RISK_STATEMENT,
  type RiskAcceptance, type RiskEventKind,
} from '@/lib/v2/intlCheckout';
import { formatDateTime, formatDay, todayIso } from '@/utils/date';
import { DutiesDecision } from './DutiesDecision';
import { NotSwitchedOn, OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { errorCode } from '@/lib/v2/erp';
import { addDays } from '@/components/dashboard/periods';
import { COUNTRIES_FALLBACK } from '@/lib/countries';
import { parseCodes, REVIEW_MAX_DAYS, presetName, PRESET_WORDS, RISK_EVENT_WORDS, riskStateWords, shortFingerprint, statusWords } from './intlWords';

const ENDED = ['withdrawn', 'superseded'];
/** The refusal for a store without the legal basis tables: read like every other "not switched on yet" answer. */
const LEGAL_UNAVAILABLE = 'commerce.legal_basis_unavailable';
const reviewLimit = `at most ${REVIEW_MAX_DAYS} days`;

/** Country names of a list of codes, from the reference registry; codes it does not know are kept apart. */
function useResolve() {
  const countries = useCountries();
  return useMemo(() => {
    const byCode = new Map(countries.map((c) => [c.code.toUpperCase(), c]));
    const resolve = (codes: readonly string[]) => ({
      known: codes.filter((c) => byCode.has(c)).map((c) => ({ code: c, name: byCode.get(c)!.name, flag: byCode.get(c)!.flag })),
      unknown: codes.filter((c) => !byCode.has(c)),
    });
    // The reference list is the small fallback until the full read answers (or when it failed): names are then incomplete.
    return { resolve, loaded: countries !== COUNTRIES_FALLBACK };
  }, [countries]);
}

/** The words of each field the server may name in a refusal (`details.errors[].field`). */
const FIELD_WORDS: Record<string, string> = {
  preset: 'Kind of paper', country_list: 'Country codes', statement: 'Statement', signatory_name: 'Signer\'s name',
  signatory_capacity: 'Signed as', board_resolution_ref: 'Board resolution reference', signed_on: 'Signed on',
  review_on: 'Review on', file: 'Signed file', reason: 'Reason', superseded_by: 'The newer paper', event: 'Action',
};

/** The fields a 422 named, each with the server's reason (`details.errors[]`); empty when the refusal named none. */
function refusedFields(error: unknown): Array<{ field: string; message: string }> {
  const e = error as { response?: { status?: number; data?: { details?: { errors?: Array<{ field?: string; message?: string }> } } } };
  const list = e?.response?.status === 422 ? e.response?.data?.details?.errors : undefined;
  return (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x.message === 'string' && x.message.trim())
    .map((x) => ({ field: x.field ?? '', message: String(x.message).trim() }));
}

/** A refusal: each field with the server's reason when it named fields, else the server's own words and code. */
const Refusal: React.FC<{ error: unknown; className?: string; hint?: (field: string) => string }> = ({ error, className, hint }) => {
  const fields = refusedFields(error);
  if (fields.length === 0) return <OrgFailure error={error} className={className} />;
  return (
    <Notice tone="bad" title="The server did not accept these" className={className}>
      <ul className="list-disc space-y-0.5 pl-5">
        {fields.map((x, i) => <li key={`${x.field}-${i}`}>{x.field ? `${FIELD_WORDS[x.field] ?? statusWords(x.field)}: ` : ''}{x.message}{hint?.(x.field) ?? ''}</li>)}
      </ul>
    </Notice>
  );
};

/** A check made in the browser, shown beside its field. */
const FieldProblem: React.FC<{ text?: string }> = ({ text }) => (text ? <span className="text-xs text-amber-700">{text}</span> : null);

/* ── enter a signed paper ────────────────────────────────────────────────── */

interface FormState {
  preset: string; codes: string; statement: string; name: string; capacity: string; resolution: string;
  signedOn: string; reviewOn: string; reviewTouched: boolean;
}
const BLANK: FormState = {
  preset: RISK_PRESETS[0], codes: '', statement: '', name: '', capacity: RISK_CAPACITIES[0], resolution: '',
  signedOn: '', reviewOn: '', reviewTouched: false,
};

const EnterPaper: React.FC<{ today: string; onSaved: () => void; onClose: () => void }> = ({ today, onSaved, onClose }) => {
  const { resolve, loaded } = useResolve();
  const [f, setF] = useState<FormState>(BLANK);
  const [file, setFile] = useState<File | null>(null);
  const [bad, setBad] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const codes = useMemo(() => parseCodes(f.codes), [f.codes]);
  const names = resolve(codes);
  const KEY_OF: Record<string, string> = { codes: 'codes', statement: 'statement', name: 'name', resolution: 'resolution', signedOn: 'signedOn', reviewOn: 'reviewOn' };
  const set = (patch: Partial<FormState>) => {
    setF((old) => ({ ...old, ...patch }));
    // A field's own problem goes as soon as the person changes that field.
    setBad((old) => {
      const next = { ...old };
      Object.keys(patch).forEach((k) => { if (KEY_OF[k]) delete next[KEY_OF[k]]; });
      if ('capacity' in patch) delete next.resolution;
      if ('signedOn' in patch) delete next.reviewOn;
      return next;
    });
  };

  const pickFile = (picked: File | null) => {
    setBad((old) => ({ ...old, file: '' }));
    if (picked && picked.size > RISK_FILE_MAX_BYTES) {
      setFile(null);
      setBad((old) => ({ ...old, file: 'That file is larger than 10 MB. Scan it again at a lower size.' }));
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    setFile(picked);
  };

  const submit = async () => {
    const statement = f.statement.trim();
    const found: Record<string, string> = {};
    // Unknown codes are only flagged below the field; the server decides whether a code is accepted.
    if (codes.length === 0) found.codes = 'Give at least one country code.';
    if (statement.length < RISK_STATEMENT.min || statement.length > RISK_STATEMENT.max) found.statement = `The statement must be ${RISK_STATEMENT.min} to ${RISK_STATEMENT.max} characters.`;
    if (!f.name.trim()) found.name = 'Give the signer\'s name.';
    if (f.capacity === 'director' && !f.resolution.trim()) found.resolution = 'A director needs the board resolution reference.';
    if (!f.signedOn) found.signedOn = 'Give the day it was signed.';
    else if (f.signedOn > today) found.signedOn = 'The signing day cannot be in the future.';
    if (!f.reviewOn) found.reviewOn = 'Give the review day.';
    else if (f.signedOn && (f.reviewOn <= f.signedOn || f.reviewOn <= today)) found.reviewOn = 'The review day must come after the signing day and after today.';
    else if (f.signedOn && f.reviewOn > addDays(f.signedOn, REVIEW_MAX_DAYS)) found.reviewOn = `The review day can be ${reviewLimit} after the signing day.`;
    if (!file) found.file = bad.file || 'Attach the signed file.';
    setBad(found);
    if (Object.keys(found).length > 0 || !file) return;
    setBusy(true);
    setFailure(null);
    try {
      await intlApi.createRiskAcceptance({
        preset: f.preset, countries: codes, statement, signatory_name: f.name.trim(), signatory_capacity: f.capacity,
        ...(f.capacity === 'director' ? { board_resolution_ref: f.resolution.trim() } : {}),
        signed_on: f.signedOn, review_on: f.reviewOn, file,
      });
      onSaved();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>Enter a signed paper <InfoTip text="The record names the person signed in here as the signer, so the person who signed the paper must be the one entering it. A second person then confirms it; until then it does not count. The signed file is kept private." /></>}
      description="The signer must be signed in with their own Growcord ID, and must be the person signed in here. A second person confirms it afterwards."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={<>Kind of paper <InfoTip text={PRESET_WORDS[f.preset]?.about ?? ''} /></>}>
          <SelectInput value={f.preset} onChange={(e) => set({ preset: e.target.value })}>
            {RISK_PRESETS.map((p) => <option key={p} value={p}>{presetName(p)}</option>)}
          </SelectInput>
        </Field>
        <Field label={<>Country codes <InfoTip text="Two letter codes, separated by commas or spaces. You may paste a whole list. The server checks every code." /></>}>
          <TextInput value={f.codes} onChange={(e) => set({ codes: e.target.value })} />
          <FieldProblem text={bad.codes} />
        </Field>
      </div>
      {codes.length > 0 && (
        <div className="mt-2 space-y-1 text-sm text-gray-700">
          <p>{codes.length} {codes.length === 1 ? 'country' : 'countries'}: {names.known.map((c) => `${c.flag ? `${c.flag} ` : ''}${c.name}`).join(', ')}</p>
          {!loaded
            ? <p className="text-amber-700">The country names are not loaded yet, or could not be loaded, so codes are not checked here. The server checks them when you save.</p>
            : names.unknown.length > 0 && <p className="text-amber-700">Not a known country code: {names.unknown.join(', ')}. The server decides when you save.</p>}
        </div>
      )}
      <Field label={<>Statement <InfoTip text={`What the company accepts, in its own words. ${RISK_STATEMENT.min} to ${RISK_STATEMENT.max} characters.`} /></>} className="mt-3">
        <textarea
          value={f.statement} maxLength={RISK_STATEMENT.max} rows={4}
          onChange={(e) => set({ statement: e.target.value })}
          className="w-full rounded-lg border border-gray-200 bg-white p-2 text-sm text-gray-900 focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-200"
        />
        <span className={f.statement.trim().length < RISK_STATEMENT.min ? 'text-xs text-amber-700' : 'text-xs text-gray-500'}>
          {f.statement.trim().length} of {RISK_STATEMENT.max} characters, at least {RISK_STATEMENT.min}
        </span>
        <FieldProblem text={bad.statement} />
      </Field>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label="Signer's name"><TextInput value={f.name} onChange={(e) => set({ name: e.target.value })} /><FieldProblem text={bad.name} /></Field>
        <Field label="Signed as">
          <SelectInput value={f.capacity} onChange={(e) => set({ capacity: e.target.value })}>
            {RISK_CAPACITIES.map((c) => <option key={c} value={c}>{statusWords(c)}</option>)}
          </SelectInput>
        </Field>
        {f.capacity === 'director' && (
          <Field label="Board resolution reference"><TextInput value={f.resolution} onChange={(e) => set({ resolution: e.target.value })} /><FieldProblem text={bad.resolution} /></Field>
        )}
        <Field label="Signed on">
          <TextInput
            type="date" max={today} value={f.signedOn}
            onChange={(e) => set({ signedOn: e.target.value, ...(f.reviewTouched || !e.target.value ? {} : { reviewOn: addDays(e.target.value, REVIEW_MAX_DAYS) }) })}
          />
          <FieldProblem text={bad.signedOn} />
        </Field>
        <Field label={<>Review on <InfoTip text="The day the paper must be looked at again. One year after the signing day is suggested, and the most the server allows is 365 days after it. After this day the paper stops counting until it is renewed." /></>}>
          <TextInput type="date" min={addDays(f.signedOn && f.signedOn > today ? f.signedOn : today, 1)} max={f.signedOn ? addDays(f.signedOn, REVIEW_MAX_DAYS) : undefined} value={f.reviewOn} onChange={(e) => set({ reviewOn: e.target.value, reviewTouched: true })} />
          <FieldProblem text={bad.reviewOn} />
        </Field>
        <Field label={<>Signed file <InfoTip text="A PDF, JPEG, PNG or WebP of the signed paper, at most 10 MB." /></>}>
          <input
            ref={fileInput} type="file" accept={RISK_FILE_TYPES}
            onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
            className="text-sm text-gray-700"
          />
          <FieldProblem text={bad.file} />
        </Field>
      </div>
      {failure ? <Refusal error={failure} className="mt-3" hint={(field) => (field === 'country_list' && names.unknown.length > 0 ? ` (not recognised here: ${names.unknown.join(', ')})` : '')} /> : null}
      <div className="mt-4 flex gap-2">
        <Btn onClick={() => void submit()} disabled={busy}>{busy ? 'Saving' : 'Save the paper'}</Btn>
        <Btn variant="outline" onClick={onClose} disabled={busy}>Cancel</Btn>
      </div>
    </SectionCard>
  );
};

/* ── the list and the actions ────────────────────────────────────────────── */

type Act = { kind: 'confirm' | 'renew' | 'withdraw' | 'replace'; record: RiskAcceptance };

const ACT_WORDS: Record<Act['kind'], { title: string; confirm: string; label: string; event: RiskEventKind }> = {
  confirm: { title: 'Confirm this paper', confirm: 'Confirm', label: 'Why this paper is confirmed', event: 'confirmed' },
  renew: { title: 'Renew this paper', confirm: 'Renew', label: 'Why this paper is renewed', event: 'renewed' },
  withdraw: { title: 'Withdraw this paper', confirm: 'Withdraw', label: 'Why this paper is withdrawn', event: 'withdrawn' },
  replace: { title: 'Replace this paper by a newer one', confirm: 'Replace', label: 'Why this paper is replaced', event: 'superseded' },
};

export const LegalBasis: React.FC = () => {
  const { hasPerm, user } = useAuth();
  const canManage = hasPerm('settings.manage');
  const { resolve } = useResolve();
  const list = useLoad(() => intlApi.riskAcceptances(), [], hasPerm('settings.manage'));
  const [entering, setEntering] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [act, setAct] = useState<Act | null>(null);
  const [reviewOn, setReviewOn] = useState('');
  const [newer, setNewer] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  // Papers this person opened in this visit (a confirmation needs the paper read first); nothing about the link is kept.
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [reading, setReading] = useState<string | null>(null);
  const [readFailure, setReadFailure] = useState<unknown>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  // A check made in the browser for the open dialog, shown in the dialog and never as a server failure.
  const [localProblem, setLocalProblem] = useState('');
  const today = list.data?.today ?? todayIso();
  const records = list.data?.records ?? [];

  const mine = (r: RiskAcceptance) =>
    (!!user?._id && r.created_by === user._id)
    || (!!user?.email && !!r.created_by_name && r.created_by_name.toLowerCase() === user.email.toLowerCase());

  const readPaper = async (id: string) => {
    // The tab opens at the click, so a pop-up blocker lets it; the link goes straight into it and is not kept.
    const tab = window.open('', '_blank');
    setReadFailure(null);
    setBlocked(null);
    if (!tab) { setBlocked(id); return; }
    setReading(id);
    try {
      const { url } = await intlApi.riskDocument(id);
      // A tab the person closed meanwhile did not open the paper: it is not counted as read.
      if (tab.closed) { setBlocked(id); return; }
      tab.opener = null;
      tab.location.href = url;
      setSeen((old) => new Set(old).add(id));
    } catch (e) {
      tab.close();
      setReadFailure(e);
    } finally {
      setReading(null);
    }
  };

  const start = (a: Act) => {
    setFailure(null);
    setLocalProblem('');
    setDone('');
    setNewer('');
    const from = a.record.review_on > today ? a.record.review_on : today;
    const cap = addDays(today, REVIEW_MAX_DAYS);
    const next = addDays(from, REVIEW_MAX_DAYS);
    setReviewOn(a.kind === 'renew' ? (next < cap ? next : cap) : '');
    setAct(a);
  };

  const send = async (reason: string) => {
    if (!act) return;
    const w = ACT_WORDS[act.kind];
    if (act.kind === 'renew' && !reviewOn) { setLocalProblem('Pick the new review day.'); return; }
    if (act.kind === 'replace' && !newer) { setLocalProblem('Pick the newer paper that replaces this one.'); return; }
    setLocalProblem('');
    setBusy(true);
    setFailure(null);
    try {
      await intlApi.riskEvent(act.record.id, {
        event: w.event, reason,
        ...(act.kind === 'renew' ? { review_on: reviewOn } : {}),
        ...(act.kind === 'replace' ? { superseded_by: newer } : {}),
      });
      setDone(`${w.confirm === 'Confirm' ? 'The paper was confirmed' : w.confirm === 'Renew' ? 'The review day was moved' : w.confirm === 'Withdraw' ? 'The paper was withdrawn' : 'The paper was replaced'}.`);
      setAct(null);
      await list.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const candidates = act?.kind === 'replace'
    ? records.filter((r) => r.id !== act.record.id && r.preset === act.record.preset && !ENDED.includes(r.state)
      && (!r.created_at || !act.record.created_at || r.created_at > act.record.created_at))
    : [];

  return (
    <div className="space-y-6">
      <SectionCard
        title={<>Signed risk papers <InfoTip text="A paper counts only once a second person confirmed it, and only until its review day. Country stores sell to a country only while a paper in force covers it." /></>}
        description="The papers in which the company accepts the risk of selling to buyers abroad."
        action={canManage && !entering ? <Btn size="sm" onClick={() => { setDone(''); setEntering(true); }}>Enter a signed paper</Btn> : undefined}
        flush
      >
        {done && <Notice tone="good" className="m-4">{done}</Notice>}
        {readFailure ? <OrgFailure error={readFailure} what="The signed paper" className="m-4" /> : null}
        {list.loading ? (
          <Loading label="Reading the signed papers" className="px-5" />
        ) : list.error ? (
          errorCode(list.error) === LEGAL_UNAVAILABLE
            ? <NotSwitchedOn what="The signed papers" className="m-4" />
            : <ReadFailure error={list.error} what="The signed papers" onRetry={() => void list.reload()} className="m-4" />
        ) : (
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Kind</Th><Th>State</Th><Th num>Countries</Th><Th>Signed by</Th><Th>Signed on</Th><Th>Review on</Th>
                <Th>Fingerprint <InfoTip text="The first characters of the signed file's fingerprint. Two files with the same fingerprint are the same file." /></Th>
                <Th><span className="sr-only">Actions</span></Th>
              </THead>
              <TBody>
                {records.length === 0 && <EmptyRow colSpan={8}>No signed paper yet. Enter the first one with the button above.</EmptyRow>}
                {records.map((r) => {
                  const st = riskStateWords(r.state);
                  const ended = ENDED.includes(r.state);
                  const own = mine(r);
                  const shown = open === r.id;
                  const names = resolve(r.country_list);
                  return (
                    <React.Fragment key={r.id}>
                      <Tr>
                        <Td className="font-medium text-gray-900">{presetName(r.preset)}</Td>
                        <Td><Chip tone={st.tone}>{st.text}</Chip></Td>
                        <Td num>{r.country_list.length}</Td>
                        <Td muted>
                          {r.signatory_name}, {statusWords(r.signatory_capacity).toLowerCase()}
                          {r.board_resolution_ref && <div className="text-xs">Resolution {r.board_resolution_ref}</div>}
                        </Td>
                        <Td muted className="whitespace-nowrap">{formatDay(r.signed_on)}</Td>
                        <Td muted className="whitespace-nowrap">{formatDay(r.review_on)}</Td>
                        <Td muted className="font-mono text-xs">{shortFingerprint(r.document_sha256)}</Td>
                        <Td className="text-right">
                          <Btn size="sm" variant="ghost" onClick={() => setOpen(shown ? null : r.id)}>{shown ? 'Hide details' : 'Details'}</Btn>
                        </Td>
                      </Tr>
                      {shown && (
                        <Tr>
                          <Td colSpan={8}>
                            <div className="space-y-3 py-1">
                              <div>
                                <div className="text-xs font-medium text-gray-600">Countries</div>
                                <p className="text-sm text-gray-800">
                                  {names.known.map((c) => `${c.flag ? `${c.flag} ` : ''}${c.name}`).join(', ')}
                                  {names.unknown.length > 0 && `${names.known.length ? ', ' : ''}${names.unknown.join(', ')}`}
                                </p>
                              </div>
                              <div>
                                <div className="text-xs font-medium text-gray-600">Statement</div>
                                <p className="whitespace-pre-wrap text-sm text-gray-800">{r.statement}</p>
                              </div>
                              <div className="text-xs text-gray-600">
                                Entered by {r.created_by_name ?? 'a staff member'}{r.created_at ? `, ${formatDateTime(r.created_at)}` : ''}.
                                First review day {formatDay(r.first_review_on)}.
                              </div>
                              <div>
                                <div className="text-xs font-medium text-gray-600">History</div>
                                {r.events.length === 0 ? <p className="text-sm text-gray-600">Nothing has happened to this paper since it was entered.</p> : (
                                  <ul className="space-y-0.5 text-sm text-gray-800">
                                    {r.events.map((e) => (
                                      <li key={e.id}>
                                        {RISK_EVENT_WORDS[e.event] ?? statusWords(e.event)}
                                        {e.review_on ? `, review on ${formatDay(e.review_on)}` : ''}
                                        {`, by ${e.actor_name ?? 'a staff member'}`}
                                        {e.created_at ? `, ${formatDateTime(e.created_at)}` : ''}
                                        {e.reason ? `: ${e.reason}` : ''}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                              {canManage && (
                                <div className="space-y-2">
                                  <Btn size="sm" variant="outline" disabled={reading === r.id} onClick={() => void readPaper(r.id)}>{reading === r.id ? 'Opening' : 'Read the paper'}</Btn>
                                  {blocked === r.id && <Notice tone="warn">The paper did not open in a new tab (your browser blocked it, or the tab was closed), so it is not marked as read. Allow pop ups for this page, then press Read the paper again.</Notice>}
                                </div>
                              )}
                              {canManage && !ended && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <Btn size="sm" variant="success" disabled={r.confirmed || own || !seen.has(r.id)} onClick={() => start({ kind: 'confirm', record: r })}
                                    title={own ? 'You entered this paper. A second person must confirm it.' : r.confirmed ? 'Already confirmed.' : !seen.has(r.id) ? 'Read the paper first.' : undefined}>Confirm</Btn>
                                  <Btn size="sm" variant="outline" disabled={!r.confirmed} onClick={() => start({ kind: 'renew', record: r })}
                                    title={!r.confirmed ? 'Only a confirmed paper can be renewed.' : undefined}>Renew</Btn>
                                  <Btn size="sm" variant="outline" onClick={() => start({ kind: 'replace', record: r })}>Replace by a newer paper</Btn>
                                  <Btn size="sm" variant="dangerOutline" onClick={() => start({ kind: 'withdraw', record: r })}>Withdraw</Btn>
                                  {!own && !r.confirmed && !seen.has(r.id) && <span className="text-xs text-gray-600">Open the paper with "Read the paper" in this visit before you confirm it.</span>}
                                  {own && !r.confirmed && <span className="text-xs text-gray-600">You entered this paper, so a second person must confirm it.</span>}
                                </div>
                              )}
                            </div>
                          </Td>
                        </Tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
        )}
      </SectionCard>

      {entering && canManage && (
        <EnterPaper
          today={today}
          onClose={() => setEntering(false)}
          onSaved={() => { setEntering(false); setDone('The paper was saved. A second person now needs to confirm it.'); void list.reload(); }}
        />
      )}

      <DutiesDecision />

      <ReasonDialog
        open={!!act}
        title={act ? ACT_WORDS[act.kind].title : ''}
        confirmLabel={act ? ACT_WORDS[act.kind].confirm : 'Save'}
        label={act ? ACT_WORDS[act.kind].label : 'Reason'}
        min={RISK_REASON.min}
        max={RISK_REASON.max}
        danger={act?.kind === 'withdraw'}
        busy={busy}
        onClose={() => { if (!busy) setAct(null); }}
        onConfirm={(reason) => void send(reason)}
      >
        {act?.kind === 'renew' && (
          <Field label={<>New review day <InfoTip text={`It must come after today and after the current review day, ${formatDay(act.record.review_on)}, and be ${reviewLimit} from today.`} /></>}>
            <TextInput type="date" min={addDays(act.record.review_on > today ? act.record.review_on : today, 1)} max={addDays(today, REVIEW_MAX_DAYS)} value={reviewOn} onChange={(e) => { setReviewOn(e.target.value); setLocalProblem(''); }} />
          </Field>
        )}
        {act?.kind === 'replace' && (
          <Field label={<>The newer paper <InfoTip text="A later paper of the same kind that has not ended." /></>}>
            <SelectInput value={newer} onChange={(e) => { setNewer(e.target.value); setLocalProblem(''); }}>
              <option value="">Choose a paper</option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {`${presetName(c.preset)}, signed ${formatDay(c.signed_on)} by ${c.signatory_name}, ${c.country_list.length} countries`}
                </option>
              ))}
            </SelectInput>
            {candidates.length === 0 && <span className="text-xs text-amber-700">No later paper of this kind is open. Enter the newer paper first.</span>}
          </Field>
        )}
        {act?.kind === 'confirm' && <p>Confirming says you have seen the signed file and the person who entered it is not you. Without a second person the paper does not count.</p>}
        {act?.kind === 'withdraw' && <p>A withdrawn paper stops counting at once and cannot be brought back; enter a new paper instead.</p>}
        {localProblem && <p className="text-amber-700">{localProblem}</p>}
        {failure ? <Refusal error={failure} /> : null}
      </ReasonDialog>
    </div>
  );
};

export default LegalBasis;
