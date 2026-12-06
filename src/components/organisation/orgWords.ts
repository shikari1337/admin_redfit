/**
 * The organisation screens' words (INTL-ADMIN-1): a store's form, its country's name, the switcher's label, money in
 * its own currency, how long work has waited. Plain functions with light imports, so the admin's shell (the header's
 * switcher) can use them without pulling the dashboards in.
 */
import { fmtCurrencyMinor } from '@/lib/money';
import type { Money } from '@/lib/v2/money';
import type { OrgStore } from '@/lib/v2/org';

/** A store's form in plain words: a home store (it holds the stock and the books) or a country store. */
export function formLabel(form: string): string {
  if (form === 'operating') return 'Home store';
  if (form === 'shopfront') return 'Country store';
  return form ? form.charAt(0).toUpperCase() + form.slice(1).replace(/_/g, ' ') : 'Not stated';
}

/** A country's name from its ISO code, in the browser's own words (Intl), else the code as it came. */
export function countryName(iso2: string | null | undefined): string {
  if (!iso2) return 'Not set';
  try {
    return new Intl.DisplayNames(undefined, { type: 'region' }).of(iso2.toUpperCase()) ?? iso2;
  } catch {
    return iso2;
  }
}

/** The switcher's words for a store: its name and whether it is the home store or a country store. */
export function storeChoiceLabel(s: OrgStore): string {
  if (s.form === 'operating') return `${s.name} (home store)`;
  if (s.form === 'shopfront') return s.country ? `${s.name} (country store, ${countryName(s.country)})` : `${s.name} (country store)`;
  return s.name;
}

/** An amount in the currency the answer gives it in. */
export function moneyText(m: Money | null | undefined): string {
  if (!m) return 'Not given';
  return fmtCurrencyMinor(m.minor, m.currency);
}

/** Several totals, one per currency; "None" when no store answered. */
export function moneyListText(list: readonly Money[]): string {
  return list.length ? list.map(moneyText).join(' and ') : 'None';
}

/** How long the oldest order has waited: hours under two days, then days. */
export function waitText(hours: number | null): string {
  if (hours === null) return 'Nothing waiting';
  if (hours < 48) return `${hours.toLocaleString('en-IN', { maximumFractionDigits: 1 })} hours`;
  return `${(hours / 24).toLocaleString('en-IN', { maximumFractionDigits: 1 })} days`;
}
