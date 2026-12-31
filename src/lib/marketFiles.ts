/**
 * MKT-FILES-22DEC: the marketplace sheets of a channel that bills the buyer itself (Tata 1mg's orders sheet,
 * HealthMug's orders sheet and product list). Orders are made at the CHANNEL's figures, line for line as its sheet
 * (owner, 22 Dec 2026 17:40 IST). Pure readers of the server's answers (growcord-rs .runs/MKT-FILES-22DEC/CONTRACT.md,
 * sections 1 to 4) for the Daily files and SKU mapping screens. A field the server did not send reads as null, so a
 * screen shows nothing rather than a wrong figure. Money arrives in rupees (a wire Money is normalised by lib/v2/http.ts).
 */
import { TATA, type SheetRow } from './tata1mg.ts';
import { billDay } from './tataMarg.ts';

export const HEALTHMUG = 'healthmug';

/** The channel's words on the screen: its short name, and what it calls its order and its bill. */
export function channelWords(platformCode: string | null | undefined, displayName?: string | null) {
  const name = platformCode === TATA ? '1mg' : platformCode === HEALTHMUG ? 'HealthMug' : displayName?.trim() || 'Marketplace';
  return {
    name,
    orderNo: `${name} order no.`,
    // HealthMug's sheet calls its bill an invoice (Invoice Number, Invoice Date); 1mg's a bill (BILL NO., BILL DATE).
    billNo: platformCode === HEALTHMUG ? `${name} invoice no.` : `${name} bill no.`,
  };
}

const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const count = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && Number.isInteger(n) && n >= 0 ? n : null;
};
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter((s): s is string => s !== null) : []);
const flag = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

/** A calendar day written YYYY-MM-DD (the server's own reading of a bill date, lib/tataMarg.ts billDay). */
export const isDay = (v: unknown): v is string => typeof v === 'string' && billDay(v) === v;

/** CONTRACT 1: what the file config's `orders` says about a channel's order sheet. */
export interface OrderTerms {
  /** The channel bills the buyer (1mg, HealthMug): its sheet goes through the order plan, with its bill on each order. */
  billedOutside: boolean;
  /** The first bill date to process; null = not set, and processing is refused. */
  processFrom: string | null;
  /** The pack suffix rule (HealthMug "_N"), shown only. */
  packPattern: string | null;
}

export function orderTerms(orders: unknown): OrderTerms {
  const o = (orders && typeof orders === 'object' ? orders : {}) as Record<string, unknown>;
  return {
    billedOutside: o.billed_outside === true,
    processFrom: isDay(o.process_from) ? o.process_from : null,
    packPattern: text(o.pack_pattern),
  };
}

/** CONTRACT 2: an order's (or the totals') figures as it will be created, and the file's own sum beside them. */
export interface SheetMoney {
  mrp: number | null; discount: number | null; tax: number | null; total: number | null;
  fileTotal: number | null;
  /** The total equals the file's; null when the server did not say. */
  matches: boolean | null;
}

export function sheetMoney(v: unknown): SheetMoney {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    mrp: num(o.mrp_total), discount: num(o.discount), tax: num(o.tax), total: num(o.total),
    fileTotal: num(o.file_total), matches: flag(o.matches),
  };
}

/** CONTRACT 2: bills dated before the first bill date to process (counted, never orders). */
export function historyCounts(v: unknown): { bills: number; lines: number } | null {
  if (!v || typeof v !== 'object') return null;
  const h = v as Record<string, unknown>;
  const bills = count(h.bills), lines = count(h.lines);
  return bills === null || lines === null ? null : { bills, lines };
}

export interface MarketReturnItem {
  /** Empty when the reader could not take the line (BR sends such a line with its reason in `problem`). */
  orderRef: string; billNo: string | null; linked: boolean;
  returnId: string | null; returnNumber: string | null;
  units: number | null; mrp: number | null; unitPrice: number | null; fileAmount: number | null; problem: string | null;
}

export interface MarketReturns {
  lines: number | null; units: number | null;
  linked: { returns: number | null; lines: number | null; units: number | null; fileAmount: number | null };
  unlinked: { lines: number | null; units: number | null; fileAmount: number | null };
  /** At most 200, unlinked first (the server's order). */
  items: MarketReturnItem[];
}

/** CONTRACT 3: the returns block of the plan and of the create answer; null when the server sent none. */
export function marketReturns(v: unknown): MarketReturns | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, any>;
  const linked = (r.linked && typeof r.linked === 'object' ? r.linked : {}) as Record<string, unknown>;
  const unlinked = (r.unlinked && typeof r.unlinked === 'object' ? r.unlinked : {}) as Record<string, unknown>;
  return {
    lines: count(r.lines), units: count(r.units),
    linked: { returns: count(linked.returns), lines: count(linked.lines), units: count(linked.units), fileAmount: num(linked.file_amount) },
    unlinked: { lines: count(unlinked.lines), units: count(unlinked.units), fileAmount: num(unlinked.file_amount) },
    // A line the reader refused has no order number but carries its reason: listed, never dropped.
    items: (Array.isArray(r.items) ? r.items : [])
      .filter((i: unknown) => i && typeof i === 'object'
        && (text((i as Record<string, unknown>).order_ref) || text((i as Record<string, unknown>).problem)))
      .map((i: Record<string, unknown>) => ({
        orderRef: text(i.order_ref) ?? '', billNo: text(i.bill_no), linked: i.linked === true,
        returnId: text(i.return_id), returnNumber: text(i.return_number), units: count(i.units),
        mrp: num(i.mrp), unitPrice: num(i.unit_price), fileAmount: num(i.file_amount), problem: text(i.problem),
      })),
  };
}

/**
 * A plan line as the sheet reads it. The server gives a pack line's MRP and price per piece (MRP / N, the gross over
 * the units) beside the sheet's quantity in packs; the sheet states them per pack. Here a pack line is per pack again,
 * so Price x Quantity is the sheet's gross, and the Amount when it carries no further discount. The pack MRP is exact
 * from the line's own MRP discount (MRP x Quantity = Amount + Discount); the pack price is Amount / Quantity when the
 * per-piece price is that, rounded up to the paisa, else the per-piece price times N.
 */
export interface SheetLine {
  mrp: number | null; price: number | null; quantity: number | null;
  /** Pieces in a pack; 1 for a single. */
  packSize: number;
  units: number | null; discount: number | null; amount: number | null;
}

const paise = (v: number) => Math.round(v * 100);

export function sheetLine(v: unknown): SheetLine {
  const l = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const size = Math.max(1, count(l.pack_size) ?? 1);
  const quantity = num(l.quantity), amount = num(l.line_total), discount = num(l.discount);
  const pieceMrp = num(l.mrp), piecePrice = num(l.unit_price);
  const units = count(l.units) ?? (quantity !== null ? quantity * size : null);
  if (size === 1) return { mrp: pieceMrp, price: piecePrice, quantity, packSize: 1, units, discount, amount };
  const q = quantity !== null && quantity > 0 ? quantity : null;
  const mrp = q !== null && amount !== null && discount !== null && paise(amount + discount) % q === 0
    ? paise(amount + discount) / q / 100
    : pieceMrp !== null ? paise(pieceMrp * size) / 100 : null;
  let price = piecePrice !== null ? paise(piecePrice * size) / 100 : null;
  if (price !== null && q !== null && amount !== null && paise(amount) % q === 0) {
    const flat = paise(amount) / q;
    const over = paise(price) - flat;
    if (over >= 0 && over <= size - 1) price = flat / 100;
  }
  return { mrp, price, quantity, packSize: size, units, discount, amount };
}

/** What processing the file would do: new orders, and the return lines it holds (linked are raised on the desk,
 *  unlinked kept as bill references). Nothing to process when both are 0. */
export function processCounts(plan: unknown): { orders: number; returns: number } {
  const p = (plan && typeof plan === 'object' ? plan : {}) as Record<string, any>;
  return { orders: count(p.totals?.orders) ?? 0, returns: marketReturns(p.returns)?.lines ?? 0 };
}

/** True when the plan says an order, or the whole file, does not add up to the file's own figures. */
export function anyMismatch(plan: unknown): boolean {
  const p = (plan && typeof plan === 'object' ? plan : {}) as Record<string, any>;
  const orders: unknown[] = Array.isArray(p.orders) ? p.orders : [];
  return sheetMoney(p.totals).matches === false || orders.some((o) => sheetMoney(o).matches === false);
}

/**
 * An order HELD for the store to fix (BO rule of 22 Dec, 1mg and HealthMug): an order with a line problem (an unknown
 * SKU, a bad figure, two bills, a total not matching the sheet, already on the 1mg register). It is not created; every
 * other order of the sheet is, and a later sheet creates it once fixed. Its problems are not the plan's `problems`.
 */
export interface HeldOrder {
  channelOrderNo: string; billNo: string | null; billDate: string | null;
  rows: number[]; lines: number | null; fileTotal: number | null;
  /** The server's own words, in sheet order. */
  problems: string[];
}

export function heldOrders(v: unknown): HeldOrder[] {
  return (Array.isArray(v) ? v : [])
    .filter((h): h is Record<string, unknown> => !!h && typeof h === 'object' && text((h as Record<string, unknown>).channel_order_no) !== null)
    .map((h) => ({
      channelOrderNo: text(h.channel_order_no) as string,
      billNo: text(h.bill_no), billDate: text(h.bill_date),
      rows: (Array.isArray(h.rows) ? h.rows : []).map(count).filter((n): n is number => n !== null),
      lines: count(h.lines), fileTotal: num(h.file_total),
      problems: (Array.isArray(h.problems) ? h.problems : [])
        .map((p) => (typeof p === 'string' ? text(p) : p && typeof p === 'object' ? text((p as Record<string, unknown>).message) : null))
        .filter((m): m is string => m !== null),
    }));
}

/** How many orders (and their sheet lines) are held: the totals' own count, else the listed ones. */
export function heldCount(plan: unknown): { orders: number; lines: number } {
  const p = (plan && typeof plan === 'object' ? plan : {}) as Record<string, any>;
  const t = (p.totals?.held && typeof p.totals.held === 'object' ? p.totals.held : {}) as Record<string, unknown>;
  const listed = heldOrders(p.held);
  return {
    orders: count(t.orders) ?? listed.length,
    lines: count(t.lines) ?? listed.reduce((s, h) => s + (h.lines ?? h.rows.length), 0),
  };
}

/** The line said after processing when orders were held. Empty when none was. */
export function heldSentence(orders: number): string {
  if (orders <= 0) return '';
  const one = orders === 1;
  return `${orders} order${one ? '' : 's'} held, nothing created for ${one ? 'it' : 'them'}. Fix ${one ? 'it' : 'them'} and upload the sheet again.`;
}

/** CONTRACT 4: the answer of the list step (mappings from the channel's product list). */
export function productListCounts(v: unknown) {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    dryRun: r.dry_run === true, rows: count(r.rows), ours: count(r.ours), packs: count(r.packs),
    newMappings: count(r.new_mappings), updated: count(r.updated),
    switchedOn: count(r.switched_on), switchedOff: count(r.switched_off),
    notOurs: count(r.not_ours), notOursCodes: texts(r.not_ours_codes),
  };
}

/** CONTRACT 4: the summary of the stock file made from the channel's product list. */
export function stockListSummary(v: unknown) {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    rows: count(r.rows), ours: count(r.ours), notOurs: count(r.not_ours), zeroRows: count(r.zero_rows),
    packs: count(r.packs), priceAboveMrp: count(r.price_above_mrp), priceAboveMrpCodes: texts(r.price_above_mrp_codes),
    sharePct: num(r.share_pct),
  };
}

/** A worksheet read by lib/tataTemplate.ts sellerFile as plain text rows. A formula, boolean or error cell is not a
 *  plain value and reads as blank; a missing cell reads as blank. */
export function sheetTable(rows: SheetRow[]): string[][] {
  return rows.map((row) => {
    const skip = new Set(row.nonLiteral ?? []);
    return Array.from(row.cells, (c, i) => (typeof c === 'string' && !skip.has(i) ? c : ''));
  });
}

/** The first table whose header row names `column` (any case, outer spaces and a BOM ignored), else the first. */
export function tableWithColumn(tables: string[][][], column: string): string[][] {
  const want = column.trim().toLowerCase();
  const has = (t: string[][]) => (t[0] ?? []).some((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase() === want);
  return tables.find(has) ?? tables[0] ?? [];
}

/** MKT-RULES-30DEC C2: whether the channel's stock file waits for the day's orders (`stock_file` of the file config). */
export interface StockGate {
  /** The server says the rule applies and the file is not available yet. */
  locked: boolean;
  /** The server's own sentence; null when the file is not locked or it sent none. */
  message: string | null;
}

/** A server that sends no `stock_file` means no gate. */
export function stockGate(v: unknown): StockGate {
  const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const locked = flag(s.required) === true && flag(s.available) === false;
  return { locked, message: locked ? text(s.message) : null };
}

/**
 * CHANNEL-STEPS-31DEC: what an order sheet's cancelled, returned, refunded and delivered lines change on orders already
 * held (the server's `changes`, null when the sheet says nothing but new orders). `items` keeps the server's own keys.
 */
export interface SheetChange {
  row: number | null; orderRef: string; orderNumber: string | null; said: string;
  from: string | null; to: string | null; action: string | null; outcome: string; message: string | null;
}
export interface SheetChangeCounts {
  cancelled: number; returned: number; delivered: number; unchanged: number; notHeld: number; problems: number;
}

export function changeCounts(v: unknown): SheetChangeCounts | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  return {
    cancelled: count(c.cancelled) ?? 0, returned: count(c.returned) ?? 0, delivered: count(c.delivered) ?? 0,
    unchanged: count(c.unchanged) ?? 0, notHeld: count(c.not_held) ?? 0, problems: count(c.problems) ?? 0,
  };
}

/** Problems first, then what cancels, returns and delivers, then the lines that change nothing. */
const changeRank = (c: SheetChange) => (c.outcome === 'problem' ? 0
  : c.action === 'cancel' ? 1 : c.action === 'return' ? 2 : c.action === 'deliver' ? 3 : c.outcome === 'not_held' ? 4 : 5);

export function sheetChanges(v: unknown) {
  const counts = changeCounts(v);
  if (!counts) return null;
  const c = v as Record<string, unknown>;
  const items: SheetChange[] = (Array.isArray(c.items) ? c.items : [])
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
    .map((i) => ({
      row: count(i.row), orderRef: text(i.order_ref) ?? '', orderNumber: text(i.order_number), said: text(i.said) ?? '',
      from: text(i.from), to: text(i.to), action: text(i.action), outcome: text(i.outcome) ?? '', message: text(i.message),
    }))
    .sort((a, b) => changeRank(a) - changeRank(b) || (a.row ?? 0) - (b.row ?? 0));
  return { ...counts, items, unknownWords: texts(c.unknown_words) };
}

/** How many orders the sheet will change (or changed): cancelled, returned and delivered. */
export function changeTotal(v: unknown): number {
  const c = changeCounts(v);
  return c ? c.cancelled + c.returned + c.delivered : 0;
}

/** The six counts in plain words; `done` once the sheet has been applied. */
export function changeCountWords(c: SheetChangeCounts, done: boolean): Array<[string, number]> {
  return [
    [done ? 'Cancelled' : 'To be cancelled', c.cancelled],
    [done ? 'Returns raised' : 'Returns to be raised', c.returned],
    [done ? 'Marked delivered' : 'To be marked delivered', c.delivered],
    ['No change needed', c.unchanged],
    ['Not in your orders', c.notHeld],
    ['Need your attention', c.problems],
  ];
}

/**
 * The order changes named beside the sheet's return lines: the returns among the changes are those same lines, so they
 * are left out when the lines are already counted.
 */
export function otherChanges(v: unknown, returnLines: number): number {
  return changeTotal(v) - (returnLines ? changeCounts(v)?.returned ?? 0 : 0);
}
