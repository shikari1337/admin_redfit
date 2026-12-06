/**
 * Small pieces the organisation and store dashboards share (INTL-ADMIN-1): the "not switched on yet" state, a
 * failure with the server's words and its code, the stores that could not be read, the store's form, its live
 * addresses. Built on the admin's own kit (`components/erp`, the ERP screens' `Notice` and `Code`). The plain words
 * are `orgWords.ts`.
 *
 * `NotSwitchedOn` and `OrgFailure` sit beside the ERP screens' `NotServed` and `ErrorNote` (pages/panels/erp/shared):
 * the brief's words ("Not switched on yet") and a code on every failure, which `ErrorNote` does not show; changing
 * that one would change every ERP screen (review 1 N7). To fold into one with a code option later.
 */
import React from 'react';
import { Chip, Btn } from '@/components/erp';
import { Code, Notice } from '@/pages/panels/erp/shared';
import { errorCode, errorText, isNotServed } from '@/lib/v2/erp';
import type { OrgStore, UnreadStore } from '@/lib/v2/org';
import { useOrgMembership } from '@/hooks/useOrganisation';
import { addressText, formLabel, roleWords } from './orgWords';

/** A route this server does not offer (the host's 404 "No such route"): not on it yet, or its switch is off. */
export const NotSwitchedOn: React.FC<{ what: string; className?: string }> = ({ what, className }) => (
  <Notice tone="info" title="Not switched on yet" className={className}>
    <p>{what} is not on this server yet, or not switched on. Nothing is wrong with your data; it appears here once Growcord turns it on.</p>
  </Notice>
);

/** The server's own words for a refusal, when it sent any (a 403 on an organisation route is the membership's, N11). */
function serverWords(error: unknown): string {
  const said = (error as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
  return typeof said === 'string' ? said.trim() : '';
}

/** A refused or failed call, in the server's words, always with its code. */
export const OrgFailure: React.FC<{ error: unknown; what?: string; onRetry?: () => void; className?: string }> = ({
  error, what, onRetry, className,
}) => {
  const code = errorCode(error);
  return (
    <Notice tone="bad" title={what ? `${what} could not be read` : 'That did not work'} className={className}>
      <p>{serverWords(error) || errorText(error)}</p>
      <p>Code: {code ? <Code>{code}</Code> : 'none (the server did not answer)'}</p>
      {onRetry && <Btn variant="outline" size="sm" onClick={onRetry}>Try again</Btn>}
    </Notice>
  );
};

/** A failed read: "not switched on yet" when the server does not mount the route, else the failure with its code. */
export const ReadFailure: React.FC<{ error: unknown; what: string; onRetry?: () => void; className?: string }> = ({
  error, what, onRetry, className,
}) => (isNotServed(error)
  ? <NotSwitchedOn what={what} className={className} />
  : <OrgFailure error={error} what={what} onRetry={onRetry} className={className} />);

/** The stores a merged read could not read. Always shown: their figures are left out, never counted as zero. */
export const UnreadNotice: React.FC<{ unread: readonly UnreadStore[]; nameOf: (storeId: string, slug?: string) => string }> = ({ unread, nameOf }) => {
  if (unread.length === 0) return null;
  return (
    <Notice tone="warn" title={unread.length === 1 ? 'One store could not be read' : `${unread.length} stores could not be read`}>
      <p>Their figures are left out of this page, not counted as zero.</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {unread.map((u) => (
          <li key={`${u.store_id}:${u.code}`}>{nameOf(u.store_id, u.slug)}: <Code>{u.code}</Code></li>
        ))}
      </ul>
    </Notice>
  );
};

export const FormChip: React.FC<{ form: string }> = ({ form }) => (
  <Chip tone={form === 'operating' ? 'blue' : 'neutral'}>{formLabel(form)}</Chip>
);

/**
 * The organisation's name, else its slug, after `before` (review 1 N8: a person who chose another organisation at
 * sign in sees whose stores these are). Nothing while it is read or when the account does not list it.
 */
export const OrgNameText: React.FC<{ org: { org_id: string; reach: string }; before?: string }> = ({ org, before = '' }) => {
  const { name } = useOrgMembership(org);
  return name ? <>{before}{name}</> : null;
};

/**
 * A store's addresses now: the `hosts` the organisation read returns (lane B, B2), each with its role when it is not
 * the main address. A server without that field keeps the first pass's line, "Domain: set by Growcord".
 */
export const StoreHostsLine: React.FC<{ store: OrgStore }> = ({ store }) => {
  if (!Array.isArray(store.hosts)) return <span className="text-gray-500">Domain: set by Growcord</span>;
  if (store.hosts.length === 0) return <span className="text-gray-500">No live address</span>;
  return (
    <ul className="space-y-0.5">
      {store.hosts.map((h) => (
        <li key={`${h.host}${h.path_prefix}:${h.role}`} className="whitespace-nowrap">
          <span className="font-medium text-gray-900">{addressText(h)}</span>
          {h.role !== 'canonical' && <span className="ml-1.5 text-xs text-gray-500">{roleWords(h.role)}</span>}
        </li>
      ))}
    </ul>
  );
};
