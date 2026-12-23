/**
 * RESTOCK-PO-1, Reorder, From sales: what the tick boxes share, with no import at all, so FocusTable can carry ticks
 * without pulling the draft block (api, auth, dialogs) into its module graph. In use the rows are `FocusRow`
 * (DraftFromSales keeps the ticks, FocusTable shows them).
 */

/** The most lines one draft takes (make api/reorder.rs DRAFT_LINES_MAX). */
export const DRAFT_LINES_MAX = 500;

/** A row that can be ticked: one variation of this store. */
export interface PickRow {
  variation_id: string;
}

/** A ticked product and its units as typed (they start at the suggested units). */
export interface DraftPick<R extends PickRow = PickRow> {
  row: R;
  units: string;
}

/** The ticked products of the draft orders, at most DRAFT_LINES_MAX. */
export interface DraftPicks<R extends PickRow = PickRow> {
  /** In the order they were ticked. */
  list: DraftPick<R>[];
  size: number;
  isPicked: (r: R) => boolean;
  /** Tick or untick one product; a tick past the cap is ignored. */
  toggle: (r: R, on: boolean) => void;
  /** Tick these rows, stopping at the cap: how many were ticked, and how many the cap left out. */
  add: (rows: R[]) => { added: number; full: number };
  setUnits: (variationId: string, units: string) => void;
  /** Untick these products. */
  drop: (variationIds: string[]) => void;
  clear: () => void;
}

/**
 * Who may make draft orders: the draft route's own gates (make api/reorder.rs, `purchasing.manage` with the Inventory
 * and Purchasing modules). The button and the row ticks use this one answer.
 */
export const canDraftOrders = (hasPerm: (perm: string) => boolean, canAccess: (module: string) => boolean): boolean =>
  hasPerm('purchasing.manage') && canAccess('purchasing') && canAccess('inventory');
