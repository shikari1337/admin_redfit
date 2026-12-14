/**
 * Words and small rules the staff screens share (Staff page, its edit dialog, the password dialog). Moved here from
 * `pages/Staff.tsx` (STAFF-SETUP-1B) so the new staff components read the same rules instead of a copy.
 */
import { ROLE_LABELS } from '../../lib/rbac';
import type { Catalog } from '../PermissionPicker';

/** The server's refusal in words (v2 `message`, the legacy `error.message`), else the fallback. */
export const errText = (e: any, fallback: string): string =>
  e?.response?.data?.message || e?.response?.data?.error?.message || e?.message || fallback;

/** The server's refusal code (`identity.password_refused` ...), '' when there is none. */
export const errCode = (e: any): string => String(e?.response?.data?.code ?? e?.response?.data?.error?.code ?? '');

/**
 * The route is not on this server: the API's own "No such route" answer (404 RESOURCE_NOT_FOUND,
 * hosts/api/src/serve.rs not_found), a 404 or 405 with no code, or a local backend gap. A staff account that is
 * not found answers identity.not_found: that is the server's own refusal and is shown as it is.
 */
export function routeMissing(e: any): boolean {
  const status = e?.response?.status;
  const code = e?.response?.data?.code;
  if (e?.code === 'V2_BACKEND_GAP') return true;
  if (status === 404 && code === 'RESOURCE_NOT_FOUND') return true;
  return (status === 404 || status === 405) && !code;
}

/** A password call's refusal in words; a server without the route answers a 404. */
export function passwordErr(e: any, fallback: string): string {
  return routeMissing(e) ? 'Not available yet on this server.' : errText(e, fallback);
}

/** A role in words: the server catalogue's own label, else the admin's table, else the role's wire name. */
export function roleWords(catalog: Catalog | null | undefined, role?: string | null): string {
  const r = role || 'staff';
  const fromServer = catalog?.roles?.find((x) => x.role === r)?.label;
  if (fromServer) return fromServer;
  return (ROLE_LABELS as Record<string, string>)[r] ?? r.replace(/_/g, ' ');
}

/** The role's own description from the catalogue, when the server sends one. */
export function roleDesc(catalog: Catalog | null | undefined, role?: string | null): string | undefined {
  return catalog?.roles?.find((x) => x.role === role)?.desc || undefined;
}

/** Two lists hold the same items, in any order. */
export function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x)) && new Set(b).size === s.size;
}
