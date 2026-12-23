import React, { useEffect, useRef, useState } from 'react';
import {
  Scale, Plus, Loader2, X, CheckCircle2, ShieldAlert, Camera, Clock,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../services/api';
import { payload } from '@/lib/unwrap';
import { plainKey } from '@/lib/csv';
import { providerLabel } from '../../components/shipments/shipmentFacts';
import InfoTip from '../../components/common/InfoTip';
import {
  Page, PageHeader, Btn, FilterBar, Field, TextInput, SelectInput,
  StatCard, StatGrid, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, EmptyState, Chip,
} from '../../components/erp';
import {
  ClaimFields, FieldError, blankClaim, claimBody, claimByText, claimMissing, claimNeedsOf, claimOf, claimRefusal,
  evidencePhotoCount, needsText, noClaimText, openShipmentPhoto, type ClaimBlock, type ClaimDraft, type ClaimErrors,
} from './WeightClaimForm';

/**
 * Courier weight disputes (migration 078). Plain-language screen:
 * "The courier billed my 200 g parcel as 900 g and charged ₹120 extra."
 *
 * Upload the courier's weight report (or type in a charge), we compare what they
 * billed against what you declared — including the volumetric weight they are
 * fairly allowed to charge — and put the unfair ones in front of you with a
 * countdown to the objection deadline. Then you either accept the charge or
 * fight it with evidence.
 */

const inr = (minor: any) => {
  const n = Number(minor);
  return Number.isFinite(n) ? `₹${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—';
};
const grams = (g: any) => {
  const n = Number(g);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return n >= 1000 ? `${(n / 1000).toFixed(2)} kg` : `${n} g`;
};
const pct = (milli: any) => {
  const n = Number(milli);
  return Number.isFinite(n) ? `${(n / 1000).toFixed(1)}%` : '—';
};

interface Dispute {
  id: string; awb: string | null; courier: string | null; order_number?: string | null;
  declared_weight_g: number; volumetric_weight_g: number; billed_weight_g: number;
  chargeable_declared_g: number; excess_weight_g: number; excess_pct_milli: number;
  declared_cost_minor: string; billed_cost_minor: string; excess_minor: string;
  refund_expected_minor: string;
  status: string; dispute_window_ends_at: string | null; days_left: number | null;
  billed_on: string | null; courier_ref: string | null; source: string;
  evidence: any[]; timeline: any[]; note: string | null; resolution_note: string | null;
  declared_dims: any; created_at: string;
  shipment_id?: string | null;
  /** WEIGHT-CLAIM-1: whether Growcord Ship can claim this charge from the courier, and by when (Growcord Ship rows). */
  claim?: ClaimBlock | null;
  /** The claim the store sent, when the server returns it. */
  claimed_weight_g?: number | null;
  claimed_dims_cm?: { length?: number | string | null; breadth?: number | string | null; height?: number | string | null } | null;
}

interface CourierStats {
  courier: string; disputes: number; open: number; disputing: number; won: number; lost: number;
  accepted: number; expired: number; atStakeMinor: string; recoveredMinor: string;
  writtenOffMinor: string; avgExcessMinor: string; winRatePct: number | null; avgExcessPct: number;
}
interface Summary {
  totals: {
    disputes: number; open: number; disputing: number; won: number; lost: number;
    accepted: number; expired: number;
    atStakeMinor: string; recoveredMinor: string; writtenOffMinor: string;
    avgExcessMinor: string; winRatePct: number | null; closingSoon: number; overdueUnacted: number;
  };
  byCourier: CourierStats[];
}

const STATUS_TONE: Record<string, any> = {
  open: 'amber', disputing: 'blue', won: 'green', lost: 'red', accepted: 'neutral', expired: 'red',
};
const STATUS_LABEL: Record<string, string> = {
  open: 'Needs a decision',
  disputing: 'Fighting it',
  won: 'Courier refunded',
  lost: 'Courier said no',
  accepted: 'Charge accepted',
  expired: 'Too late, window closed',
};

const STATUS_FILTERS = [
  { v: '', label: 'All disputes' },
  { v: 'open', label: 'Needs a decision' },
  { v: 'disputing', label: 'Fighting it' },
  { v: 'won', label: 'Courier refunded' },
  { v: 'lost', label: 'Courier said no' },
  { v: 'accepted', label: 'Charge accepted' },
  { v: 'expired', label: 'Window closed' },
];

/** The countdown a merchant actually reads. */
const Countdown: React.FC<{ d: Dispute }> = ({ d }) => {
  if (!['open', 'disputing'].includes(d.status)) return <span className="text-xs text-gray-400">—</span>;
  const days = Number(d.days_left);
  if (!Number.isFinite(days)) return <span className="text-xs text-gray-400">no deadline</span>;
  if (days <= 0) return <span className="text-xs font-semibold text-red-600">closed</span>;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${days <= 3 ? 'text-red-600' : days <= 5 ? 'text-amber-700' : 'text-gray-600'}`}>
      <Clock className="h-3 w-3" />{days} day{days === 1 ? '' : 's'} left
    </span>
  );
};

/**
 * The deadline cell of a row. A charge the server marks with a claim block (WEIGHT-CLAIM-1) shows its
 * claim date, or why it cannot be claimed; every other row keeps its countdown.
 */
const RowDeadline: React.FC<{ d: Dispute }> = ({ d }) => {
  const c = claimOf(d);
  if (!c || d.status !== 'open') return <Countdown d={d} />;
  if (c.can_claim) return <span className="text-xs font-medium text-gray-700">{claimByText(c) || 'Open for a claim'}</span>;
  return <span className="block max-w-[14rem] text-xs text-gray-500">{noClaimText(c)}</span>;
};

/**
 * Each row of an uploaded courier file (WEIGHT-CLAIM-1 CONTRACT 6): whether the courier called the weight final, and
 * why a row was not charged, in the server's words.
 */
const ImportRows: React.FC<{ rows: any }> = ({ rows }) => {
  const list: any[] = Array.isArray(rows) ? rows : [];
  if (list.length === 0) return null;
  const finalOf = (r: any) => (r?.final === true ? 'Final' : r?.final === false ? 'Not final yet' : '');
  const said = (r: any) => String(r?.notChargedReason ?? r?.not_charged_reason ?? r?.reason ?? '').trim();
  const statusOf = (r: any) => String(r?.courierStatus ?? r?.courier_status ?? '').trim();
  const showFinal = list.some((r) => typeof r?.final === 'boolean');
  const showStatus = list.some((r) => statusOf(r) !== '');
  return (
    <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-gray-200 bg-white">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-white text-left text-gray-500">
          <tr>
            <th className="px-2 py-1.5 font-medium">Parcel</th>
            {showStatus && <th className="px-2 py-1.5 font-medium">Courier says</th>}
            {showFinal && <th className="px-2 py-1.5 font-medium">Weight</th>}
            <th className="px-2 py-1.5 text-right font-medium">Courier weight</th>
            <th className="px-2 py-1.5 font-medium">What happened</th>
          </tr>
        </thead>
        <tbody>
          {list.map((r, i) => (
            <tr key={`${r?.awb ?? r?.orderNumber ?? ''}-${i}`} className="border-t border-gray-100 align-top">
              <td className="px-2 py-1.5 font-mono">{r?.awb || r?.orderNumber || ''}</td>
              {showStatus && <td className="px-2 py-1.5">{statusOf(r)}</td>}
              {showFinal && <td className={`px-2 py-1.5 ${r?.final === true ? 'text-emerald-700' : 'text-gray-500'}`}>{finalOf(r)}</td>}
              <td className="px-2 py-1.5 text-right tabular-nums">{grams(r?.billedWeightG ?? r?.billed_weight_g)}</td>
              <td className="px-2 py-1.5 text-gray-600">{said(r) || (r?.opened ? 'Flagged' : r?.refreshed ? 'Updated' : 'Nothing to charge')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const blankManual = () => ({
  awb: '', orderNumber: '', courier: '', billedWeight: '', declaredWeight: '',
  billedCost: '', declaredCost: '', lengthCm: '', breadthCm: '', heightCm: '',
  billedOn: '', note: '',
});

/** Growcord Ship's own weight charges (GS-FEAT-1 F5): it decides the dispute, the store fights or accepts it. */
const GS_KEY = 'growcord_ship';
const isGsDispute = (d: { courier?: string | null } | null | undefined) => !!d && plainKey(String(d.courier ?? '')) === plainKey(GS_KEY);
/**
 * What a Growcord Ship row's money column shows (WEIGHT-ACC-1): its charge, GST included, as the store's wallet paid it.
 * Never the courier's own cost: Growcord Ship sends only its charge.
 */
const ourCharge = (d: Dispute) => (isGsDispute(d) ? d.billed_cost_minor : d.excess_minor);
/** The short rule of a Growcord Ship weight charge, one sentence each (WEIGHT-CLAIM-1); the detail is in its (i). */
const GS_RULE_SHORT = "Charged only on the courier's final weight. A claim only where the courier takes one. A claim needs the weight, the box size, a photo and your reason.";
/** The window rule of a Growcord Ship weight charge, for its (i) (WEIGHT-CLAIM-1 R1 to R5). */
const gsWindowRule = (windowDays: number | undefined) =>
  `Growcord Ship charges a parcel only on the courier's final weight, read once the parcel is delivered or returned, and only when that weight puts it in a higher weight band than you booked. A weight the courier reads on the way is never charged. You can raise a claim only where the courier takes one: some couriers take weight claims on delivered parcels only, and a charge that cannot be claimed says why. A claim needs the parcel's weight in grams, its length, width and height in cm, at least one photo of the packed parcel and your reason. You have ${windowDays ?? 7} days to claim, or less when the courier's own claim time ends sooner; each charge shows its date. Growcord Ship files your claim with the courier: when the courier accepts it, the whole charge comes back to your wallet; when it refuses, the charge stays, with the courier's remark. With no claim in that time the charge stands and closes as accepted. A later, heavier final weight charges only the further difference and gives you the days again.`;
/** Says "450 g, 20 x 15 x 10 cm" for a claim the server returned; '' when it returned none. */
const claimedText = (d: Dispute) => {
  const w = Number(d.claimed_weight_g);
  const c = d.claimed_dims_cm;
  const dims = c && [c.length, c.breadth, c.height].every((x) => Number(x) > 0) ? `${c.length} x ${c.breadth} x ${c.height} cm` : '';
  return [Number.isFinite(w) && w > 0 ? `${w} g` : '', dims].filter(Boolean).join(', ');
};

const WeightDisputes: React.FC = () => {
  // `?courier=<carrier>` shows one courier's disputes (Growcord Ship's menu opens ?courier=growcord_ship).
  const [params, setParams] = useSearchParams();
  const only = (params.get('courier') ?? '').trim();
  const isOnly = (d: Dispute) => !only || plainKey(String(d.courier ?? '')) === plainKey(only);
  // Growcord Ship's own list (its More menu entry) names the columns as a Growcord Ship charge reads them.
  const gsOnly = !!only && plainKey(only) === plainKey(GS_KEY);
  const [list, setList] = useState<Dispute[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [config, setConfig] = useState<{ thresholdPercent: number; windowDays: number; divisor: number } | null>(null);
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState<Dispute | null>(null);
  const [msg, setMsg] = useState(''); const [okMsg, setOkMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // create + import
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(blankManual());
  const fileRef = useRef<HTMLInputElement>(null);
  const [importCourier, setImportCourier] = useState('');
  // The weight unit of the file, only when the person picks one: the server reads a file it knows by its own layout.
  const [importUnit, setImportUnit] = useState('');
  const [importResult, setImportResult] = useState<any>(null);

  // drawer actions
  const [actionNote, setActionNote] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  /*
   * A Growcord Ship claim (WEIGHT-CLAIM-1 CONTRACT 7) carries private photos of the shipment, uploaded through the
   * shared AttachmentPanel and sent by id; a pasted photo link stays allowed, here and for every other courier.
   */
  const [claimDraft, setClaimDraft] = useState<ClaimDraft>(blankClaim());
  const [claimPhotos, setClaimPhotos] = useState<string[]>([]);
  const [claimErrors, setClaimErrors] = useState<ClaimErrors>({});
  /*
   * WEIGHT-CLAIM-1: the claim rule applies wherever the server puts a claim block on the dispute, which is exactly
   * where it enforces a claim (by AWB, whatever the row's courier name says).
   */
  const dClaim = detail ? claimOf(detail) : null;
  const claimMode = !!dClaim;
  const canClaimNow = claimMode && detail?.status === 'open' && !!dClaim?.can_claim;
  const needs = claimNeedsOf(dClaim);
  const oldPhotos = evidencePhotoCount(detail?.evidence);
  const claimNeeds = canClaimNow ? claimMissing(needs, claimDraft, actionNote, oldPhotos + claimPhotos.length, photoUrl) : null;

  const reload = async (nextStatus = status) => {
    try {
      const [l, s] = await Promise.all([
        api.get('/weight-disputes', { params: nextStatus ? { status: nextStatus } : {} }),
        api.get('/weight-disputes/summary'),
      ]);
      setList(payload<Dispute[]>(l) ?? []);
      setSummary(payload<Summary>(s) ?? null);
    } catch (e: any) { setMsg(e?.response?.data?.message ?? e.message); }
  };

  useEffect(() => {
    reload();
    api.get('/weight-disputes/config').then((r) => setConfig(payload(r))).catch(() => { /* defaults shown */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openDetail = async (id: string) => {
    setMsg(''); setOkMsg(''); setActionNote(''); setPhotoUrl('');
    if (id !== detail?.id) { setClaimDraft(blankClaim()); setClaimPhotos([]); }
    setClaimErrors({});
    try { setDetail(payload<Dispute>(await api.get(`/weight-disputes/${id}`))); setCreating(false); }
    catch (e: any) { setMsg(e?.response?.data?.message ?? e.message); }
  };

  const setF = (patch: Partial<ReturnType<typeof blankManual>>) => setForm((f) => ({ ...f, ...patch }));

  const create = async () => {
    if (!form.awb.trim() && !form.orderNumber.trim()) { setMsg('Enter the courier tracking number (AWB) or the order number.'); return; }
    if (!Number(form.billedWeight)) { setMsg('Enter the weight the courier charged you for.'); return; }
    setBusy(true); setMsg(''); setOkMsg('');
    try {
      const r = payload<Dispute>(await api.post('/weight-disputes', {
        awb: form.awb.trim() || null, orderNumber: form.orderNumber.trim() || null,
        courier: form.courier.trim() || null,
        weightUnit: 'g',
        billedWeight: Number(form.billedWeight),
        declaredWeight: form.declaredWeight ? Number(form.declaredWeight) : null,
        billedCost: form.billedCost ? Number(form.billedCost) : null,
        declaredCost: form.declaredCost ? Number(form.declaredCost) : null,
        lengthCm: form.lengthCm ? Number(form.lengthCm) : null,
        breadthCm: form.breadthCm ? Number(form.breadthCm) : null,
        heightCm: form.heightCm ? Number(form.heightCm) : null,
        billedOn: form.billedOn || null, note: form.note.trim() || null,
      }));
      setOkMsg('Dispute recorded. Open it to attach evidence and fight the charge.');
      setCreating(false); setForm(blankManual()); await reload();
      if (r?.id) openDetail(r.id);
    } catch (e: any) { setMsg(e?.response?.data?.message ?? e.message); }
    finally { setBusy(false); }
  };

  const upload = async (file: File) => {
    setBusy(true); setMsg(''); setOkMsg(''); setImportResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (importCourier.trim()) fd.append('courier', importCourier.trim());
      if (importUnit) fd.append('weightUnit', importUnit);
      const res = await api.post('/weight-disputes/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const out = payload<any>(res);
      setImportResult(out);
      const kept = Number(out?.readings ?? 0) > 0 ? `, ${out.readings} Growcord Ship courier weight(s) kept for the weight rule` : '';
      setOkMsg(`Checked ${out?.rows ?? 0} parcel(s): ${out?.opened ?? 0} unfair charge(s) flagged, ${out?.clean ?? 0} fair${kept}, ${out?.unmatched?.length ?? 0} we could not find.`);
      await reload();
    } catch (e: any) { setMsg(e?.response?.data?.message ?? e.message); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const transition = async (to: string) => {
    if (!detail) return;
    // WEIGHT-CLAIM-1: a charge the server marks with a claim block is claimed with what the courier asks, and only
    // through the claim form; a refusal shows under a claim field only while that form is on screen.
    const asClaim = to === 'disputing' && canClaimNow;
    if (to === 'disputing' && claimMode && !canClaimNow) { setMsg(noClaimText(dClaim)); return; }
    if (asClaim && claimNeeds) { setClaimErrors({ [claimNeeds.field]: claimNeeds.message }); return; }
    // Growcord Ship reads the reason: a dispute of its charge says why (GS-FEAT-1 F5).
    if (to === 'disputing' && isGsDispute(detail) && actionNote.trim().length < 4) {
      setMsg('Say why the weight Growcord Ship charged is wrong (for example what your scale read at dispatch), then fight it.');
      return;
    }
    setBusy(true); setMsg(''); setOkMsg(''); setClaimErrors({});
    try {
      await api.post(`/weight-disputes/${detail.id}/transition`, asClaim
        ? claimBody(claimDraft, actionNote, claimPhotos, photoUrl)
        : {
          to, note: actionNote.trim() || null,
          evidence: photoUrl.trim() ? [{ kind: 'photo', url: photoUrl.trim() }] : undefined,
        });
      setOkMsg(
        asClaim ? 'Claim sent to Growcord Ship. Growcord Ship files it with the courier; the answer and any refund show here.'
        : to === 'disputing' && isGsDispute(detail) ? 'Dispute sent to Growcord Ship with your reason and evidence. Its answer and any refund show here.'
        : to === 'disputing' ? 'Dispute filed. Keep the courier reference handy and record their answer here.'
        : to === 'accepted' ? 'Charge accepted. This one is closed.'
        : to === 'won' ? 'Recorded. The refund you expect is shown on the dispute.'
        : 'Recorded.');
      setActionNote(''); setPhotoUrl('');
      await openDetail(detail.id); await reload();
    } catch (e: any) {
      // A refused claim shows under the field it names while the claim form is on screen; any other refusal, in the
      // server's words at the top, so it is never hidden.
      const refused = asClaim ? claimRefusal(e) : null;
      if (refused) setClaimErrors({ [refused.field]: refused.message });
      else setMsg(e?.response?.data?.message ?? e.message);
    }
    finally { setBusy(false); }
  };

  const addEvidence = async () => {
    if (!detail) return;
    if (!actionNote.trim() && !photoUrl.trim()) { setMsg('Write a note or paste a photo link first.'); return; }
    setBusy(true); setMsg(''); setOkMsg('');
    try {
      await api.post(`/weight-disputes/${detail.id}/evidence`, {
        evidence: [
          ...(photoUrl.trim() ? [{ kind: 'photo', url: photoUrl.trim() }] : []),
          ...(actionNote.trim() ? [{ kind: 'note', text: actionNote.trim() }] : []),
        ],
      });
      setOkMsg('Added to the evidence pack.');
      setActionNote(''); setPhotoUrl('');
      await openDetail(detail.id);
    } catch (e: any) { setMsg(e?.response?.data?.message ?? e.message); }
    finally { setBusy(false); }
  };

  const t = summary?.totals;

  return (
    <Page>
      <PageHeader
        title="Courier weight disputes: are you being over-billed?"
        icon={Scale}
        description={`Couriers re-weigh parcels after pickup and quietly charge the difference. We compare what they billed against what you declared (including the volumetric weight they are fairly allowed to charge) and flag anything more than ${config?.thresholdPercent ?? 10}% over, so you can fight it before the ${config?.windowDays ?? 7}-day objection window closes.`}
        actions={
          <Btn variant={creating ? 'outline' : 'primary'} onClick={() => { setCreating((v) => !v); setDetail(null); setMsg(''); setOkMsg(''); }}>
            <Plus className="h-4 w-4" />{creating ? 'Cancel' : 'Record a charge'}
          </Btn>
        }
      />

      {msg && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</div>}
      {okMsg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{okMsg}</div>}

      {/* ── Money tiles ─────────────────────────────────────────────────── */}
      <StatGrid cols={4}>
        <StatCard
          label="Money still winnable"
          value={inr(t?.atStakeMinor ?? 0)}
          sub={`${t?.open ?? 0} awaiting your decision, ${t?.disputing ?? 0} being fought`}
          tone={Number(t?.atStakeMinor ?? 0) > 0 ? 'warn' : 'default'}
        />
        <StatCard
          label="Deadline in 3 days or less"
          value={t?.closingSoon ?? 0}
          sub="Act on these first: after the window the charge is final"
          tone={(t?.closingSoon ?? 0) > 0 ? 'bad' : 'good'}
        />
        <StatCard
          label="Win rate"
          value={t?.winRatePct == null ? '—' : `${t.winRatePct}%`}
          sub={`${t?.won ?? 0} won, ${t?.lost ?? 0} rejected, ${inr(t?.recoveredMinor ?? 0)} recovered`}
          tone={(t?.winRatePct ?? 0) >= 50 ? 'good' : 'default'}
        />
        <StatCard
          label="Paid without a fight"
          value={inr(t?.writtenOffMinor ?? 0)}
          sub={`${t?.accepted ?? 0} accepted, ${t?.lost ?? 0} lost, ${t?.expired ?? 0} expired without action`}
          tone={(t?.expired ?? 0) > 0 ? 'bad' : 'default'}
        />
      </StatGrid>

      {/* ── Upload the courier's report ─────────────────────────────────── */}
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-3">
        <h3 className="text-sm font-semibold text-gray-800">Upload the courier's weight report</h3>
        <p className="text-xs text-gray-500">
          Download the weight-reconciliation / freight report from your courier panel and drop the CSV or Excel file here.
          We read the tracking number and the charged weight, match each parcel to your shipment, and flag the unfair ones.
          Parcels we cannot find are listed back to you; nothing is silently ignored.
        </p>
        <FilterBar>
          <Field label="Courier (used when the file has no courier column)">
            <TextInput value={importCourier} onChange={(e) => setImportCourier(e.target.value)} placeholder="e.g. Delhivery" />
          </Field>
          <Field label={<>Weights in the file <InfoTip text="A courier file we know is read as it comes, in its own unit. Pick a unit only when the file's weight column does not say whether it is grams or kilograms." /></>}>
            <SelectInput value={importUnit} onChange={(e) => setImportUnit(e.target.value)}>
              <option value="">As the file says</option>
              <option value="g">Grams</option>
              <option value="kg">Kilograms</option>
            </SelectInput>
          </Field>
          <Field label="Report file">
            <input
              ref={fileRef} type="file" accept=".csv,.xlsx,.xls"
              className="block w-full cursor-pointer rounded-lg border border-gray-300 px-3 py-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-gray-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }}
            />
          </Field>
          {busy && <div className="self-end pb-2 text-xs text-gray-500"><Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" />Checking…</div>}
        </FilterBar>

        {importResult && (
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700 space-y-1">
            <div>
              <strong>{importResult.rows}</strong> parcel(s) in the file, <strong>{importResult.opened}</strong> flagged, <strong>{importResult.refreshed}</strong> updated, <strong>{importResult.clean}</strong> fair,{' '}
              {Number(importResult.readings ?? 0) > 0 && <><strong>{importResult.readings}</strong> Growcord Ship courier weights kept, </>}
              <strong>{importResult.unmatched?.length ?? 0}</strong> not found
            </div>
            {(importResult.unmatched ?? []).length > 0 && (
              <div>Not found: {(importResult.unmatched ?? []).map((u: any) => u.awb || u.orderNumber).join(', ')}</div>
            )}
            {(importResult.problems ?? []).map((p: any, i: number) => (
              <div key={i} className="text-amber-700">Row {p.row}: {p.message}</div>
            ))}
            <ImportRows rows={importResult.disputes} />
          </div>
        )}
      </div>

      {/* ── Record a charge by hand ─────────────────────────────────────── */}
      {creating && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-3">
          <h3 className="text-sm font-semibold text-gray-800">Record one over-charge</h3>
          <p className="text-xs text-gray-500">
            Weights are in grams. Leave "what you declared" blank and we read it off the shipment. Adding the box size lets us
            work out the volumetric weight the courier is fairly allowed to charge.
          </p>
          <FilterBar>
            <Field label="Tracking number (AWB)"><TextInput value={form.awb} onChange={(e) => setF({ awb: e.target.value })} placeholder="courier AWB" /></Field>
            <Field label="or Order number"><TextInput value={form.orderNumber} onChange={(e) => setF({ orderNumber: e.target.value })} placeholder="e.g. ORD-00003" /></Field>
            <Field label="Courier"><TextInput value={form.courier} onChange={(e) => setF({ courier: e.target.value })} placeholder="e.g. Delhivery" /></Field>
            <Field label="Date on their bill"><TextInput type="date" value={form.billedOn} onChange={(e) => setF({ billedOn: e.target.value })} /></Field>
          </FilterBar>
          <FilterBar>
            <Field label="They charged for (g)"><TextInput type="number" min={0} value={form.billedWeight} onChange={(e) => setF({ billedWeight: e.target.value })} placeholder="900" /></Field>
            <Field label="You declared (g)"><TextInput type="number" min={0} value={form.declaredWeight} onChange={(e) => setF({ declaredWeight: e.target.value })} placeholder="200" /></Field>
            <Field label="They billed (₹)"><TextInput type="number" min={0} step="0.01" value={form.billedCost} onChange={(e) => setF({ billedCost: e.target.value })} placeholder="200.00" /></Field>
            <Field label="You expected (₹)"><TextInput type="number" min={0} step="0.01" value={form.declaredCost} onChange={(e) => setF({ declaredCost: e.target.value })} placeholder="80.00" /></Field>
          </FilterBar>
          <FilterBar>
            <Field label="Box length (cm)"><TextInput type="number" min={0} value={form.lengthCm} onChange={(e) => setF({ lengthCm: e.target.value })} placeholder="20" /></Field>
            <Field label="Box width (cm)"><TextInput type="number" min={0} value={form.breadthCm} onChange={(e) => setF({ breadthCm: e.target.value })} placeholder="15" /></Field>
            <Field label="Box height (cm)"><TextInput type="number" min={0} value={form.heightCm} onChange={(e) => setF({ heightCm: e.target.value })} placeholder="10" /></Field>
            <Field label="Note"><TextInput value={form.note} onChange={(e) => setF({ note: e.target.value })} placeholder="Where this charge came from" /></Field>
          </FilterBar>
          <Btn variant="success" disabled={busy} onClick={create}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}Record it
          </Btn>
        </div>
      )}

      {/* ── Detail drawer ──────────────────────────────────────────────── */}
      {detail && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                <span className="font-mono">{detail.awb || detail.order_number || '—'}</span>
                <Chip tone={STATUS_TONE[detail.status] ?? 'neutral'}>{STATUS_LABEL[detail.status] ?? detail.status}</Chip>
                {!claimMode && <Countdown d={detail} />}
                {(isGsDispute(detail) || claimMode) && <InfoTip text={gsWindowRule(config?.windowDays)} side="bottom" />}
              </div>
              <div className="mt-0.5 text-xs text-gray-500">
                {detail.courier ? `${detail.courier}, ` : ''}
                {detail.order_number ? `order ${detail.order_number}, ` : ''}
                {detail.billed_on ? `billed ${detail.billed_on}, ` : ''}
                came from {detail.source === 'csv_import' ? 'their report' : detail.source === 'webhook' ? 'a courier update' : detail.source === 'api' ? 'a courier invoice line' : 'manual entry'}
              </div>
            </div>
            <Btn variant="ghost" onClick={() => setDetail(null)}><X className="h-4 w-4" />Close</Btn>
          </div>

          {/* The comparison, in one sentence a shopkeeper can read out loud. */}
          {isGsDispute(detail) ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Until now it was charged at <strong>{grams(detail.declared_weight_g)}</strong>, the booked weight or an earlier courier weight. The courier weighed it at{' '}
            <strong>{grams(detail.billed_weight_g)}</strong>, so Growcord Ship charged <strong>{inr(detail.billed_cost_minor)}</strong>{' '}
            for the difference, GST included.
            {Number(detail.refund_expected_minor) > 0 && <> Refund: <strong>{inr(detail.refund_expected_minor)}</strong>.</>}
          </div>
          ) : (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            You declared <strong>{grams(detail.declared_weight_g)}</strong>
            {Number(detail.volumetric_weight_g) > 0 && <> in a box that works out to <strong>{grams(detail.volumetric_weight_g)}</strong> by volume</>}
            , so <strong>{grams(detail.chargeable_declared_g)}</strong> was fair. The courier billed{' '}
            <strong>{grams(detail.billed_weight_g)}</strong> ({pct(detail.excess_pct_milli)} over) and charged{' '}
            <strong>{inr(detail.billed_cost_minor)}</strong> instead of <strong>{inr(detail.declared_cost_minor)}</strong>,{' '}
            <strong>{inr(detail.excess_minor)}</strong> extra.
            {Number(detail.refund_expected_minor) > 0 && <> Refund expected: <strong>{inr(detail.refund_expected_minor)}</strong>.</>}
          </div>
          )}

          {['open', 'disputing'].includes(detail.status) && (
            <div className="space-y-3">
              {/* WEIGHT-CLAIM-1 R4: a claim only where Growcord Ship can claim it from the courier; else the reason why. */}
              {claimMode && detail.status === 'open' && (dClaim?.can_claim ? (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
                  <strong>You can raise a claim.</strong>{claimByText(dClaim) ? ` ${claimByText(dClaim)}.` : ''}{' '}
                  Growcord Ship files it with the courier{needsText(needs) ? `, with what the courier asks for: ${needsText(needs)}.` : '.'}
                  <span className="block"><FieldError text={claimErrors.status} /></span>
                </div>
              ) : (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <strong>No claim on this charge.</strong> {noClaimText(dClaim)}
                </div>
              ))}
              {claimMode && detail.status === 'disputing' && claimedText(detail) && (
                <div className="text-sm text-gray-700">Your claim: <strong>{claimedText(detail)}</strong></div>
              )}
              {canClaimNow && (
                <ClaimFields
                  needs={needs}
                  evidencePhotos={oldPhotos}
                  draft={claimDraft}
                  onDraft={(patch) => { setClaimDraft((d) => ({ ...d, ...patch })); setClaimErrors({}); }}
                  shipmentId={detail.shipment_id}
                  errors={claimErrors}
                  onPhotos={setClaimPhotos}
                />
              )}
              <FilterBar>
                <Field label={canClaimNow ? 'Your reason' : 'Note / what you told the courier'}>
                  <TextInput value={actionNote} onChange={(e) => setActionNote(e.target.value)} placeholder="e.g. Weighed 205 g on our scale at dispatch" />
                  {canClaimNow && <FieldError text={claimErrors.reason} />}
                </Field>
                <Field label="Photo link (weighing slip, packed parcel)">
                  <TextInput value={photoUrl} onChange={(e) => setPhotoUrl(e.target.value)} placeholder="https://…" />
                </Field>
              </FilterBar>
              <div className="flex flex-wrap items-center gap-2">
                <Btn variant="outline" disabled={busy} onClick={addEvidence}><Camera className="h-4 w-4" />Add to evidence</Btn>
                {detail.status === 'open' && (
                  <>
                    {!claimMode ? (
                      <Btn variant="primary" disabled={busy} onClick={() => transition('disputing')}><ShieldAlert className="h-4 w-4" />Fight it</Btn>
                    ) : dClaim?.can_claim ? (
                      <Btn variant="primary" disabled={busy || !!claimNeeds} onClick={() => transition('disputing')}><ShieldAlert className="h-4 w-4" />Send the claim</Btn>
                    ) : null}
                    <Btn variant="outline" disabled={busy} onClick={() => transition('accepted')}>Accept the charge</Btn>
                  </>
                )}
                {detail.status === 'disputing' && !isGsDispute(detail) && !claimMode && (
                  <>
                    <Btn variant="success" disabled={busy} onClick={() => transition('won')}><CheckCircle2 className="h-4 w-4" />Courier refunded it</Btn>
                    <Btn variant="danger" disabled={busy} onClick={() => transition('lost')}>Courier said no</Btn>
                  </>
                )}
                {canClaimNow && claimNeeds && <span className="text-xs text-gray-500">Still needed: {claimNeeds.message}</span>}
              </div>
              {isGsDispute(detail) || claimMode ? (
                <p className="text-xs text-gray-500">
                  {claimMode
                    ? (detail.status === 'disputing'
                      ? 'Growcord Ship files your claim with the courier and you will see the outcome here. If the courier accepts it, the whole charge comes back to your wallet. You can still add evidence.'
                      : dClaim?.can_claim
                        ? `Send the claim gives Growcord Ship your reason${needsText(needs) ? `, ${needsText(needs)}` : ''} to file with the courier. Accept it if the weight is right.`
                        : 'This charge cannot be claimed from the courier, so it stands. Accept it to close it now.')
                    : detail.status === 'disputing'
                      ? 'Growcord Ship decides this dispute: you will see the outcome here. A refund goes back to your wallet. You can still add evidence.'
                      : 'Fight it sends your reason and evidence to Growcord Ship, which refunds the charge to your wallet or keeps it, with its note. Accept it if the weight is right.'}
                </p>
              ) : (
              <p className="text-xs text-gray-500">
                "Fight it" records your objection and the evidence you attached. File it in the courier's panel too and put their
                ticket number in the note. Winning records the refund you expect; the money landing in your courier wallet is not
                posted to your books automatically.
              </p>
              )}
            </div>
          )}

          {isGsDispute(detail) && ['won', 'lost'].includes(detail.status) && (
            <div className={`rounded-lg border px-3 py-2 text-sm ${detail.status === 'won' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
              {detail.status === 'won'
                ? `Growcord Ship refunded ${inr(detail.refund_expected_minor)} to your wallet.`
                : 'Growcord Ship kept the charge.'}
            </div>
          )}

          {detail.resolution_note && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">{detail.resolution_note}</div>
          )}

          {(detail.evidence ?? []).length > 0 && (
            <div>
              <div className="mb-1 text-sm font-medium text-gray-500">Evidence pack</div>
              <ul className="space-y-1 text-xs text-gray-700">
                {(detail.evidence ?? []).map((e: any, i: number) => (
                  <li key={i} className="flex items-start gap-2">
                    <Chip tone="neutral">{e.kind ?? 'note'}</Chip>
                    {e.attachment_id ? (
                      <button type="button" className="text-blue-600 underline" onClick={() => openShipmentPhoto(String(e.attachment_id)).catch((err: any) => setMsg(err?.response?.data?.message ?? err.message))}>
                        Open the photo
                      </button>
                    ) : e.url ? <a href={e.url} target="_blank" rel="noreferrer" className="text-blue-600 underline break-all">{e.url}</a> : <span>{e.text}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(detail.timeline ?? []).length > 0 && (
            <div>
              <div className="mb-1 text-sm font-medium text-gray-500">What happened</div>
              <ul className="list-disc space-y-1 pl-4 text-xs text-gray-600">
                {(detail.timeline ?? []).map((e: any, i: number) => (
                  <li key={i}>{e.event}{e.note ? `: ${e.note}` : ''}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* ── The queue ──────────────────────────────────────────────────── */}
      {only && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          <span className="min-w-0 flex-1">
            {providerLabel(only)} only.{gsOnly ? ` ${GS_RULE_SHORT}` : ''}
            {gsOnly && <InfoTip className="ml-1" text={gsWindowRule(config?.windowDays)} />}
          </span>
          <button type="button" className="font-medium underline" onClick={() => { const next = new URLSearchParams(params); next.delete('courier'); setParams(next, { replace: true }); }}>Show every courier</button>
        </div>
      )}
      <FilterBar>
        <Field label="Show">
          <SelectInput value={status} onChange={(e) => { setStatus(e.target.value); reload(e.target.value); }}>
            {STATUS_FILTERS.map((f) => <option key={f.v} value={f.v}>{f.label}</option>)}
          </SelectInput>
        </Field>
      </FilterBar>

      <TableShell>
        <table className="w-full text-sm">
          <THead>
            <Th>Parcel</Th><Th>Courier</Th>
            <Th num>{gsOnly ? 'Charged at before' : 'You declared'}</Th><Th num>By volume</Th><Th num>{gsOnly ? 'Courier weight' : 'They billed'}</Th>
            <Th num>Over by</Th><Th num>{gsOnly ? 'Our charge' : 'Extra charge'}</Th>
            <Th>{gsOnly ? 'Claim by' : 'Deadline'}</Th><Th>Status</Th><Th><span className="sr-only">Action</span></Th>
          </THead>
          <TBody>
            {list == null ? (
              <EmptyRow colSpan={10}>Loading disputes…</EmptyRow>
            ) : list.filter(isOnly).length === 0 ? (
              <EmptyRow colSpan={10}>
                <EmptyState
                  title="No weight disputes"
                  description="Upload your courier's weight-reconciliation report above and we will check every parcel against the weight you declared."
                />
              </EmptyRow>
            ) : list.filter(isOnly).map((d) => (
              <Tr key={d.id} className="cursor-pointer" onClick={() => openDetail(d.id)}>
                <Td className="font-mono text-xs">
                  {d.awb || '—'}
                  {d.order_number && <span className="block text-gray-400">{d.order_number}</span>}
                </Td>
                <Td>{d.courier || '—'}</Td>
                <Td num muted>{grams(d.declared_weight_g)}</Td>
                <Td num muted>{grams(d.volumetric_weight_g)}</Td>
                <Td num>{grams(d.billed_weight_g)}</Td>
                <Td num className={Number(d.excess_pct_milli) >= 50000 ? 'text-red-600 font-semibold' : ''}>{pct(d.excess_pct_milli)}</Td>
                <Td num className="font-semibold">{inr(ourCharge(d))}</Td>
                <Td><RowDeadline d={d} /></Td>
                <Td><Chip tone={STATUS_TONE[d.status] ?? 'neutral'}>{STATUS_LABEL[d.status] ?? d.status}</Chip></Td>
                <Td>
                  {d.status === 'open' && (claimOf(d) ? !!claimOf(d)?.can_claim : isGsDispute(d)) && (
                    <Btn size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); openDetail(d.id); }}>
                      <ShieldAlert className="h-4 w-4" />{claimOf(d) ? 'Raise a claim' : 'Dispute'}
                    </Btn>
                  )}
                </Td>
              </Tr>
            ))}
          </TBody>
        </table>
      </TableShell>

      {/* ── Per-courier scoreboard ─────────────────────────────────────── */}
      {(summary?.byCourier ?? []).length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-800">Which couriers over-bill you most?</h3>
          <TableShell>
            <table className="w-full text-sm">
              <THead>
                <Th>Courier</Th><Th num>Disputes</Th><Th num>Still winnable</Th>
                <Th num>Recovered</Th><Th num>Paid anyway</Th>
                <Th num>Avg extra</Th><Th num>Avg over-charge</Th><Th num>Win rate</Th>
              </THead>
              <TBody>
                {(summary?.byCourier ?? []).map((c) => (
                  <Tr key={c.courier}>
                    <Td>{c.courier}</Td>
                    <Td num>{c.disputes}</Td>
                    <Td num className={Number(c.atStakeMinor) > 0 ? 'text-amber-700 font-semibold' : ''}>{inr(c.atStakeMinor)}</Td>
                    <Td num className="text-emerald-700">{inr(c.recoveredMinor)}</Td>
                    <Td num className={Number(c.writtenOffMinor) > 0 ? 'text-red-600' : ''}>{inr(c.writtenOffMinor)}</Td>
                    <Td num muted>{inr(c.avgExcessMinor)}</Td>
                    <Td num muted>{c.avgExcessPct?.toFixed(1)}%</Td>
                    <Td num>{c.winRatePct == null ? '—' : `${c.winRatePct}%`}</Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
        </div>
      )}
    </Page>
  );
};

export default WeightDisputes;
