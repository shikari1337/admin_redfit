/**
 * Small pieces the organisation and store dashboards share (INTL-ADMIN-1): the "not switched on yet" state, a
 * failure with its code, the stores that could not be read, the store's form, its domain line. Built on the admin's
 * own kit (`components/erp`, the ERP screens' `Notice` and `Code`). The plain words are `orgWords.ts`.
 */
import React from 'react';
import { Chip, Btn } from '@/components/erp';
import { Code, Notice } from '@/pages/panels/erp/shared';
import { errorCode, errorText, isNotServed } from '@/lib/v2/erp';
import type { UnreadStore } from '@/lib/v2/org';
import { formLabel } from './orgWords';

/** The organisation routes answer the host's 404: built and shipped, but the server's switch is off. */
export const NotSwitchedOn: React.FC<{ what: string; className?: string }> = ({ what, className }) => (
  <Notice tone="info" title="Not switched on yet" className={className}>
    <p>{what} is built, but this server has not switched it on yet. Nothing is wrong with your data; it appears here once Growcord switches it on.</p>
  </Notice>
);

/** A refused or failed read, in the server's words, always with its code. */
export const OrgFailure: React.FC<{ error: unknown; what?: string; onRetry?: () => void; className?: string }> = ({
  error, what, onRetry, className,
}) => {
  const code = errorCode(error);
  return (
    <Notice tone="bad" title={what ? `${what} could not be read` : 'That did not work'} className={className}>
      <p>{errorText(error)}</p>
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
 * A store's domains. The organisation reads do not return a store's hosts yet (they are Growcord's console routes),
 * so the line says who sets them; nothing is guessed.
 */
export const DomainLine: React.FC = () => <span className="text-gray-500">Domain: set by Growcord</span>;
