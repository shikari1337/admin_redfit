/**
 * A person's phone and e-mail as people read them and as links (USERS-1): the dial code with its plus, then the
 * number; `tel:` and `mailto:` links built from the same values. One place for the Staff list, the customer page
 * and the wholesale (B2B) screens, which each wrote `dial_code + ' ' + phone` by hand before.
 */

/** `+91 9876543210`: the dial code (a plus added when it has none) and the number; '' without a number. */
export function phoneText(dial?: string | null, phone?: string | null): string {
  const p = String(phone ?? '').trim();
  if (!p) return '';
  if (p.startsWith('+')) return p;
  const d = String(dial ?? '').trim();
  if (!d) return p;
  return `${d.startsWith('+') ? d : `+${d}`} ${p}`;
}

/** A `tel:` link for the same number (digits and the plus only), or '' without a number. */
export function telHref(dial?: string | null, phone?: string | null): string {
  const t = phoneText(dial, phone).replace(/[^\d+]/g, '');
  return t ? `tel:${t}` : '';
}

/** A `mailto:` link, or '' without an address. */
export function mailtoHref(email?: string | null): string {
  const e = String(email ?? '').trim();
  return e ? `mailto:${e}` : '';
}

/** A contact as the trade rows carry it (USERS-1 contract 3): `{name, email, phone, dial_code} | null`. */
export interface PersonContact {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  dial_code?: string | null;
}

/** The contact's words for a search box: name, e-mail and phone. */
export function contactSearchText(c?: PersonContact | null): string {
  if (!c) return '';
  return [c.name, c.email, c.phone, phoneText(c.dial_code, c.phone)].filter(Boolean).join(' ');
}
