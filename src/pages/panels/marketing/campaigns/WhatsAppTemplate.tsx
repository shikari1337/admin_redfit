import React, { useEffect, useRef, useState } from 'react';
import { FileText, Loader2, Paperclip, Send } from 'lucide-react';
import { uploadAPI } from '../../../../services/api';
import { errText } from '@/lib/v2/messaging';
import { waCampaignV2, type WaTemplate, type WaTestResult } from '@/lib/v2/areas/marketing';
import { Btn } from '@/components/erp';

/**
 * A WhatsApp campaign's template as the customer will see it, and the file it has to carry (lane WA-CAMPAIGN-1).
 *
 * The synced template row holds a placeholder body only, so the old preview showed one grey line for a template
 * that really opens with a video and ends in a button. This reads the template's real shape
 * (`GET /api/v2/marketing/campaigns/whatsapp/templates/{id}`): header, body, footer, buttons. When the header is a
 * video, a picture or a document the campaign must bring that file: it is uploaded to the store's media
 * (`POST /api/v2/commerce/media`) and its link is kept on the campaign as `media_url`. The size and the file kinds
 * come from the server, the same ones it checks before a send.
 */

/** The word a person reads for a header's file. */
export function fileWord(format: string | undefined): string {
  return format === 'video' ? 'video' : format === 'image' ? 'picture' : 'document';
}

/** Whether a campaign with this template and this file can be sent, and the sentence when it cannot. */
export function waBlocker(tpl: WaTemplate | null, mediaUrl: string | null | undefined): string | null {
  if (!tpl) return null;
  if (tpl.problem) return tpl.problem.message;
  if (tpl.header?.needs_file && !String(mediaUrl ?? '').trim()) {
    const w = fileWord(tpl.header.format);
    return `This template opens with a ${w}. Attach the ${w}, then send.`;
  }
  return null;
}

const mb = (bytes: number): string => `${Math.round(bytes / (1024 * 1024))} MB`;

/** `.mp4 or .3gp`, for the hint and the refusal. */
const endingsText = (endings: string[]): string => endings.map((e) => `.${e}`).join(' or ');

/** Why this file cannot be the header, by the server's own limits; null when it can. */
function fileProblem(file: File, header: NonNullable<WaTemplate['header']>): string | null {
  const ending = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  const w = fileWord(header.format);
  if (header.accepted_endings.length > 0 && !header.accepted_endings.includes(ending)) {
    return `WhatsApp takes ${endingsText(header.accepted_endings)} for this ${w}. This file is ${ending ? `.${ending}` : 'of another kind'}.`;
  }
  if (header.max_bytes !== null && file.size > header.max_bytes) {
    return `This ${w} is ${(file.size / (1024 * 1024)).toFixed(1)} MB. WhatsApp takes up to ${mb(header.max_bytes)}.`;
  }
  return null;
}

/** The body with its numbered variable shown as a sample first name. */
const sampleBody = (body: string): string => body.replace(/\{\{\s*1\s*\}\}/g, 'Priya');

/** The file name at the end of a link (a link with a broken percent sign is shown as it is). */
const nameOf = (url: string): string => {
  const last = url.split(/[?#]/)[0].split('/').pop() || url;
  try { return decodeURIComponent(last); } catch { return last; }
};

/** The ending of a link's file name, in lower case. */
const endingOf = (url: string): string => {
  const last = url.split(/[?#]/)[0].split('/').pop() || '';
  return last.includes('.') ? last.split('.').pop()!.toLowerCase() : '';
};

export const WhatsAppTemplate: React.FC<{
  templateId: string | null | undefined;
  mediaUrl: string | null | undefined;
  /** Given when the file can be attached or replaced here; it receives the uploaded file's link. */
  onMediaUrl?: (url: string) => void | Promise<void>;
  /** Told the template each time it is read, so the parent can block a send that would be refused. */
  onTemplate?: (tpl: WaTemplate | null) => void;
  /** Told while a file is uploading, so the parent holds Create, Schedule, Send and the test until it is attached. */
  onBusy?: (busy: boolean) => void;
}> = ({ templateId, mediaUrl, onMediaUrl, onTemplate, onBusy }) => {
  const [tpl, setTpl] = useState<WaTemplate | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The parent's callback may be a new function on every render; the fetch must follow the template id only.
  const told = useRef(onTemplate);
  told.current = onTemplate;
  const toldBusy = useRef(onBusy);
  toldBusy.current = onBusy;
  // The template this card shows now: an upload that ends after the template changed, or after the card
  // closed, is dropped instead of landing on another template or the next campaign.
  const shown = useRef<string | null | undefined>(templateId);
  shown.current = templateId;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; toldBusy.current?.(false); }; }, []);

  useEffect(() => {
    let live = true;
    setTpl(null); setError(null); setUploadError(null);
    told.current?.(null);
    if (!templateId) return () => { live = false; };
    setLoading(true);
    waCampaignV2.template(templateId)
      .then((t) => { if (live) { setTpl(t); told.current?.(t); } })
      .catch((e) => { if (live) setError(errText(e, 'The template could not be read.')); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [templateId]);

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !tpl?.header || !onMediaUrl) return;
    setUploadError(null);
    const why = fileProblem(file, tpl.header);
    if (why) { setUploadError(why); return; }
    const forTemplate = templateId;
    setUploading(true); toldBusy.current?.(true);
    try {
      const res: any = await uploadAPI.uploadSingle(file, 'marketing/campaigns');
      const url = res?.url || res?.data?.url || res?.data?.data?.url;
      if (!url) throw new Error('The upload gave no link back.');
      if (!alive.current || shown.current !== forTemplate) return;
      // The store's upload may store a file under another kind (a picture becomes .webp). What WhatsApp would
      // refuse is not attached.
      const stored = endingOf(String(url));
      const takes = tpl.header.accepted_endings;
      if (takes.length > 0 && !takes.includes(stored)) {
        throw new Error(`The upload stored this ${fileWord(tpl.header.format)} as ${stored ? `.${stored}` : 'another kind'}, which WhatsApp does not take here (${endingsText(takes)}). It was not attached.`);
      }
      await onMediaUrl(String(url));
    } catch (err) {
      if (alive.current) setUploadError(errText(err, 'The file could not be uploaded.'));
    } finally {
      if (alive.current) setUploading(false);
      toldBusy.current?.(false);
    }
  };

  if (!templateId) {
    return (
      <div className="rounded-lg border border-dashed border-gray-200 p-6 text-center text-xs text-gray-400">
        Pick an approved template to see what the customer gets.
      </div>
    );
  }
  if (loading) {
    return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Reading the template from WhatsApp...</p>;
  }
  if (error) {
    return <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  }
  if (!tpl) return null;

  const header = tpl.header;
  const word = fileWord(header?.format);
  const url = String(mediaUrl ?? '').trim();

  return (
    <div className="space-y-2">
      <div className="rounded-lg bg-[#e7f6ec] p-3">
        <div className="max-w-sm overflow-hidden rounded-lg bg-white text-sm leading-relaxed text-gray-800 shadow-sm">
          {header?.needs_file && (
            url ? (
              header.format === 'video' ? (
                <video src={url} controls preload="metadata" className="block max-h-64 w-full bg-black" />
              ) : header.format === 'image' ? (
                <img src={url} alt="" className="block max-h-64 w-full object-cover" />
              ) : (
                <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 border-b border-gray-100 px-3 py-2 text-xs text-gray-700">
                  <FileText className="h-4 w-4" /> {nameOf(url)}
                </a>
              )
            ) : (
              <div className="flex h-28 items-center justify-center border-b border-dashed border-amber-300 bg-amber-50 text-xs font-medium text-amber-800">
                The {word} goes here. None attached yet.
              </div>
            )
          )}
          <div className="px-3 py-2">
            {header?.format === 'text' && header.text && <div className="mb-1 font-semibold text-gray-900">{header.text}</div>}
            <div className="whitespace-pre-wrap">{tpl.body ? sampleBody(tpl.body) : ''}</div>
            {tpl.footer && <div className="mt-1 text-xs text-gray-500">{tpl.footer}</div>}
          </div>
          {tpl.buttons.map((b, i) => (
            <div key={`${b.kind}-${i}`} className="border-t border-gray-100 px-3 py-2 text-center text-sm font-medium text-sky-700" title={b.url ?? undefined}>
              {b.text || b.kind}
            </div>
          ))}
        </div>
        <div className="mt-1 text-[11px] text-gray-600">
          {tpl.name ?? 'WhatsApp template'}
          {tpl.language ? `, language ${tpl.language}` : ''}
          {tpl.category ? `, ${tpl.category.toLowerCase()}` : ''}
          {tpl.status ? `, ${tpl.status.toLowerCase()} at WhatsApp` : ''}
        </div>
      </div>

      {!tpl.known && (
        <p className="text-xs text-gray-500">
          This template was typed by hand, so its header and buttons are not known here. It is sent with the customer's first name as its one value.
        </p>
      )}
      {tpl.known && !tpl.fresh && (
        <p className="text-xs text-amber-700">WhatsApp could not be read just now. This is the copy from the last read.</p>
      )}
      {tpl.problem && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{tpl.problem.message}</p>
      )}

      {header?.needs_file && (
        <div className="rounded-md border border-gray-200 p-3">
          <div className="text-sm font-medium capitalize">{word} for this message</div>
          <p className="mt-0.5 text-xs text-gray-500">
            {header.accepted_endings.length > 0 ? `${endingsText(header.accepted_endings)}` : 'Any document'}
            {header.max_bytes !== null ? `, up to ${mb(header.max_bytes)}` : ''}. Every customer gets this same {word}.
          </p>
          {url && <p className="mt-1 break-all text-xs text-emerald-700">Attached: {nameOf(url)}</p>}
          {onMediaUrl && header.format === 'document' && (
            <p className="mt-2 text-xs text-amber-700">A document cannot be uploaded from this screen yet. Use a template that opens with a video.</p>
          )}
          {onMediaUrl && header.format !== 'document' && (
            <div className="mt-2 flex items-center gap-2">
              <input ref={input} type="file" className="hidden" onChange={pick}
                accept={header.accepted_endings.length > 0 ? header.accepted_endings.map((e) => `.${e}`).join(',') : undefined} />
              <Btn variant="outline" size="sm" disabled={uploading} onClick={() => input.current?.click()}>
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                {uploading ? 'Uploading...' : url ? `Replace the ${word}` : `Attach the ${word}`}
              </Btn>
            </div>
          )}
          {uploadError && <p className="mt-2 text-xs text-red-700">{uploadError}</p>}
        </div>
      )}
    </div>
  );
};

/**
 * One test message of a campaign to a number the staff member types (`POST /campaigns/{id}/test`), so the video
 * is seen on a real phone before the audience gets it. It is billed as one message and changes nothing on the
 * campaign.
 */
export const WhatsAppTestSend: React.FC<{ campaignId: string; disabled?: boolean; disabledWhy?: string | null }> = ({ campaignId, disabled, disabledWhy }) => {
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WaTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setResult(null); setError(null); }, [campaignId]);

  const go = async () => {
    setBusy(true); setResult(null); setError(null);
    try {
      setResult(await waCampaignV2.test(campaignId, to.trim()));
    } catch (e) {
      setError(errText(e, 'The test message was refused.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-md border border-gray-200 p-3">
      <div className="text-sm font-medium">Send a test first</div>
      <p className="mt-0.5 text-xs text-gray-500">
        One message of this campaign to a WhatsApp number you type, billed as one message. Check it on the phone before the audience gets it.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input value={to} onChange={(e) => setTo(e.target.value)} inputMode="tel" placeholder="WhatsApp number with country code"
          className="w-64 rounded-md border border-gray-200 px-2 py-1.5 text-sm focus:ring-2 focus:ring-gray-300" />
        <Btn variant="outline" size="sm" onClick={go} disabled={busy || disabled || to.trim().length < 8}
          title={disabled ? disabledWhy ?? undefined : undefined}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test
        </Btn>
      </div>
      {result?.sent && <p className="mt-2 text-xs text-emerald-700">Sent to {result.contact_masked}. Open WhatsApp on that phone and check it.</p>}
      {result && !result.sent && (
        <p className="mt-2 text-xs text-red-700">Not sent to {result.contact_masked}: {result.error || 'the sender gave no reason'}.</p>
      )}
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  );
};

export default WhatsAppTemplate;
