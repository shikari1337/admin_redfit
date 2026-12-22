import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { api } from '../../services/api';
import { payload } from '@/lib/unwrap';
import { formatDayShort } from '../../utils/date';
import { AttachmentPanel, Field, FilterBar, TextInput } from '../../components/erp';

/**
 * WEIGHT-CLAIM-1 (R4): a store claims a Growcord Ship weight charge only where Growcord Ship can claim it from the
 * courier, and the claim asks exactly what the courier asks: the weight in grams, the box in cm and at least one
 * photo of the packed parcel, with the store's reason (CONTRACT 3, 4, 7).
 *
 * The photo is a private file on the shipment, uploaded through the shared AttachmentPanel (entityType "shipment").
 * AttachmentPanel keeps its rows to itself, so this file reads the same list route to know which photos go with
 * the claim, and reads it again whenever the panel's list changes on screen.
 */

/** The claim block the server puts on every Growcord Ship weight charge (CONTRACT 3). */
export interface ClaimBlock {
  can_claim?: boolean | null;
  reason?: string | null;
  claim_by?: string | null;
  needs?: string[] | null;
}

/** The claim block of a dispute, or null when the server sent none (a backend older than WEIGHT-CLAIM-1). */
export const claimOf = (d: { claim?: ClaimBlock | null } | null | undefined): ClaimBlock | null =>
  d && d.claim && typeof d.claim === 'object' ? d.claim : null;

/** "Claim by 29 Dec", or '' when the server gave no usable date. */
export const claimByText = (c: ClaimBlock | null | undefined): string => {
  const day = c?.claim_by ? formatDayShort(c.claim_by, '') : '';
  return day ? `Claim by ${day}` : '';
};

/** The words shown when a charge cannot be claimed: the server's own reason. */
export const noClaimText = (c: ClaimBlock | null | undefined): string =>
  (c?.reason ?? '').trim() || 'This charge cannot be claimed from the courier.';

export interface ClaimDraft { weightG: string; lengthCm: string; breadthCm: string; heightCm: string }
export const blankClaim = (): ClaimDraft => ({ weightG: '', lengthCm: '', breadthCm: '', heightCm: '' });

/** The place under which a refusal is shown. `status` is the claim as a whole. */
export type ClaimField = 'weight' | 'length' | 'breadth' | 'height' | 'photo' | 'reason' | 'status';
export type ClaimErrors = Partial<Record<ClaimField, string>>;

const positive = (s: string) => { const n = Number(s); return Number.isFinite(n) && n > 0; };
const wholeGrams = (s: string) => { const n = Number(s); return Number.isInteger(n) && n > 0; };

/** The first thing the claim still needs, with the words to show under it; null when it is complete. */
export function claimMissing(
  d: ClaimDraft, reason: string, photoCount: number, photoLink: string,
): { field: ClaimField; message: string } | null {
  if (!wholeGrams(d.weightG)) return { field: 'weight', message: 'Enter the weight on your scale in whole grams.' };
  if (!positive(d.lengthCm)) return { field: 'length', message: 'Enter the box length in cm.' };
  if (!positive(d.breadthCm)) return { field: 'breadth', message: 'Enter the box width in cm.' };
  if (!positive(d.heightCm)) return { field: 'height', message: 'Enter the box height in cm.' };
  if (photoCount < 1 && !photoLink.trim()) return { field: 'photo', message: 'Add at least one photo of the packed parcel, or paste a photo link.' };
  if (reason.trim().length < 4) return { field: 'reason', message: 'Say why the weight is wrong, in a few words.' };
  return null;
}

/** The transition body of a claim (CONTRACT 4): the weight, the box, the photos and the reason. */
export function claimBody(d: ClaimDraft, reason: string, photoIds: string[], photoLink: string) {
  return {
    to: 'disputing',
    note: reason.trim(),
    claimed_weight_g: Math.round(Number(d.weightG)),
    claimed_dims_cm: { length: Number(d.lengthCm), breadth: Number(d.breadthCm), height: Number(d.heightCm) },
    evidence: [
      ...photoIds.map((attachment_id) => ({ kind: 'photo', attachment_id })),
      ...(photoLink.trim() ? [{ kind: 'photo', url: photoLink.trim() }] : []),
    ],
  };
}

const fieldOf = (f: string): ClaimField => {
  const k = f.toLowerCase();
  if (k.includes('weight')) return 'weight';
  if (k.includes('length') || k.includes('dims')) return 'length';
  if (k.includes('breadth') || k.includes('width')) return 'breadth';
  if (k.includes('height')) return 'height';
  if (k.includes('photo') || k.includes('evidence')) return 'photo';
  if (k.includes('note') || k.includes('reason')) return 'reason';
  return 'status';
};

/**
 * A refusal of a claim (422 WEIGHT_CLAIM_NOT_POSSIBLE or WEIGHT_CLAIM_INCOMPLETE, CONTRACT 3) as the field it names
 * and the server's words; null for any other error, which the page shows as before.
 */
export function claimRefusal(e: any): { field: ClaimField; message: string } | null {
  const d = e?.response?.data ?? {};
  const first = Array.isArray(d.errors) ? d.errors[0] : Array.isArray(d.details?.errors) ? d.details.errors[0] : null;
  const det = d.details && typeof d.details === 'object' ? d.details : {};
  const code = String(det.legacyCode ?? det.legacy_code ?? first?.code ?? d.code ?? '').toUpperCase();
  if (!code.includes('WEIGHT_CLAIM_NOT_POSSIBLE') && !code.includes('WEIGHT_CLAIM_INCOMPLETE')) return null;
  const field = String(first?.field ?? det.field ?? '');
  return { field: fieldOf(field), message: String(d.message ?? first?.msg ?? first?.message ?? 'The claim was refused.') };
}

/** One line of red words under a field. */
export const FieldError: React.FC<{ text?: string }> = ({ text }) =>
  text ? <span className="text-xs text-red-600">{text}</span> : null;

/** Opens a private photo of the shipment through its short lived signed link (the same route AttachmentPanel uses). */
export async function openShipmentPhoto(attachmentId: string): Promise<void> {
  const res = await api.get(`/attachments/item/${attachmentId}/url`);
  const url = payload<{ url?: string }>(res)?.url;
  if (url) window.open(url, '_blank', 'noopener');
}

interface ShipmentFile { id: string; fileName: string; contentType: string }
const isPhoto = (f: ShipmentFile) =>
  /^image\//i.test(f.contentType) || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.fileName);

/**
 * The claim's own fields: the weight, the box and the photos. The reason and the pasted photo link stay the page's
 * own note and link fields, so nothing the page already offers is lost.
 */
export const ClaimFields: React.FC<{
  draft: ClaimDraft;
  onDraft: (patch: Partial<ClaimDraft>) => void;
  shipmentId?: string | null;
  errors: ClaimErrors;
  /** The ids of the photos on the shipment that go with the claim, every time they change. */
  onPhotos: (ids: string[]) => void;
}> = ({ draft, onDraft, shipmentId, errors, onPhotos }) => {
  const [photos, setPhotos] = useState<ShipmentFile[] | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const onPhotosRef = useRef(onPhotos);
  onPhotosRef.current = onPhotos;

  const reload = useCallback(async () => {
    if (!shipmentId) { setPhotos([]); onPhotosRef.current([]); return; }
    try {
      const rows = payload<any[]>(await api.get(`/attachments/shipment/${shipmentId}`)) ?? [];
      const list = (Array.isArray(rows) ? rows : [])
        .map((r: any) => ({
          id: String(r?.id ?? ''),
          fileName: String(r?.fileName ?? r?.file_name ?? ''),
          contentType: String(r?.contentType ?? r?.content_type ?? ''),
        }))
        .filter((f) => f.id && isPhoto(f));
      setPhotos(list);
      onPhotosRef.current(list.map((f) => f.id));
    } catch { /* the panel shows its own error */ }
  }, [shipmentId]);

  useEffect(() => { reload(); }, [reload]);

  // The panel re-draws its list after an upload or a delete: read the list again shortly after.
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof MutationObserver === 'undefined') return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const watch = new MutationObserver(() => { clearTimeout(t); t = setTimeout(reload, 400); });
    watch.observe(el, { childList: true, subtree: true });
    return () => { watch.disconnect(); clearTimeout(t); };
  }, [reload]);

  const n = photos?.length ?? 0;
  return (
    <div className="space-y-3">
      <FilterBar>
        <Field label="Weight on your scale (g)">
          <TextInput type="number" min={1} step={1} inputMode="numeric" value={draft.weightG} onChange={(e) => onDraft({ weightG: e.target.value })} placeholder="450" />
          <FieldError text={errors.weight} />
        </Field>
        <Field label="Box length (cm)">
          <TextInput type="number" min={0} step="0.1" inputMode="decimal" value={draft.lengthCm} onChange={(e) => onDraft({ lengthCm: e.target.value })} placeholder="20" />
          <FieldError text={errors.length} />
        </Field>
        <Field label="Box width (cm)">
          <TextInput type="number" min={0} step="0.1" inputMode="decimal" value={draft.breadthCm} onChange={(e) => onDraft({ breadthCm: e.target.value })} placeholder="15" />
          <FieldError text={errors.breadth} />
        </Field>
        <Field label="Box height (cm)">
          <TextInput type="number" min={0} step="0.1" inputMode="decimal" value={draft.heightCm} onChange={(e) => onDraft({ heightCm: e.target.value })} placeholder="10" />
          <FieldError text={errors.height} />
        </Field>
      </FilterBar>
      {shipmentId ? (
        <div ref={boxRef}>
          <AttachmentPanel
            entityType="shipment"
            entityId={shipmentId}
            title="Photos of the packed parcel"
            description="Private to your store and Growcord Ship. Show the parcel on the scale and its box size. Every photo here goes with your claim."
          />
        </div>
      ) : (
        <p className="text-xs text-gray-600">This charge is not linked to a shipment here, so paste a link to a photo of the packed parcel below.</p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
        <ImageIcon className="h-3.5 w-3.5" />
        {photos == null ? 'Checking the photos on this parcel.' : n === 0 ? 'No photo on this parcel yet.' : `${n} photo${n === 1 ? '' : 's'} will go with your claim.`}
        <FieldError text={errors.photo} />
      </div>
    </div>
  );
};

export default ClaimFields;
