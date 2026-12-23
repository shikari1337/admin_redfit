import type { CsvColumn } from '@/lib/csv';
import { GROUP_INFO, SEARCH_GROUP_INFO, type FocusRow, type SearchDemandRow } from '@/lib/inventoryFocus';
import { todayIso } from '@/utils/date';

/**
 * The CSV columns of a Product focus read (the shared client CSV path, lib/csv.ts, writes the file). Money is in
 * rupees as the server answers it; shares are percentages with one decimal.
 */
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '' : Math.round(Number(v) * 1000) / 10);

export const FOCUS_CSV: CsvColumn<FocusRow>[] = [
  { key: 'sku', label: 'SKU' },
  { key: 'name', label: 'Product' },
  { key: 'variant', label: 'Variant' },
  { key: 'brand', label: 'Brand' },
  { key: 'category', label: 'Category' },
  { key: 'group', label: 'Focus', format: (r) => GROUP_INFO[r.group]?.label ?? r.group },
  { key: 'stock', label: 'Stock' },
  { key: 'mrp', label: 'MRP' },
  { key: 'price', label: 'Selling price' },
  { key: 'retail_value', label: 'Stock value at selling price' },
  { key: 'units', label: 'Units sold' },
  { key: 'orders', label: 'Orders' },
  { key: 'sales', label: 'Sales' },
  { key: 'per_day', label: 'Sold a day' },
  { key: 'cover_days', label: 'Days stock lasts' },
  { key: 'last_sold', label: 'Last sale' },
  { key: 'days_since_sale', label: 'Days since last sale' },
  { key: 'suggest_units', label: 'Suggested units' },
  { key: 'views', label: 'Views' },
  { key: 'visits', label: 'Visits' },
  { key: 'cart_visits', label: 'Visits that added to cart' },
  { key: 'search_visits', label: 'Visits shown it in search' },
  { key: 'search_opens', label: 'Visits that opened it from search' },
  { key: 'view_to_cart', label: 'View to cart %', format: (r) => pct(r.view_to_cart) },
  { key: 'visit_to_order', label: 'Visit to order %', format: (r) => pct(r.visit_to_order) },
  { key: 'open_rate', label: 'Search open %', format: (r) => pct(r.open_rate) },
  { key: 'expiry_nearest', label: 'Nearest expiry', format: (r) => r.expiry?.nearest ?? '' },
  { key: 'expiry_units', label: 'Units expiring', format: (r) => r.expiry?.units ?? '' },
  { key: 'expiry_unsold', label: 'Units that may not sell before expiry', format: (r) => r.expiry?.unsold_units ?? '' },
];

/** What a distributor needs to fill an order (Reorder, From sales). */
export const BUY_CSV: CsvColumn<FocusRow>[] = [
  { key: 'sku', label: 'SKU' },
  { key: 'name', label: 'Product' },
  { key: 'variant', label: 'Variant' },
  { key: 'brand', label: 'Brand' },
  { key: 'group', label: 'Focus', format: (r) => GROUP_INFO[r.group]?.label ?? r.group },
  { key: 'stock', label: 'Stock' },
  { key: 'per_day', label: 'Sold a day' },
  { key: 'cover_days', label: 'Days stock lasts' },
  { key: 'suggest_units', label: 'Suggested units' },
  { key: 'mrp', label: 'MRP' },
  { key: 'price', label: 'Selling price' },
];

export const SEARCH_CSV: CsvColumn<SearchDemandRow>[] = [
  { key: 'query', label: 'Search words' },
  { key: 'group', label: 'Group', format: (r) => SEARCH_GROUP_INFO[r.group]?.label ?? r.group },
  { key: 'visits', label: 'Visits that searched' },
  { key: 'zero_visits', label: 'Visits shown nothing' },
  { key: 'opened_visits', label: 'Visits that opened a result' },
  { key: 'open_rate', label: 'Open %', format: (r) => pct(r.open_rate) },
  { key: 'products', label: 'Products opened', format: (r) => (r.products ?? []).map((p) => `${p.sku} ${p.name} (${p.visits})`).join('; ') },
];

export const csvName = (what: string): string => `${what}-${todayIso()}.csv`;
