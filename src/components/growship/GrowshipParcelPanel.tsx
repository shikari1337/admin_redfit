import React, { useEffect, useState } from 'react';
import { errorText } from '../../services/api';
import { Button } from '@/components/ui/button';
import { fmtRupees } from '@/lib/money';
import { formatDate } from '../../utils/date';
import InfoTip from '@/components/common/InfoTip';
import {
  NOT_TAKEN_TEXT, RTO_NOT_CHARGED_TIP, STAGE_LABEL, chargeSplit, consignmentForShipment, finalAmount, finalGst, gramsText, growshipAPI,
  gsStatusText, isCancelled, neverCharged, paiseToRupees, rtoChargeTip, rtoStage, type GsConsignment, type GsPod,
} from '@/lib/v2/growship';

const when = (d: unknown) => formatDate(d, 'dd MMM yyyy, HH:mm', '');

const Row: React.FC<{ k: React.ReactNode; v: React.ReactNode; strong?: boolean }> = ({ k, v, strong }) => (
  <div className="flex items-baseline justify-between gap-3">
    <span className="text-muted-foreground">{k}</span>
    <span className={`tabular-nums text-right ${strong ? 'font-semibold' : ''}`}>{v}</span>
  </div>
);

/** What a kept file is, in words. */
const podFileLabel = (kind: unknown) => (kind === 'photo' ? 'Photo at the door' : 'Signature or delivery record');

/**
 * A delivered parcel's proof of delivery (GS-POD-1), kept by Growcord Ship from the courier: who received it,
 * whether the buyer's one-time code confirmed it, the last four digits of the receiver's phone, and the kept
 * pictures, read through the door only while this parcel shows. Until it is kept, Growcord Ship's own words
 * say why, and Fetch again asks the courier once more when that may help.
 */
const PodBlock: React.FC<{ parcelId: string; pod: GsPod }> = ({ parcelId, pod }) => {
  const docs = (Array.isArray(pod.documents) ? pod.documents : []).filter((d) => !!d.id);
  const docKey = docs.map((d) => d.id).join(',');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const made: string[] = [];
    setUrls({}); setFileError(null);
    docs.forEach((d) => {
      const id = String(d.id);
      growshipAPI.document(parcelId, id)
        .then((b) => {
          if (!live) return;
          const u = URL.createObjectURL(b);
          made.push(u);
          setUrls((m) => ({ ...m, [id]: u }));
        })
        .catch((e) => { if (live) setFileError(errorText(e, 'A kept file could not be read.')); });
    });
    return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)); };
    // The files are read again only when another parcel or another set of files shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcelId, docKey]);

  const ask = () => {
    setAsking(true); setAskError(null);
    growshipAPI.podFetch(parcelId)
      .then((r) => setAsked(r?.message || 'Asked again.'))
      .catch((e) => setAskError(errorText(e, 'Fetch again did not go through.')))
      .finally(() => setAsking(false));
  };

  const kept = pod.state === 'kept';
  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="text-xs font-semibold text-muted-foreground">Proof of delivery</p>
      {kept ? (
        <div className="space-y-1">
          {pod.received_by && <Row k="Received by" v={pod.received_by} />}
          {pod.otp_verified === true && <Row k="Delivery code" v="Confirmed by the buyer's one-time code" />}
          {pod.contact_last4 && <Row k="Receiver's phone" v={`ending ${pod.contact_last4}`} />}
          {pod.kept_at && <Row k="Kept" v={when(pod.kept_at)} />}
          {docs.length === 0 && <p className="text-xs text-muted-foreground">The courier gave the receiver's details but no picture.</p>}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{asked || pod.words || 'No proof of delivery yet.'}</p>
      )}
      {kept && docs.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {docs.map((d) => {
            const id = String(d.id);
            const url = urls[id];
            const isImage = String(d.content_type ?? '').startsWith('image/');
            return (
              <figure key={id} className="space-y-1">
                {!url ? (
                  <p className="text-xs text-muted-foreground">Reading the file...</p>
                ) : isImage ? (
                  <a href={url} target="_blank" rel="noreferrer">
                    <img src={url} alt={podFileLabel(d.kind)} className="max-h-48 w-full rounded border bg-white object-contain" />
                  </a>
                ) : (
                  <a href={url} target="_blank" rel="noreferrer" className="text-xs underline">Open the file</a>
                )}
                <figcaption className="text-xs text-muted-foreground">{podFileLabel(d.kind)}</figcaption>
              </figure>
            );
          })}
        </div>
      )}
      {fileError && <p className="text-xs text-red-700">{fileError}</p>}
      {!kept && pod.can_ask && !asked && (
        <Button size="sm" variant="outline" disabled={asking} onClick={ask}>
          {asking ? 'Asking...' : 'Fetch again'}
        </Button>
      )}
      {askError && <p className="text-xs text-red-700">{askError}</p>}
    </div>
  );
};

/**
 * A Growcord Ship parcel inside the shipment drawer: what Growcord Ship charged for it, line by line
 * (freight, COD fee, return charges, adjustments, GST), its proof of delivery once delivered (GS-POD-1), and its
 * own timeline of courier events. Read from the shipper's door (`GET /api/v2/ship/consignments/{id}`) only while
 * the drawer shows this parcel.
 */
const GrowshipParcelPanel: React.FC<{ shipment: any; awb: string | null }> = ({ shipment, awb }) => {
  const [parcel, setParcel] = useState<GsConsignment | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const shipmentId = shipment?._id ?? shipment?.id;

  useEffect(() => {
    let live = true;
    setParcel(undefined); setError(null);
    consignmentForShipment(shipment, awb)
      .then((c) => { if (live) setParcel(c); })
      .catch((e) => { if (live) { setParcel(null); setError(errorText(e, 'Growcord Ship could not be read for this parcel.')); } });
    return () => { live = false; };
    // The parcel is read again when another shipment opens, not on every render of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shipmentId, awb]);

  if (parcel === undefined && !error) {
    return <p className="text-sm text-muted-foreground">Reading Growcord Ship...</p>;
  }
  if (!parcel) {
    return <p className="text-sm text-muted-foreground">{error || 'Growcord Ship has no parcel for this shipment yet.'}</p>;
  }

  const charges = Array.isArray(parcel.charges) ? parcel.charges : [];
  const split = chargeSplit(charges);
  const events = Array.isArray(parcel.events) ? parcel.events : [];
  const cancelled = isCancelled(parcel);
  const uncharged = neverCharged(parcel);
  const fin = finalAmount(parcel);
  const change = !cancelled && !uncharged && fin != null && parcel.sell_with_gst != null
    ? Math.round((fin - parcel.sell_with_gst) * 100) / 100 : null;
  const pod = parcel.proof_of_delivery;
  const showPod = !!pod && !!parcel.id && pod.state !== 'not_delivered';
  // ANALYTICS-RTO-1 (owner, 12 Dec 2026: "why rto is not charged or if charged why not clearly mentioned"): a parcel
  // coming back always shows its return charge row: the amount once charged, else where the charge stands, in Ship's
  // own words for it (`rto_charge_state`, review 1 S2).
  const rto = rtoStage(parcel);
  const rtoState = parcel.rto_charge_state ?? null;
  const showRto = split.rto != null || rto != null || (!!rtoState && rtoState !== 'not_returned');
  const rtoText: React.ReactNode = split.rto != null ? fmtRupees(split.rto)
    : rtoState === 'not_charged' ? <>Not charged <InfoTip text={RTO_NOT_CHARGED_TIP} /></>
      : rtoState === 'for_person' ? <>With the Growcord Ship team <InfoTip text="Growcord Ship's team works out this return charge; it shows here once charged." /></>
        : rto === 'returning' ? 'Will be charged when it is back at origin'
          : 'Waiting to be charged';
  // N3: the GST of what was charged (the return's included), so the rows add up to Final.
  const gstNow = cancelled ? parcel.gst : (finalGst(parcel) ?? parcel.gst);

  return (
    <div className="space-y-4 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-muted-foreground">Growcord Ship number</p>
          <p className="font-mono font-medium">{parcel.consignment_number || 'Not given'}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Status there</p>
          <p className="font-medium">{gsStatusText(parcel.board_status || parcel.status)}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Charged weight</p>
          <p className="font-medium">{gramsText(parcel.chargeable_weight_g) || 'Not given'}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Zone</p>
          <p className="font-medium">{parcel.zone_code || 'Not given'}</p>
        </div>
      </div>

      {showPod && pod && <PodBlock parcelId={String(parcel.id)} pod={pod} />}

      <div className="space-y-1 rounded-md border p-3">
        <p className="mb-1 text-xs font-semibold text-muted-foreground">What Growcord Ship charged</p>
        {split.freight != null && <Row k="Freight" v={fmtRupees(split.freight)} />}
        {split.cod != null && <Row k="COD fee" v={fmtRupees(split.cod)} />}
        {showRto && (
          <Row k={<>Return (RTO) <InfoTip text={rtoChargeTip(parcel)} /></>} v={rtoText} />
        )}
        {split.other != null && <Row k="Other" v={fmtRupees(split.other)} />}
        {gstNow != null && <Row k="GST" v={fmtRupees(gstNow)} />}
        {parcel.sell_with_gst != null && <Row k="At booking, with GST" v={fmtRupees(parcel.sell_with_gst)} />}
        {cancelled && <Row k="Cancellation fee (what it cost)" v={fmtRupees(fin ?? 0)} strong />}
        {uncharged && <Row k="What it cost" v={`Nothing. ${NOT_TAKEN_TEXT}`} strong />}
        {!cancelled && !uncharged && fin != null && <Row k="Final, with GST" v={fmtRupees(fin)} strong />}
        {cancelled && <p className="text-xs text-muted-foreground">Cancelled: the freight went back to the wallet less the cancellation fee.</p>}
        {change != null && change !== 0 && (
          <p className="text-xs text-amber-800">
            {change > 0 ? `${fmtRupees(change)} more than at booking` : `${fmtRupees(-change)} less than at booking`} (weight, return or cancellation).
          </p>
        )}
        {charges.length === 0 && <p className="text-xs text-muted-foreground">No charge lines recorded on this parcel.</p>}
      </div>

      {charges.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold text-muted-foreground">Charge lines</p>
          <div className="space-y-1">
            {charges.map((c, i) => (
              <div key={c.id ?? i} className="flex items-start justify-between gap-3 border-l-2 border-slate-200 pl-2 text-xs">
                <span className="min-w-0">
                  <span className="font-medium">{c.label || String(c.kind ?? 'Charge').replace(/_/g, ' ')}</span>
                  <span className="text-muted-foreground">, {STAGE_LABEL[String(c.stage ?? '')] ?? String(c.stage ?? '').replace(/_/g, ' ')}</span>
                  {c.basis && <span className="block text-muted-foreground">{c.basis}</span>}
                </span>
                <span className="shrink-0 tabular-nums">{fmtRupees(paiseToRupees(c.amount_minor) ?? 0)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <p className="mb-1 text-xs font-semibold text-muted-foreground">Growcord Ship timeline</p>
        {events.length === 0 ? (
          <p className="text-xs text-muted-foreground">No courier events yet.</p>
        ) : (
          <ol className="space-y-2">
            {events.map((e, i) => (
              <li key={e.id ?? i} className="border-l-2 border-slate-200 pl-2 text-xs">
                <span className="font-medium">{e.label || gsStatusText(e.status)}</span>
                {e.location && <span className="text-muted-foreground">, {e.location}</span>}
                {e.description && <span className="block">{e.description}</span>}
                <span className="block text-muted-foreground">{[when(e.occurred_at), e.by].filter(Boolean).join(', ')}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
};

export default GrowshipParcelPanel;
