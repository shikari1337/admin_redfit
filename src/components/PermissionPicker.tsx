/**
 * Grants permissions to a staff member, module by module.
 *
 * Replaces a picker that listed bare module names (`products`, `orders`,
 * `settings`) while the API checks `<area>.<action>`. Those strings never
 * matched anything, so 14 of its 16 toggles granted NOTHING: an admin who
 * ticked "Store Settings" for a staff member believed access had been granted
 * and it had not. The catalogue is served by `GET /staff/permissions`, so
 * this list can never drift from what the API enforces.
 *
 * Two ways it works (STAFF-SETUP-1, DEC-132):
 *  - a role: what the ROLE grants is shown ticked and locked ("via role"); grants are additive, so unticking one
 *    here would change nothing and offering it would be a lie. To take access away, change the role.
 *  - the `custom` role: the role holds nothing, so the person gets exactly what is ticked. "Start from a role"
 *    copies a role's own list (`roles[].granted`) into the ticks, to untick from there.
 * Per module, None / View / All set the extra ticks of that module in one tap; the per-action ticks stay beside them.
 * A `read` that another action of the module brings with it (the server's implied read) shows ticked and locked.
 */
import React, { useEffect, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { ChevronDown, ChevronRight, AlertTriangle, Loader2 } from 'lucide-react';
import { staffAPI } from '../services/api';
import { effectivePermissionsFor, impliesRead } from '../lib/rbac';
import InfoTip from './common/InfoTip';
import { roleWords } from './staff/staffWords';

export interface ActionDef { action: string; key: string; label: string; desc: string; sensitive?: boolean }
export interface AreaDef { area: string; label: string; group: string; desc: string; actions: ActionDef[] }
export interface LegacyDef { key: string; label: string; desc: string }
/** `label` and `desc` are the server's words for the role when it sends them (STAFF-SETUP-1 contract 1). */
export interface RoleDef { role: string; baseline: string[]; granted: string[]; label?: string; desc?: string }

export interface Catalog { catalog: AreaDef[]; legacy: LegacyDef[]; roles: RoleDef[] }

/** The role with nothing of its own: the person holds exactly what is ticked (DEC-132). */
export const CUSTOM_ROLE = 'custom';

let cache: Catalog | null = null;

/** Loads (and memoises) the catalogue for the session. */
export function usePermissionCatalog() {
  const [data, setData] = useState<Catalog | null>(cache);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (cache) return;
    let alive = true;
    staffAPI.getPermissionCatalog()
      .then((c: Catalog) => { if (alive) { cache = c; setData(c); } })
      .catch(() => { if (alive) setError('Could not load the list of modules.'); });
    return () => { alive = false; };
  }, []);
  return { catalog: data, error };
}

/** Whether the server lists the Custom role (a server without STAFF-SETUP-1A does not, and refuses it). */
export const offersCustom = (catalog: Catalog | null | undefined): boolean =>
  !!catalog?.roles?.some((r) => r.role === CUSTOM_ROLE);

/**
 * Permissions the role grants by itself (expanded, incl. implied reads): the server's catalogue row; a role the
 * catalogue does not list (Administrator is not assignable, so it has no row) falls back to the admin's mirror.
 */
export function baselineFor(catalog: Catalog | null, role: string): string[] {
  const r = catalog?.roles.find((x) => x.role === role);
  return r ? r.baseline : effectivePermissionsFor(role, []);
}

/** Every key a person can be given here: the catalogue's actions and the legacy grants. */
export function knownKeys(catalog: Catalog | null): Set<string> {
  const out = new Set<string>();
  for (const a of catalog?.catalog ?? []) for (const x of a.actions) out.add(x.key);
  for (const l of catalog?.legacy ?? []) out.add(l.key);
  return out;
}

interface Props {
  /** The permissions stored on the user: extras on top of a role, or the whole of it for `custom`. */
  value: string[];
  onChange: (next: string[]) => void;
  /** The role selected for this user: drives the locked "via role" ticks. */
  role: string;
}

/** A tone per group; a group the server adds later gets one from the same palette, never a grey. */
const GROUP_TONE: Record<string, string> = {
  Catalog: 'bg-blue-50 text-blue-700 border-blue-200',
  Commerce: 'bg-green-50 text-green-700 border-green-200',
  Customers: 'bg-orange-50 text-orange-700 border-orange-200',
  Marketing: 'bg-purple-50 text-purple-700 border-purple-200',
  Operations: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  Finance: 'bg-amber-50 text-amber-700 border-amber-200',
  Insights: 'bg-teal-50 text-teal-700 border-teal-200',
  System: 'bg-red-50 text-red-700 border-red-200',
  People: 'bg-pink-50 text-pink-700 border-pink-200',
  Platform: 'bg-indigo-50 text-indigo-700 border-indigo-200',
};
const SPARE_TONES = [
  'bg-sky-50 text-sky-700 border-sky-200',
  'bg-emerald-50 text-emerald-700 border-emerald-200',
  'bg-violet-50 text-violet-700 border-violet-200',
  'bg-rose-50 text-rose-700 border-rose-200',
  'bg-lime-50 text-lime-700 border-lime-200',
  'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
  'bg-yellow-50 text-yellow-800 border-yellow-200',
];
export function groupTone(group: string): string {
  if (GROUP_TONE[group]) return GROUP_TONE[group];
  let h = 0;
  for (const ch of group) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SPARE_TONES[h % SPARE_TONES.length];
}

type Level = 'none' | 'view' | 'all' | 'some';

/** One module's quick choice: None, View, All, side by side, the current one filled. */
const LevelChoice: React.FC<{
  label: string; on: boolean; disabled?: boolean; why?: string; onPick: () => void;
}> = ({ label, on, disabled, why, onPick }) => (
  <button
    type="button"
    onClick={onPick}
    disabled={disabled}
    title={why}
    aria-pressed={on}
    className={`px-2.5 py-1 text-xs font-medium transition-colors first:rounded-l-md last:rounded-r-md ${
      on ? 'bg-primary text-primary-foreground' : 'bg-white text-foreground hover:bg-primary/10'
    } ${disabled ? 'cursor-not-allowed opacity-40 hover:bg-white' : ''}`}
  >
    {label}
  </button>
);

export const PermissionPicker: React.FC<Props> = ({ value, onChange, role }) => {
  const { catalog, error } = usePermissionCatalog();
  const [open, setOpen] = useState<Record<string, boolean>>({ Catalog: true, Commerce: true });
  const [leftOut, setLeftOut] = useState(0);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!catalog) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading modules...
      </div>
    );
  }

  const isCustom = role === CUSTOM_ROLE;
  const baseline = baselineFor(catalog, role);
  const isAdminRole = baseline.includes('*');
  const viaRole = (key: string) => isAdminRole || baseline.includes(key);
  const roleName = roleWords(catalog, role);

  const toggle = (key: string) =>
    onChange(value.includes(key) ? value.filter((p) => p !== key) : [...value, key]);

  const groups = [...new Set(catalog.catalog.map((a) => a.group))];

  if (isAdminRole) {
    return (
      <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        The <strong>{roleName}</strong> role already holds every permission. Extra ticks change
        nothing. Pick a narrower role to limit what this account can do.
      </div>
    );
  }

  /** What the person holds in one module: locked by the role, ticked here, or a read another action brings. */
  const held = (area: AreaDef) => {
    const direct = new Set(area.actions.filter((a) => viaRole(a.key) || value.includes(a.key)).map((a) => a.action));
    const readImplied = !direct.has('read') && area.actions.some((a) => a.action !== 'read' && direct.has(a.action) && impliesRead(a.action));
    return { direct, readImplied };
  };

  const levelOf = (area: AreaDef): Level => {
    const { direct, readImplied } = held(area);
    const n = direct.size + (readImplied ? 1 : 0);
    if (n === 0) return 'none';
    if (n === area.actions.length) return 'all';
    if (n === 1 && (direct.has('read') || readImplied)) return 'view';
    return 'some';
  };

  /** The module's extras replaced by `keys` (locked ones are never stored again). */
  const setArea = (area: AreaDef, keys: string[]) => {
    const own = new Set(area.actions.map((a) => a.key));
    onChange([...value.filter((k) => !own.has(k)), ...keys.filter((k) => !viaRole(k))]);
  };

  /** Fill the ticks with a role's own list (custom only); keys the list cannot tick are left out and counted. */
  const startFrom = (r: string) => {
    const def = catalog.roles.find((x) => x.role === r);
    if (!def) return;
    const known = knownKeys(catalog);
    const keep = def.granted.filter((k) => known.has(k));
    setLeftOut(def.granted.length - keep.length);
    onChange([...new Set(keep)]);
  };
  const startChoices = catalog.roles.filter((r) => r.role !== CUSTOM_ROLE && !r.granted.includes('*') && !r.baseline.includes('*'));

  return (
    <div className="space-y-2">
      {isCustom ? (
        <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2.5">
          <p className="flex items-center gap-1 text-sm font-medium">
            They get only what you tick below.
            <InfoTip text="Nothing comes from a role. Tick each module and action this person needs. Start from a role copies that role's ticks; then untick what they should not have." />
          </p>
          {startChoices.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="perm-start-from" className="text-xs text-muted-foreground">Start from a role</label>
              <select
                id="perm-start-from"
                value=""
                onChange={(e) => { if (e.target.value) startFrom(e.target.value); }}
                className="rounded-md border border-input bg-white px-2 py-1 text-xs"
              >
                <option value="">Pick a role to copy its ticks</option>
                {startChoices.map((r) => (
                  <option key={r.role} value={r.role}>{roleWords(catalog, r.role)}</option>
                ))}
              </select>
            </div>
          )}
          {leftOut > 0 && (
            <p className="text-xs text-amber-800">
              {leftOut === 1 ? '1 action of that role cannot be ticked here, so it was left out.'
                : `${leftOut} actions of that role cannot be ticked here, so they were left out.`}
            </p>
          )}
        </div>
      ) : (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          Ticked and locked: comes with the role. Tick more to add.
          <InfoTip text={`Anything you tick here is given on top of the role. To take something away, pick a narrower role${offersCustom(catalog) ? ', or Custom to choose every tick yourself' : ''}.`} />
        </p>
      )}

      <div className="overflow-hidden rounded-md border">
        {groups.map((group) => {
          const areas = catalog.catalog.filter((a) => a.group === group);
          const expanded = open[group] !== false;
          const ticked = areas.flatMap((a) => a.actions)
            .filter((x) => value.includes(x.key) && !viaRole(x.key)).length;

          return (
            <div key={group} className="border-b last:border-0">
              <div
                className="flex cursor-pointer items-center justify-between bg-primary/5 px-4 py-2.5 transition-colors hover:bg-primary/10"
                onClick={() => setOpen((p) => ({ ...p, [group]: !expanded }))}
              >
                <div className="flex items-center gap-2.5">
                  <Badge variant="outline" className={`border text-[11px] font-semibold ${groupTone(group)}`}>
                    {group}
                  </Badge>
                  {ticked > 0 && (
                    <span className="text-xs text-muted-foreground">{isCustom ? `${ticked} ticked` : `+${ticked} extra`}</span>
                  )}
                </div>
                {expanded ? <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
              </div>

              {expanded && (
                <div className="divide-y">
                  {areas.map((area) => {
                    const level = levelOf(area);
                    const { readImplied } = held(area);
                    const readKey = area.actions.find((a) => a.action === 'read')?.key;
                    const lockedAny = area.actions.some((a) => viaRole(a.key));
                    const lockedBeyondRead = area.actions.some((a) => a.action !== 'read' && viaRole(a.key));
                    const allLocked = area.actions.every((a) => viaRole(a.key));
                    return (
                      <div key={area.area} className="px-4 py-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          {/* The module's words stay visible: several carry a warning (credentials, salary, no undo). */}
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{area.label}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">{area.desc}</p>
                          </div>
                          <div className="inline-flex shrink-0 divide-x overflow-hidden rounded-md border" role="group" aria-label={`${area.label}: how much`}>
                            <LevelChoice
                              label="None"
                              on={level === 'none'}
                              disabled={lockedAny}
                              why={lockedAny ? 'The role already gives part of this module' : 'Nothing in this module'}
                              onPick={() => setArea(area, [])}
                            />
                            {readKey && (
                              <LevelChoice
                                label="View"
                                on={level === 'view'}
                                disabled={lockedBeyondRead}
                                why={lockedBeyondRead ? 'The role already gives more than view' : 'See and export, change nothing'}
                                onPick={() => setArea(area, [readKey])}
                              />
                            )}
                            <LevelChoice
                              label="All"
                              on={level === 'all'}
                              disabled={allLocked}
                              why={allLocked ? 'The role already gives all of it' : 'Every action, the marked ones too'}
                              onPick={() => setArea(area, area.actions.map((a) => a.key))}
                            />
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                          {area.actions.map((a) => {
                            const byRole = viaRole(a.key);
                            const included = !byRole && a.action === 'read' && readImplied;
                            const locked = byRole || included;
                            const checked = locked || value.includes(a.key);
                            return (
                              <label
                                key={a.key}
                                title={byRole ? `Comes with the ${roleName} role` : included ? 'Comes with the other ticks of this module' : a.desc}
                                className={`flex items-center gap-2 text-xs ${locked ? 'cursor-default opacity-60' : 'cursor-pointer'}`}
                              >
                                <Checkbox
                                  checked={checked}
                                  disabled={locked}
                                  onCheckedChange={() => !locked && toggle(a.key)}
                                  className="h-3.5 w-3.5"
                                />
                                <span className={a.sensitive && !locked ? 'font-medium text-red-700' : ''}>
                                  {a.label}
                                  {a.sensitive && <AlertTriangle className="ml-1 inline h-3 w-3 text-red-600" />}
                                </span>
                                {byRole && <span className="text-[10px] text-muted-foreground">(via role)</span>}
                                {included && <span className="text-[10px] text-muted-foreground">(included)</span>}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {catalog.legacy.length > 0 && (
          <div className="border-t bg-white px-4 py-3">
            <p className="text-xs font-semibold text-muted-foreground">Older permissions</p>
            {catalog.legacy.map((m) => (
              <label key={m.key} className="mt-2 flex cursor-pointer items-start gap-2 text-xs">
                <Checkbox
                  checked={value.includes(m.key)}
                  onCheckedChange={() => toggle(m.key)}
                  className="mt-0.5 h-3.5 w-3.5"
                />
                <span>
                  <span className="font-medium">{m.label}</span>
                  <span className="ml-1 text-muted-foreground">{m.desc}</span>
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default PermissionPicker;
