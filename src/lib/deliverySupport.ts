import { CUSTOMER_ANSWER_WORDS } from '../components/shipments/shipmentFacts';

/** The store can see a delivery action and public case summary. Courier emails stay in the support service. */
const CUSTOMER_ACTIONS: Record<string, string> = {
  self_pickup: 'Asked to collect the parcel in person',
  courier_contact: 'Asked for help contacting the courier',
  reattempt: 'Requested another delivery attempt',
  change_phone: 'Requested a new delivery number',
  change_address: 'Requested a delivery address change',
  not_attempted: CUSTOMER_ANSWER_WORDS.not_attempted,
  refused: CUSTOMER_ANSWER_WORDS.refused,
  reschedule: CUSTOMER_ANSWER_WORDS.reschedule,
};
export const SYNC_PAGE_SIZE = 20;
const OUTCOMES = ['updated', 'unchanged', 'skipped', 'failed'] as const;
export type SyncOutcome = typeof OUTCOMES[number];

export function syncResults(response: unknown, requested: string[]): Map<string, SyncOutcome> {
  const result = new Map<string, SyncOutcome>();
  const rows = Array.isArray(response) ? response : (response as { items?: unknown })?.items;
  const invalid = () => new Error('Some courier status checks could not be confirmed. Reload the list to see the recorded status.');
  if (!Array.isArray(rows) || requested.length === 0 || requested.length > SYNC_PAGE_SIZE) throw invalid();
  const wanted = new Set(requested);
  for (const row of rows) {
    if (!wanted.has(row?.id) || !OUTCOMES.includes(row.outcome)) throw invalid();
    wanted.delete(row.id);
    result.set(row.id, row.outcome);
  }
  if (wanted.size) throw invalid();
  return result;
}

interface Ticket {
  id: string;
  attempt: number;
  status: string;
  courierRef: string | null;
  raisedAt: string | null;
  updatedAt: string | null;
  update: string | null;
  email: boolean;
}
const iso = (s: unknown) => typeof s === 'string' && Number.isFinite(Date.parse(s)) ? s : null;
const ref = (s: unknown) => typeof s === 'string' && /^[\w./:# -]{1,100}$/.test(s) ? s : null;
const sentence = (s: unknown) => typeof s === 'string' && s.length <= 320 && !/[<>\r\n@]|https?:\/\//i.test(s) ? s : null;
const statuses = new Set(['queued', 'sending', 'raised', 'needs_hand', 'answered', 'failed', 'closed']);

/** Accept only the narrow, server-curated fields, never provider payloads or message bodies. */
export function deliverySupportOf(data: unknown) {
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d?.cases)) throw new Error('The delivery history is unavailable.');
  const cases: Ticket[] = d.cases.map((c) => {
    if (typeof c?.id !== 'string' || !Number.isInteger(c.attempt) || c.attempt < 1) {
      throw new Error('A courier ticket could not be read.');
    }
    return {
      id: c.id, attempt: c.attempt, status: statuses.has(c.status) ? c.status : 'unknown',
      courierRef: ref(c.courier_ref), raisedAt: iso(c.raised_at), updatedAt: iso(c.updated_at),
      email: c.channel === 'email', update: sentence(c.update),
    };
  });
  const action = typeof d.customer_action === 'string' && Object.prototype.hasOwnProperty.call(CUSTOMER_ACTIONS, d.customer_action)
    ? CUSTOMER_ACTIONS[d.customer_action] : null;
  return {
    cases: cases.sort((a, b) => b.attempt - a.attempt || (b.updatedAt || '').localeCompare(a.updatedAt || '')),
    enabled: d.enabled === true,
    emailEscalation: d.email_escalation === true,
    whatsapp: d.whatsapp_updates === true,
    pickup: d.self_pickup === true,
    contact: d.courier_contact === true,
    action, actionCode: action ? d.customer_action as string : null,
    actionAt: iso(d.customer_at),
  };
}

// Optional requests do not settle a failed attempt. Keep them separate from
// ndrCustomerAnswerOf, which drives the store's retry controls.
export function deliveryRequestOf(shipment: any) {
  const p = shipment?.providerData ?? shipment?.provider_data;
  const request = p?.ndr_help_request ?? p?.ndrHelpRequest;
  const at = iso(request?.at);
  const action = request?.action;
  if (!at || (action !== 'self_pickup' && action !== 'courier_contact')) return null;
  return { title: CUSTOMER_ACTIONS[action], at };
}

export type DeliverySupport = ReturnType<typeof deliverySupportOf>;
