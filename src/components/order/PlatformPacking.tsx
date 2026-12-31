import { useEffect, useRef, useState } from 'react';
import { ordersAPI, type ChannelDetails, type TypedCourier } from '@/services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { localeDateTime } from '../../utils/date';
import Modal from './Modal';
import CourierSelect from '../shipments/CourierSelect';

type Ask = ChannelDetails['asks'][number];
type Props = { order: any; manage: boolean; refresh: () => Promise<void> };

const errText = (e: any, fallback: string): string => e?.response?.data?.message || e?.message || fallback;

function pdfBody(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read this file.'));
    reader.readAsDataURL(file);
  });
}

const awbQuestion = (hasManifest?: boolean) =>
  `Changing the tracking number removes ${hasManifest ? 'the attached manifest and ' : ''}the label scan. The warehouse will have to scan the label again.`;

const goodPdf = (file: File) => file.size <= 5 * 1024 * 1024 && file.name.toLowerCase().endsWith('.pdf');
const channelName = (order: any) => order.channelLabel || order.channel_label || order.salesChannel || order.sales_channel;
const cancelRequested = (order: any) => order.cancellationRequested || order.cancellation_requested;

/** Asked before something stored is replaced. */
function ReplaceDialog({ question, title = 'Replace file', keep = 'Keep the current file', replace = 'Replace', onCancel, onReplace }: {
  question: string; title?: string; keep?: string; replace?: string; onCancel: () => void; onReplace: () => void;
}) {
  return (
    <Modal isOpen={!!question} onClose={onCancel} title={title} footer={
      <>
        <Button variant="outline" onClick={onCancel}>{keep}</Button>
        <Button onClick={onReplace}>{replace}</Button>
      </>
    }>
      <p className="text-sm">{question}</p>
    </Modal>
  );
}

const replaceQuestion = (role: string | null | undefined, label: string, hasManifest = true) =>
  role === 'label' ? `Replace this label?${hasManifest ? ' The manifest will need to be attached again.' : ''}`
    : role === 'manifest' ? 'Replace the attached manifest?'
      : `Replace the attached ${label}?`;

/**
 * The marketplace shipping card of an order (CHANNEL-STEPS-31DEC): drawn from what the order's channel asks. A backend
 * without that answer (404, or no `asks`) keeps the card with the four fixed fields.
 */
export default function PlatformPacking({ order, manage, refresh }: Props) {
  const [details, setDetails] = useState<ChannelDetails | null>(null);
  const [old, setOld] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [refused, setRefused] = useState(false);
  const asked = useRef(0);

  const load = async () => {
    const turn = ++asked.current;
    setLoadError('');
    setRefused(false);
    try {
      const d = await ordersAPI.channelDetails(order.id);
      if (turn !== asked.current) return;
      if (Array.isArray(d?.asks)) { setDetails(d); setOld(false); }
      else setOld(true);
    } catch (e: any) {
      if (turn !== asked.current) return;
      const status = e?.response?.status;
      // This backend answers `wms.not_found` for an order of a channel the person may not see; any other 404 is a
      // backend without the route, which keeps the old card.
      const hidden = status === 404 && e?.response?.data?.code === 'wms.not_found';
      if (status === 404 && !hidden) setOld(true);
      else if (status === 403 || hidden) { setDetails(null); setRefused(true); }
      else setLoadError(errText(e, 'Could not load the shipping details.'));
    }
  };
  useEffect(() => { void load(); }, [order.id, order.orderStatus, cancelRequested(order)]);

  // A save answers the fresh view: show that, and drop any read still on its way.
  const saved = async (d: ChannelDetails | undefined) => {
    if (!Array.isArray(d?.asks)) return load();
    asked.current++;
    setLoadError('');
    setDetails(d);
  };

  if (old) return <FixedFields order={order} manage={manage} refresh={refresh} />;
  if (refused) {
    const awb = order.platformAwb || order.platform_awb;
    const carrier = order.platformCarrier || order.platform_carrier;
    return (
      <section className="rounded-lg border bg-card p-4 space-y-2 text-sm" aria-label="Marketplace packing">
        <h3 className="font-semibold">{channelName(order)} shipping details</h3>
        {awb && <p>{carrier ? `Carrier ${carrier}, tracking ` : 'Tracking '}<strong>{awb}</strong></p>}
        <p>These details cannot be changed from this login.</p>
      </section>
    );
  }
  if (!details) {
    return (
      <section className="rounded-lg border bg-card p-4 text-sm" aria-label="Marketplace packing">
        {loadError ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="text-destructive">{loadError}</p>
            <Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>
          </div>
        ) : <p role="status">Loading shipping details…</p>}
      </section>
    );
  }
  return <AskedDetails order={order} details={details} loadError={loadError} onSaved={saved} refresh={refresh} />;
}

const yesNo = (v: string) => (/^(true|yes)$/i.test(v) ? 'yes' : /^(false|no)$/i.test(v) ? 'no' : v);

function shownValue(ask: Ask) {
  if (!ask.answered) return '';
  if (ask.kind === 'file') return 'Attached';
  if (ask.kind === 'yes_no') return yesNo(ask.value ?? '') === 'yes' ? 'Yes' : 'No';
  return ask.value ?? '';
}

function answeredBy(ask: Ask) {
  return [ask.by_name, ask.at ? localeDateTime(ask.at) : ''].filter(Boolean).join(', ');
}

/** Prints a held file through the route the server names for it. */
function PrintFile({ ask }: { ask: Ask }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!ask.print_path) return null;
  const print = async () => {
    setBusy(true);
    setError('');
    setError((await ordersAPI.printChannelFile(ask.print_path as string)) ?? '');
    setBusy(false);
  };
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void print()} aria-label={`Print ${ask.label}`}>Print</Button>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </>
  );
}

function ReadOnly({ ask }: { ask: Ask }) {
  const who = answeredBy(ask);
  return (
    <div>
      <p className="text-muted-foreground">{ask.label}{ask.required && ' (required)'}</p>
      <p className="break-words font-medium">{shownValue(ask) || 'Not yet'}</p>
      {ask.answered && who && <p className="text-xs text-muted-foreground">{who}</p>}
      <PrintFile ask={ask} />
    </div>
  );
}

function AskedDetails({ order, details, loadError, onSaved, refresh }: {
  order: any; details: ChannelDetails; loadError: string;
  onSaved: (d: ChannelDetails | undefined) => Promise<void>; refresh: () => Promise<void>;
}) {
  // What is typed and not yet saved, and the server's refusal, each by the ask's key.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [couriers, setCouriers] = useState<Record<string, TypedCourier>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<{ question: string; title?: string; keep?: string; replace?: string; go: () => void } | null>(null);

  const channel = details.channel?.label || channelName(order);
  const cancellation = cancelRequested(order);
  const editable = !cancellation && !!details.confirmed && ['confirmed', 'processing'].includes(order.orderStatus);
  const confirmAsks = details.asks.filter((a) => a.step === 'confirm');
  const floorAsks = details.asks.filter((a) => a.step !== 'confirm');
  // Each missing label with who answers it, when the server says so.
  const missing = (details.missing ?? []).map((label) => {
    const who = details.asks.find((a) => a.label === label && !a.answered)?.step_words;
    return who ? `${label} (${who})` : label;
  });
  const hasManifestAsk = details.asks.some((a) => a.role === 'manifest');

  const fail = (key: string, words: string) => setErrors((e) => ({ ...e, [key]: words }));

  async function save(ask: Ask, body: () => Promise<{ value?: string | number | boolean | TypedCourier; pdf_base64?: string }>) {
    setBusy(ask.key);
    setMessage('');
    fail(ask.key, '');
    try {
      await onSaved(await ordersAPI.saveChannelDetail(order.id, { key: ask.key, ...(await body()) }));
      setDrafts(({ [ask.key]: _saved, ...rest }) => rest);
      setCouriers(({ [ask.key]: _saved, ...rest }) => rest);
      setMessage(`${ask.label} saved.`);
      await refresh();
    } catch (e: any) {
      fail(ask.key, errText(e, 'Could not save. Check the order and try again.'));
    } finally {
      setBusy('');
    }
  }

  const attach = (ask: Ask, file: File) => void save(ask, async () => ({ pdf_base64: await pdfBody(file) }));

  function choose(ask: Ask, file: File) {
    setMessage('');
    fail(ask.key, '');
    if (!goodPdf(file)) { fail(ask.key, 'Choose a PDF up to 5 MB.'); return; }
    if (ask.answered) setPending({ question: replaceQuestion(ask.role, ask.label, hasManifestAsk), go: () => attach(ask, file) });
    else attach(ask, file);
  }

  function field(ask: Ask) {
    const id = `channel-ask-${ask.key}`;
    const saved = ask.kind === 'yes_no' ? yesNo(ask.value ?? '') : ask.value ?? '';
    const draft = drafts[ask.key] ?? saved;
    const type = (v: string) => setDrafts((d) => ({ ...d, [ask.key]: v }));
    const who = ask.answered ? answeredBy(ask) : '';
    const choices = ask.kind === 'yes_no' ? [['yes', 'Yes'], ['no', 'No']] : (ask.options ?? []).map((o) => [o, o]);
    const submit = () => {
      const text = draft.trim();
      if (!text || text === saved || busy) return;
      if (ask.kind === 'number' && !Number.isFinite(Number(text))) { fail(ask.key, 'Enter a number.'); return; }
      const go = () => void save(ask, async () => ({
        value: ask.kind === 'number' ? Number(text) : ask.kind === 'yes_no' ? text === 'yes' : text,
      }));
      // The server takes back the manifest and the label scan with the old number.
      if (ask.role === 'awb' && ask.answered && (details.has_manifest || details.scanned)) {
        setPending({ question: awbQuestion(details.has_manifest), title: 'Change tracking number', keep: 'Keep the current number', replace: 'Change number', go });
      } else go();
    };
    if (ask.kind === 'courier') {
      const held = { name: ask.value ?? '', code: ask.code || null };
      const picked = couriers[ask.key] ?? held;
      const same = picked.name.trim() === held.name && picked.code === held.code;
      return (
        <form key={ask.key} className="space-y-1" onSubmit={(e) => {
          e.preventDefault();
          if (picked.name.trim() && !same && !busy) void save(ask, async () => ({ value: { name: picked.name.trim(), code: picked.code } }));
        }}>
          <label htmlFor={id} className="font-medium">{ask.label}{ask.required && <span className="font-normal text-muted-foreground"> (required)</span>}</label>
          {ask.hint && <p className="text-xs text-muted-foreground">{ask.hint}</p>}
          <CourierSelect id={id} value={picked} disabled={!!busy} onChange={(v) => setCouriers((c) => ({ ...c, [ask.key]: v }))} />
          <Button type="submit" variant="outline" disabled={!!busy || !picked.name.trim() || same}>{busy === ask.key ? 'Saving…' : 'Save'}</Button>
          {who && <p className="text-xs text-muted-foreground">{who}</p>}
          {errors[ask.key] && <p role="alert" className="text-destructive">{errors[ask.key]}</p>}
        </form>
      );
    }
    return (
      <form key={ask.key} className="space-y-1" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label htmlFor={id} className="font-medium">{ask.label}{ask.required && <span className="font-normal text-muted-foreground"> (required)</span>}</label>
        {ask.hint && <p className="text-xs text-muted-foreground">{ask.hint}</p>}
        {ask.kind === 'file' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <label className="cursor-pointer focus-within:ring-2 has-[:disabled]:opacity-50">
                {ask.answered ? 'Replace PDF' : 'Attach PDF'}
                <input id={id} type="file" className="sr-only" accept="application/pdf,.pdf" disabled={!!busy}
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (file) choose(ask, file);
                  }} />
              </label>
            </Button>
            <span>{ask.answered ? 'Attached' : 'Not yet'}</span>
            <PrintFile ask={ask} />
          </div>
        ) : (
          <div className="flex gap-2">
            {ask.kind === 'choice' || ask.kind === 'yes_no' ? (
              <Select value={draft} onValueChange={type} disabled={!!busy}>
                <SelectTrigger id={id}><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  {choices.map(([value, words]) => <SelectItem key={value} value={value}>{words}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <Input id={id} type={ask.kind === 'number' ? 'number' : ask.kind === 'date' ? 'date' : 'text'}
                step={ask.kind === 'number' ? 'any' : undefined} maxLength={ask.role === 'awb' ? 80 : 120}
                value={draft} disabled={!!busy} onChange={(e) => type(e.target.value)} />
            )}
            <Button type="submit" variant="outline" disabled={!!busy || !draft.trim() || draft.trim() === saved}>
              {busy === ask.key ? 'Saving…' : 'Save'}
            </Button>
          </div>
        )}
        {who && <p className="text-xs text-muted-foreground">{who}</p>}
        {errors[ask.key] && <p role="alert" className="text-destructive">{errors[ask.key]}</p>}
      </form>
    );
  }

  return (
    <section className="rounded-lg border bg-card p-4 space-y-3 text-sm" aria-label="Marketplace packing">
      <h3 className="font-semibold">{channel} shipping details</h3>
      {details.note && <p className="whitespace-pre-line break-words">{details.note}</p>}
      {cancellation ? <p>Resolve the cancellation request before shipping.</p>
        : !details.confirmed && ['pending', 'on_hold'].includes(order.orderStatus) &&
          <p>Check the marketplace order is still open. Confirm it here to check stock before entering shipping details.</p>}
      {!details.asks.length && <p className="text-muted-foreground">No details are asked for this order.</p>}
      {confirmAsks.length > 0 && (
        <div className="grid items-start gap-3 sm:grid-cols-2">
          {confirmAsks.map((a) => (editable && a.yours ? field(a) : <ReadOnly key={a.key} ask={a} />))}
        </div>
      )}
      {editable && confirmAsks.some((a) => !a.yours) && <p className="text-muted-foreground">Shipping staff enter these details.</p>}
      {floorAsks.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <h4 className="font-medium">Asked in the warehouse</h4>
          <div className="grid items-start gap-3 sm:grid-cols-2">
            {floorAsks.map((a) => (editable && a.yours ? field(a) : <ReadOnly key={a.key} ask={a} />))}
          </div>
        </div>
      )}
      {missing.length > 0 && <p><span className="font-medium">Still needed:</span> {missing.join(', ')}</p>}
      {loadError && <p role="alert" className="text-destructive">{loadError}</p>}
      <p role="status">{message}</p>
      <ReplaceDialog
        question={pending?.question ?? ''}
        title={pending?.title}
        keep={pending?.keep}
        replace={pending?.replace}
        onCancel={() => setPending(null)}
        onReplace={() => { pending?.go(); setPending(null); }}
      />
    </section>
  );
}

/** The card as it was before the channel's own list of details: carrier, AWB, label PDF, manifest PDF. */
function FixedFields({ order, manage, refresh }: Props) {
  const channel = channelName(order);
  const saved = order.platformAwb || order.platform_awb;
  const savedCarrier = order.platformCarrier || order.platform_carrier;
  const manifest = order.platformManifest || order.platform_manifest;
  const cancellation = cancelRequested(order);
  const confirmed = !cancellation && (order.platformConfirmed || order.platform_confirmed)
    && ['confirmed', 'processing'].includes(order.orderStatus);
  const [awb, setAwb] = useState(saved || '');
  const [carrier, setCarrier] = useState(savedCarrier || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<{ kind: 'label' | 'manifest'; file: File } | null>(null);
  const changed = saved && (saved !== awb.trim() || savedCarrier !== carrier.trim());

  function choose(kind: 'label' | 'manifest', file: File) {
    setMessage('');
    setError('');
    if (!goodPdf(file)) {
      setError('Choose a PDF up to 5 MB.');
      return;
    }
    if (kind === 'label' ? saved : manifest) setPending({ kind, file });
    else void attach(kind, file);
  }

  async function attach(kind: 'label' | 'manifest', file: File) {
    setBusy(true);
    try {
      await ordersAPI.platformFile(order.id, {
        kind, awb: awb.trim(), carrier: carrier.trim(), pdf_base64: await pdfBody(file),
      });
      await refresh();
      setMessage(kind === 'label' ? 'Label available at the packing bench.' : 'Manifest available at the packing bench.');
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'Upload failed. Check the order and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border bg-card p-4 space-y-3 text-sm" aria-label="Marketplace packing">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{channel} shipping documents</h3>
        <span className="text-muted-foreground">{!saved ? 'Label pending' : !manifest ? 'Manifest pending' : 'Files attached'}</span>
      </div>
      {saved && <p>{savedCarrier ? `Carrier ${savedCarrier}, tracking ` : 'Tracking '}<strong>{saved}</strong></p>}
      {cancellation ? <p>Resolve the cancellation request before shipping.</p> : !confirmed ? (
        ['pending', 'on_hold'].includes(order.orderStatus) &&
          <p>Check the marketplace order is still open. Confirm it here to check stock before requesting a label.</p>
      ) : manage ? (
        <>
          <p className="text-muted-foreground">Generate the label on {channel}. Enter the carrier and tracking barcode from that label, then attach the original PDFs. WMS can pack while waiting for the manifest.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Carrier<Input value={carrier} onChange={e => setCarrier(e.target.value)} disabled={busy} maxLength={100} /></label>
            <label>Tracking number (AWB)<Input value={awb} onChange={e => setAwb(e.target.value)} disabled={busy} maxLength={80} /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            {(['label', 'manifest'] as const).map(kind => (
              <Button asChild variant="outline" key={kind}>
                <label className="cursor-pointer focus-within:ring-2 has-[:disabled]:opacity-50">
                  {(kind === 'label' ? saved : manifest) ? 'Replace' : 'Attach'} {kind} PDF
                  <input type="file" className="sr-only" accept="application/pdf,.pdf"
                    disabled={busy || !awb.trim() || !carrier.trim() || (kind === 'manifest' && (!saved || !!changed))}
                    onChange={e => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (file) choose(kind, file);
                    }} />
                </label>
              </Button>
            ))}
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <p role="status">{busy ? 'Uploading…' : message}</p>
        </>
      ) : <p>Shipping staff attach the marketplace PDFs here for WMS.</p>}
      <ReplaceDialog
        question={pending ? replaceQuestion(pending.kind, pending.kind) : ''}
        onCancel={() => setPending(null)}
        onReplace={() => { if (pending) void attach(pending.kind, pending.file); setPending(null); }}
      />
    </section>
  );
}
