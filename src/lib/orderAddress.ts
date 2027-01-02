/**
 * The street and the town of an order's address, one definition (CHANNEL-MONEY-2JAN A).
 *
 * A website order holds `address` and `district` (beside `addressLine1` and `city`); a marketplace order holds only
 * `addressLine1` and `city`. A screen that reads one pair alone prints the other kind of order without its street and
 * town, so every screen asks here.
 */
export interface OrderAddressParts {
  address?: string | null;
  addressLine1?: string | null;
  address_line1?: string | null;
  district?: string | null;
  city?: string | null;
}

const firstFilled = (...values: unknown[]): string => {
  for (const v of values) if (typeof v === 'string' && v.trim()) return v;
  return '';
};

export const orderStreet = (a: OrderAddressParts | null | undefined): string =>
  firstFilled(a?.address, a?.addressLine1, a?.address_line1);

export const orderTown = (a: OrderAddressParts | null | undefined): string =>
  firstFilled(a?.district, a?.city);

/** The phone an order's address holds; a marketplace order holds none. */
export const orderPhone = (a: Record<string, unknown> | null | undefined): string =>
  firstFilled(a?.mobileNumber, a?.mobile_number);

/** One fact under two keys: a change is written to both, so no reader is left with the old street or town. */
const PAIRS: Record<string, readonly string[]> = { address: ['address', 'addressLine1'], district: ['district', 'city'] };

/** What the address editor shows for each of its fields. */
export function addressForm(stored: Record<string, any> | null | undefined, keys: readonly string[]): Record<string, string> {
  const form: Record<string, string> = {};
  for (const k of keys) form[k] = String(stored?.[k] ?? '');
  form.address = orderStreet(stored);
  form.district = orderTown(stored);
  form.mobileNumber = orderPhone(stored);
  return form;
}

/**
 * The address to store after an edit: the stored one with only the changed fields written. A field that was not changed
 * keeps its keys exactly as they were, and one that was emptied leaves the address.
 */
export function editedAddress(stored: Record<string, any> | null | undefined, form: Record<string, string>): Record<string, any> {
  const next: Record<string, any> = { ...(stored ?? {}) };
  const before = addressForm(stored, Object.keys(form));
  for (const [key, typed] of Object.entries(form)) {
    const value = typed.trim();
    if (value === before[key].trim()) continue;
    for (const k of PAIRS[key] ?? [key]) { if (value) next[k] = value; else delete next[k]; }
    // The older spelling of the same fact, where the address holds it.
    const older = { address: 'address_line1', mobileNumber: 'mobile_number' }[key];
    if (older && older in next) { if (value) next[older] = value; else delete next[older]; }
  }
  return next;
}
