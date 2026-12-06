/**
 * The organisation screens' words (INTL-ADMIN-1): a store's form, its country's name, the switcher's label, money in
 * its own currency, how long work has waited. Plain functions with light imports, so the admin's shell (the header's
 * switcher) can use them without pulling the dashboards in.
 */
import { formatMoney, type Money } from '@/lib/v2/money';
import type { OrgStore } from '@/lib/v2/org';
import { formatCarrierWhen } from '@/utils/date';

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

/** An amount in the currency the answer gives it in, with that currency's own minor digits (review 1 N3). */
export function moneyText(m: Money | null | undefined): string {
  if (!m) return 'Not given';
  return formatMoney(m);
}

/** A language tag ("en-SG") in the browser's own words ("English (Singapore)"), else the tag as it came. */
export function languageName(tag: string | null | undefined): string {
  if (!tag) return '';
  try {
    return new Intl.DisplayNames(undefined, { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** What an address's role does (KERN-STORE-1 section 2), in plain words; any other word is shown as it came. */
export function roleWords(role: string): string {
  if (role === 'canonical') return 'Main address';
  if (role === 'alias') return 'Alias, sends visitors to the main address';
  if (role === 'redirect') return 'Redirect, sends visitors to the main address';
  if (role === 'fallback') return 'Fallback, serves but hidden from search engines';
  return role;
}

/** An address as people type it: the host and, when there is one, its path. */
export function addressText(h: { host: string; path_prefix?: string | null }): string {
  return `${h.host}${h.path_prefix ?? ''}`;
}

/**
 * A time the server sends as a wall clock with no zone (`set_at`, `since`: the home store's clock), shown exactly as
 * written and never moved into the browser's zone (review 1 N5), by the admin's one reader of such strings
 * (`formatCarrierWhen`, utils/date.ts).
 */
export function wallTimeText(value: string | null | undefined): string {
  return value ? formatCarrierWhen(value, 'Not given') : '';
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
