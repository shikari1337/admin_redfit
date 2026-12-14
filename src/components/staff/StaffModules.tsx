import React, { useMemo } from 'react';
import InfoTip from '../common/InfoTip';
import { withImpliedReads } from '../../lib/rbac';
import { baselineFor, type Catalog } from '../PermissionPicker';

/**
 * "Modules they can use" (STAFF-SETUP-1 G3c): every module the person reaches, with its level in words, from the
 * role's own set (`roles[].baseline` of the server's catalogue) and the ticks stored on them, read together. The
 * server decides at every call; this is the same sum shown as words.
 */
export function modulesOf(catalog: Catalog | null, role: string, permissions: string[]) {
  const base = baselineFor(catalog, role);
  if (base.includes('*') || permissions.includes('*')) return { everything: true as const, rows: [], legacy: [], other: [] };
  const held = new Set(withImpliedReads([...base, ...permissions]));
  const rows: Array<{ area: string; label: string; level: string }> = [];
  const named = new Set<string>();
  for (const area of catalog?.catalog ?? []) {
    const have = area.actions.filter((a) => held.has(a.key));
    area.actions.forEach((a) => named.add(a.key));
    if (!have.length) continue;
    const level = have.length === area.actions.length ? 'All'
      : have.length === 1 && have[0].action === 'read' ? 'View only'
        : have.map((a) => a.label).join(', ');
    rows.push({ area: area.area, label: area.label, level });
  }
  const legacy = (catalog?.legacy ?? []).filter((l) => held.has(l.key)).map((l) => l.label);
  (catalog?.legacy ?? []).forEach((l) => named.add(l.key));
  const other = [...held].filter((k) => !named.has(k));
  return { everything: false as const, rows, legacy, other };
}

const StaffModules: React.FC<{ catalog: Catalog | null; role: string; permissions: string[] }> = ({ catalog, role, permissions }) => {
  const m = useMemo(() => modulesOf(catalog, role, permissions), [catalog, role, permissions]);
  if (!catalog) return <p className="text-sm text-muted-foreground">Reading the modules...</p>;
  if (m.everything) return <p className="text-sm">Everything: every module, every action.</p>;
  if (!m.rows.length && !m.legacy.length && !m.other.length) {
    return <p className="text-sm text-muted-foreground">No modules yet. Edit to tick what they need.</p>;
  }
  return (
    <ul className="divide-y rounded-md border">
      {m.rows.map((r) => (
        <li key={r.area} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
          <span className="min-w-0">{r.label}</span>
          <span className="text-right text-muted-foreground">{r.level}</span>
        </li>
      ))}
      {m.legacy.map((l) => (
        <li key={l} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span>{l}</span>
          <span className="text-muted-foreground">On</span>
        </li>
      ))}
      {m.other.length > 0 && (
        <li className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span className="flex items-center gap-1">
            Other access
            <InfoTip text={`Held but not in the list of modules: ${m.other.join(', ')}`} />
          </span>
          <span className="text-muted-foreground">{m.other.length}</span>
        </li>
      )}
    </ul>
  );
};

export default StaffModules;
