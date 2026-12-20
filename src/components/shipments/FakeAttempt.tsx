import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Flag, Loader2, Upload } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { errorText, uploadAPI } from '../../services/api';
import { v2call } from '@/lib/v2/http';
import { formatDateTime } from '../../utils/date';
import {
  type Complaint, type ComplaintByHand, type ComplaintList, type ComplaintOutcome, type ComplaintTextPreview, type FakeAttemptBody, type ReattemptOutcome,
  FAKE_TEXT_NOTE, REATTEMPT_IN_ESCALATION_NOTE, complaintChip, complaintListOf, complaintOf, complaintTextOf, fakeAttemptBody,
  proofUrlOk, reportReplyOf,
} from '@/lib/fakeAttempt';
import { kindWords } from './shipmentFacts';

/**
 * Report a fake delivery attempt (lane FAKE-ATTEMPT-1): the calls, the complaint's state as a chip, the button on a
 * failed try, and the dialog a person confirms. The person who confirms approves the complaint; the server writes its
 * words from the try and sends it (or lists it for a person to raise on the courier's panel). Used on the failed
 * delivery queue's rows, the shipment drawer's per-try lines and the Fake attempts list.
 */

const SHIP = '/api/v2/ship';
const fmtTime = (iso: string | null | undefined) => (iso ? formatDateTime(iso, '') : '');

/** The complaint routes (lib/fakeAttempt.ts names each). */
export const fakeAttemptAPI = {
  /**
   * The exact words a report of this try would send (the note is part of them) and how it would be raised, before the
   * person confirms. Null when the server sent no words.
   */
  preview: async (shipmentId: string, attempt: number, note: string): Promise<ComplaintTextPreview | null> => {
    const d = await v2call<any>('GET', `${SHIP}/shipments/${encodeURIComponent(shipmentId)}/ndr/fake-attempt/text`, {
      params: { attempt, ...(note ? { note } : {}) },
    });
    return complaintTextOf(d);
  },
  /**
   * Reports one try as fake; answers the complaint and what became of the re-attempt (its words carry the courier's
   * refusal). The envelope's data keeps both (v2call unwraps only {success, data}).
   */
  report: async (shipmentId: string, body: FakeAttemptBody): Promise<{ complaint: Complaint | null; reattempt: ReattemptOutcome | null }> => {
    const d = await v2call<any>('POST', `${SHIP}/shipments/${encodeURIComponent(shipmentId)}/ndr/fake-attempt`, { data: body });
    return reportReplyOf(d);
  },
  /** Every complaint on one parcel. */
  forShipment: async (shipmentId: string): Promise<Complaint[]> => {
    const d = await v2call<any>('GET', `${SHIP}/shipments/${encodeURIComponent(shipmentId)}/complaints`);
    return complaintListOf(d).items;
  },
  /** The store's complaints by filter and carrier. */
  list: async (params: { status: string; carrier?: string; page: number; limit: number }): Promise<ComplaintList> => {
    const d = await v2call<any>('GET', `${SHIP}/ndr/complaints`, {
      params: { status: params.status, page: params.page, limit: params.limit, ...(params.carrier ? { carrier: params.carrier } : {}) },
    });
    return complaintListOf(d);
  },
  /** A person raised it on the courier's panel. */
  raised: async (cid: string, body: { courierRef?: string; note?: string }): Promise<Complaint | null> => {
    const d = await v2call<any>('POST', `${SHIP}/ndr/complaints/${encodeURIComponent(cid)}/raised`, { data: body });
    return complaintOf(d?.complaint ?? d);
  },
  /** Closes it with what the courier came to. */
  close: async (cid: string, body: { outcome: ComplaintOutcome; note?: string }): Promise<Complaint | null> => {
    const d = await v2call<any>('POST', `${SHIP}/ndr/complaints/${encodeURIComponent(cid)}/close`, { data: body });
    return complaintOf(d?.complaint ?? d);
  },
};

/** Copies words to the clipboard; false when the browser refused (the words stay on screen to select by hand). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A complaint's state as a small chip. */
export const ComplaintChip: React.FC<{
  complaint: { status: string; courierRef?: string | null; outcome?: string | null; via?: string | null };
  className?: string;
}> = ({ complaint, className }) => {
  const c = complaintChip(complaint);
  return <Badge variant={c.tone} title={c.title || undefined} className={className}>{c.label}</Badge>;
};

/** The button on a failed try; stronger when the try looks fake. */
export const ReportFakeButton: React.FC<{ onClick: () => void; suggested?: boolean; className?: string }> = ({ onClick, suggested, className }) => (
  <Button
    type="button"
    variant="outline"
    size="sm"
    onClick={onClick}
    title="The courier marked this try failed without really trying: raise a complaint with the courier"
    className={`h-7 gap-1 px-2 text-xs ${suggested ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100' : 'text-slate-700'} ${className ?? ''}`}
  >
    <Flag className="h-3.5 w-3.5" aria-hidden />
    Report fake attempt
  </Button>
);

/** A Copy button that says Copied for a moment. */
export const CopyButton: React.FC<{ text: string; label?: string; className?: string }> = ({ text, label = 'Copy', className }) => {
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle');
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={`h-7 gap-1 px-2 text-xs ${className ?? ''}`}
      onClick={async () => {
        const ok = await copyText(text);
        setState(ok ? 'copied' : 'refused');
        setTimeout(() => setState('idle'), 1500);
      }}
    >
      <Copy className="h-3.5 w-3.5" aria-hidden />
      {state === 'copied' ? 'Copied' : state === 'refused' ? 'Select and copy by hand' : label}
    </Button>
  );
};

/** One failed try to report. */
export interface FakeTarget {
  shipmentId: string;
  /** The shipment number, for the dialog's heading. */
  label: string | null;
  awb: string | null;
  /** The try's number, as the parcel's failed delivery history numbers it (the queue's `attempt`, never its count). */
  attempt: number;
  tryAt: string | null;
  /** The courier's words for the try. */
  reason: string | null;
  kind: string | null;
  courierNoTry: boolean;
  /** A Growcord Ship parcel: Growcord Ship raises it on its own courier account. */
  viaGrowcordShip: boolean;
  /** What the buyer answered, in words, when known. */
  buyerAnswer?: string | null;
}

/** The steps and the panel link for raising it on the courier's own panel (from the server's carrier catalogue). */
const ByHandSteps: React.FC<{ byHand: ComplaintByHand }> = ({ byHand }) => (
  <>
    {byHand.steps.length > 0 && (
      <ol className="list-decimal space-y-0.5 pl-4 text-slate-800">
        {byHand.steps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
    )}
    {byHand.panelUrl && (
      <a href={byHand.panelUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline">
        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        Open the courier's panel
      </a>
    )}
  </>
);

/** The complaint's words, the courier's panel and its steps, or that Growcord Ship raises it. */
export const ComplaintHandBox: React.FC<{ complaint: Complaint }> = ({ complaint: c }) => {
  if (c.via === 'growcord_ship') {
    return c.status === 'needs_hand' || c.status === 'failed'
      ? <p className="text-xs text-muted-foreground">Growcord Ship is raising it with the courier on its own account. Nothing to do here.</p>
      : null;
  }
  if (!c.text && !c.byHand) return null;
  return (
    <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50/60 p-3 text-xs">
      {c.text && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-amber-950">The complaint</span>
            <CopyButton text={c.text} />
          </div>
          <p className="mt-1 whitespace-pre-line break-words rounded border bg-white p-2 text-slate-800">{c.text}</p>
        </div>
      )}
      {c.byHand && <ByHandSteps byHand={c.byHand} />}
    </div>
  );
};

interface FakeAttemptDialogProps {
  /** The try picked; null when closed. */
  target: FakeTarget | null;
  onClose: () => void;
  /** Called after the server took the report, so the screen behind can read again. */
  onDone?: (complaint: Complaint | null) => void;
}

/** How long the note rests before its words are read again. */
const PREVIEW_PAUSE_MS = 500;

/**
 * The report: the try, the courier's words, the exact complaint words read from the server (again, after a short pause,
 * when the note changes, since the note is part of them), a note, the re-attempt box (ticked; replaced by a line when the
 * complaint itself asks for another try), an optional proof image and Confirm. Confirm waits until the words on screen
 * are the ones for the note typed. The server's refusals (409: already reported; 400: no such try, or the parcel is
 * delivered, returned, cancelled or on its way back) show as they come.
 */
export const FakeAttemptDialog: React.FC<FakeAttemptDialogProps> = ({ target, onClose, onDone }) => {
  const [note, setNote] = useState('');
  const [reattempt, setReattempt] = useState(true);
  const [proofUrl, setProofUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ complaint: Complaint | null; reattempt: ReattemptOutcome | null } | null>(null);
  // The words read from the server, and the note (trimmed) they were written with.
  const [preview, setPreview] = useState<ComplaintTextPreview | null>(null);
  const [previewFor, setPreviewFor] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewReads, setPreviewReads] = useState(0);
  const previewSeq = useRef(0);

  // A fresh form for every try.
  useEffect(() => {
    if (!target) return;
    setNote(''); setReattempt(true); setProofUrl(''); setUploading(false); setUploadError(null);
    setSubmitting(false); setError(null); setDone(null);
    setPreview(null); setPreviewFor(null); setPreviewError(null);
  }, [target]);

  // The words, read when the dialog opens and again after the note rests (the note is part of them).
  const wanted = note.trim();
  useEffect(() => {
    if (!target || done) return;
    const mine = ++previewSeq.current;
    setPreviewLoading(true);
    const timer = setTimeout(async () => {
      try {
        const p = await fakeAttemptAPI.preview(target.shipmentId, target.attempt, wanted);
        if (mine !== previewSeq.current) return;
        if (!p) throw new Error('The server gave no complaint words for this try.');
        setPreview(p); setPreviewFor(wanted); setPreviewError(null);
      } catch (e) {
        if (mine !== previewSeq.current) return;
        setPreviewError(errorText(e, 'The complaint words could not be read.'));
      } finally {
        if (mine === previewSeq.current) setPreviewLoading(false);
      }
    }, previewFor === null ? 0 : PREVIEW_PAUSE_MS);
    return () => clearTimeout(timer);
    // previewFor only picks the pause; reading again when it changes would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, wanted, previewReads, done]);

  const inEscalation = preview?.reattemptInEscalation === true;
  // Confirm only once the words on screen are the ones for the note typed.
  const wordsReady = !!preview && previewFor === wanted && !previewLoading && !previewError;

  // The proof goes up through the media upload every image field uses (POST /upload, the store's media).
  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true); setUploadError(null);
    try {
      const res: any = await uploadAPI.uploadSingle(file, 'shipments/proof');
      const url = res?.url || res?.data?.url || res?.data?.data?.url;
      if (!url) throw new Error('The upload gave no link back.');
      setProofUrl(String(url));
    } catch (err) {
      setUploadError(`${errorText(err, 'The image could not be uploaded.')} You can paste a link to the image instead.`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const submit = async () => {
    if (!target || !wordsReady) return;
    if (proofUrl.trim() && !proofUrlOk(proofUrl)) { setError('The proof link must start with http:// or https://.'); return; }
    setSubmitting(true); setError(null);
    try {
      // Where the complaint itself asks for another try, no separate re-attempt is sent.
      const reply = await fakeAttemptAPI.report(target.shipmentId, fakeAttemptBody(target.attempt, reattempt && !inEscalation, note, proofUrl));
      setDone(reply);
      onDone?.(reply.complaint);
    } catch (e) {
      setError(errorText(e, 'The fake attempt could not be reported.'));
    } finally {
      setSubmitting(false);
    }
  };

  const t = target;
  const c = done?.complaint ?? null;
  const rx = done?.reattempt ?? null;
  const showKind = !!(t && t.kind && !(t.courierNoTry && t.kind === 'not_attempted'));

  return (
    <Dialog open={!!t} onOpenChange={(open) => { if (!open && !submitting && !uploading) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[520px]">
        {t && (
          <>
            <DialogHeader>
              <DialogTitle>Report a fake delivery attempt</DialogTitle>
              <DialogDescription>
                {[t.label, t.awb ? `AWB ${t.awb}` : null].filter(Boolean).join(', ')}
              </DialogDescription>
            </DialogHeader>

            {done ? (
              <div className="grid gap-3 text-sm">
                <div className="flex items-start gap-2 rounded-md border border-green-200 bg-green-50 px-3 py-3 text-green-900" role="status">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <div className="space-y-1">
                    <p className="font-medium">Fake attempt reported for attempt {t.attempt}</p>
                    {c && <ComplaintChip complaint={c} />}
                    <p className="text-xs">
                      {t.viaGrowcordShip || preview?.via === 'growcord_ship'
                        ? 'Growcord Ship raises it with the courier. Follow it under Failed Delivery, Fake attempts.'
                        : preview?.byHand
                          ? 'This courier takes complaints on its own panel only: it waits under Failed Delivery, Fake attempts, with the words and the steps, for you to raise it there.'
                          : 'It goes to the courier shortly. Follow it under Failed Delivery, Fake attempts.'}
                    </p>
                    {rx && (rx.ok || rx.inEscalation) && rx.message && <p className="text-xs">{rx.message}</p>}
                  </div>
                </div>
                {/* The courier's own words when it did not take the re-attempt (the server carries them in reattempt.message). */}
                {rx && !rx.ok && !rx.inEscalation && (
                  <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>
                      {rx.message || 'The re-attempt was not asked.'} Answer the failed delivery with Re-attempt, or call the courier.
                    </span>
                  </div>
                )}
                {c && <ComplaintHandBox complaint={c} />}
              </div>
            ) : (
              <div className="grid gap-3 py-1 text-sm">
                <div className="space-y-0.5 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  <p>
                    <span className="font-medium">Attempt {t.attempt}</span>
                    {fmtTime(t.tryAt) ? <span className="text-muted-foreground">, {fmtTime(t.tryAt)}</span> : null}
                  </p>
                  <p><span className="text-muted-foreground">Courier says: </span>{t.reason || 'No reason given'}</p>
                  {showKind && <p><span className="text-muted-foreground">Kind: </span>{kindWords(t.kind)}</p>}
                  {t.courierNoTry && (
                    <p className="flex items-center gap-1.5 font-medium text-amber-800">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                      Courier did not try
                    </p>
                  )}
                  {t.buyerAnswer && <p><span className="text-muted-foreground">Buyer answered: </span>{t.buyerAnswer}</p>}
                </div>

                {/* The exact words the courier gets, read from the server (review 1: seen before Confirm). */}
                <div className="grid gap-1.5">
                  <p className="text-xs font-medium text-slate-800">The complaint the courier gets</p>
                  <p className="text-xs text-muted-foreground">{FAKE_TEXT_NOTE}</p>
                  {preview ? (
                    <p className={`whitespace-pre-line break-words rounded border bg-white p-2 text-xs text-slate-800 ${previewFor !== wanted || previewLoading ? 'opacity-60' : ''}`}>
                      {preview.text}
                    </p>
                  ) : previewLoading ? (
                    <p className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Reading the complaint words...
                    </p>
                  ) : null}
                  {preview && (previewLoading || previewFor !== wanted) && !previewError && (
                    <p className="text-xs text-muted-foreground">Updating the words with your note...</p>
                  )}
                  {previewError && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-red-700" role="alert">
                      <span>{previewError}</span>
                      <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setPreviewReads((n) => n + 1)}>
                        Try again
                      </Button>
                    </div>
                  )}
                  {preview && preview.via === 'own' && preview.byHand && (
                    <div className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50/60 p-2 text-xs">
                      <p className="font-medium text-amber-950">
                        This courier takes complaints on its own panel only. After you confirm, it waits under Fake attempts for you to raise it there:
                      </p>
                      <ByHandSteps byHand={preview.byHand} />
                    </div>
                  )}
                  {preview && preview.via === 'growcord_ship' && (
                    <p className="text-xs text-muted-foreground">By confirming, you authorise GrowShip to raise this ticket with the courier. If configured, the report may be sent by email. Track updates in the shipment details.</p>
                  )}
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="fake-note">What happened</Label>
                  <Textarea
                    id="fake-note"
                    rows={3}
                    maxLength={1000}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Optional, for example: the buyer was home all day and got no call"
                  />
                </div>

                {/* Where the complaint itself asks the courier to deliver again, there is no separate re-attempt to ask. */}
                {preview && (inEscalation ? (
                  <p className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-700">{REATTEMPT_IN_ESCALATION_NOTE}</p>
                ) : (
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={reattempt} onChange={(e) => setReattempt(e.target.checked)} />
                    <span>
                      Also ask a re-attempt
                      <span className="block text-xs text-muted-foreground">The courier is asked to try delivering again, as the Re-attempt answer does.</span>
                    </span>
                  </label>
                ))}

                <div className="grid gap-1.5">
                  <Label htmlFor="fake-proof">Proof image</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-gray-300 bg-white px-2 text-xs font-medium text-gray-700 hover:bg-gray-50 ${uploading || submitting ? 'pointer-events-none opacity-50' : ''}`}>
                      <input type="file" accept="image/*" className="hidden" onChange={upload} disabled={uploading || submitting} />
                      {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Upload className="h-3.5 w-3.5" aria-hidden />}
                      {uploading ? 'Uploading...' : 'Upload'}
                    </label>
                    <Input
                      id="fake-proof"
                      value={proofUrl}
                      onChange={(e) => setProofUrl(e.target.value)}
                      placeholder="Or paste a link to the image"
                      autoComplete="off"
                      className="h-8 min-w-0 flex-1 text-xs"
                    />
                  </div>
                  {proofUrlOk(proofUrl) && (
                    <img src={proofUrl.trim()} alt="Proof" className="h-20 w-auto max-w-full self-start rounded border object-contain" />
                  )}
                  <p className="text-xs text-muted-foreground">Optional: a call log or a photo that shows nobody came. Sent with the complaint where the courier takes one.</p>
                  {uploadError && <p className="text-xs text-amber-700">{uploadError}</p>}
                </div>

                {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
              </div>
            )}

            <DialogFooter>
              {done ? (
                <Button type="button" onClick={onClose}>Close</Button>
              ) : (
                <>
                  <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>Cancel</Button>
                  <Button
                    type="button"
                    onClick={submit}
                    disabled={submitting || uploading || !wordsReady}
                    title={wordsReady ? undefined : 'Wait for the complaint words to show'}
                  >
                    {submitting ? 'Reporting...' : 'Confirm'}
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default FakeAttemptDialog;
