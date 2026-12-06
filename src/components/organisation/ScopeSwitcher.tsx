/**
 * The header's scope switcher (INTL-ADMIN-1; the kit's `ScopeSwitcher`, growcord-rs ui/packages/kit/src/intl/scope.tsx,
 * in this admin's own controls): "Organisation" and every store of the organisation this session reaches, the home
 * store and the country stores marked.
 *
 *   Organisation          opens the organisation dashboard (/organisation)
 *   this admin's store    opens its own admin (/dashboard): the existing pages are that store's dashboard
 *   any other store       opens its store dashboard (/organisation/stores/:storeId)
 *
 * Renders nothing unless the organisation routes answer for this session: with the server's switch off (the host's
 * 404), for a person who is not organisation staff, or on any refusal, the header is exactly as before.
 */
import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
// The kit's select straight from its module, not the `components/erp` barrel: the shell loads on every page.
import { SelectInput } from '@/components/erp/FilterBar';
import { useOrgScope } from '@/hooks/useOrgScope';
import { storeChoiceLabel } from './orgWords';

export const ORG_PATH = '/organisation';
export const orgStorePath = (storeId: string) => `${ORG_PATH}/stores/${encodeURIComponent(storeId)}`;

const ORG_VALUE = 'organisation';

/** Which choice the address stands for: the organisation, one store's dashboard, or this admin's own store. */
function valueAt(pathname: string, currentId: string | null): string {
  const path = pathname.replace(/\/+$/, '');
  if (path === ORG_PATH) return ORG_VALUE;
  const m = /^\/organisation\/stores\/([^/]+)$/.exec(path);
  if (m) {
    // A hand-typed address may not decode (review 1 N9): then it names no store, never a crash.
    try { return decodeURIComponent(m[1]); } catch { return ''; }
  }
  return currentId ?? '';
}

export const ScopeSwitcher: React.FC = () => {
  const scope = useOrgScope();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (scope.kind !== 'on' || scope.data.stores.length === 0) return null;
  const current = scope.current;
  const value = valueAt(pathname, current?.store_id ?? null);
  const onChange = (next: string) => {
    if (next === ORG_VALUE) navigate(ORG_PATH);
    else if (current && next === current.store_id) navigate('/dashboard');
    else if (next) navigate(orgStorePath(next));
  };
  return (
    <label className="hidden items-center gap-2 text-xs font-medium text-ink-mute sm:flex" title="Where you are working: the whole organisation or one store">
      Working in
      <SelectInput
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 max-w-[16rem] truncate"
        aria-label="Working in"
        data-scope-switcher
      >
        {!value && <option value="" disabled>Choose a store</option>}
        <option value={ORG_VALUE}>Organisation</option>
        <optgroup label="Stores">
          {scope.data.stores.map((s) => (
            <option key={s.store_id} value={s.store_id}>{storeChoiceLabel(s)}</option>
          ))}
        </optgroup>
      </SelectInput>
    </label>
  );
};

export default ScopeSwitcher;
