import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { staffAPI } from '../services/api';
import { ASSIGNABLE_ROLES, effectivePermissionsFor } from '../lib/rbac';
import PermissionPicker, { CUSTOM_ROLE, offersCustom, usePermissionCatalog, type Catalog } from '../components/PermissionPicker';
import WarehouseAreaPicker, { type WarehouseAreaValue } from '../components/staff/WarehouseAreaPicker';
import ChannelPicker, { channelLabel, useStaffChannels } from '../components/staff/ChannelPicker';
import RoleSelect from '../components/staff/RoleSelect';
import StaffEditDialog from '../components/staff/StaffEditDialog';
import StaffPasswordDialog from '../components/staff/StaffPasswordDialog';
import StaffModules from '../components/staff/StaffModules';
import { errText, roleWords } from '../components/staff/staffWords';
import PhoneInput, { DEFAULT_DIAL } from '../components/PhoneInput';
import { useAuth } from '../contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { StatCard, StatGrid } from '../components/erp';
import { localeDate, localeDateTime } from '../utils/date';
import { SearchBox } from '../components/sales/ListChrome';
import InfoTip from '../components/common/InfoTip';
import { mailtoHref, phoneText, telHref } from '../lib/contactLinks';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  UserPlus, Pencil, UserX, Loader2, ShieldOff,
  Eye, EyeOff, AlertCircle, Info, KeyRound, History, RefreshCw,
  Mail, Phone, LockKeyhole, ChevronDown, ChevronRight,
} from 'lucide-react';
import { toast } from '@/hooks/use-toast';

/**
 * Staff and access (`staff.read` to see the team; `staff.manage` to add, edit and switch off; `staff.delete`
 * to deactivate). On v2 a staff account is the store's record AND the Growcord ID membership its person
 * signs in with (identity `store_staff`, DEC-061): the role and the extra grants come from the server's
 * catalogue (`GET /staff/permissions`), an account is never deleted (the sales and activity records key on
 * it) but deactivated, and every change lands on the store's activity log.
 *
 * USERS-1: each row shows the phone under the e-mail; a search box filters the list here (the server cannot
 * search personal fields); a name opens the member's details beside the list (also by `?member=<id>`), with
 * the actions the viewer may take there; and a password reset (DEC-109) e-mails them a one-time link.
 *
 * STAFF-SETUP-1 (owner 14 Dec 2026, DEC-132): Add takes the phone, sales channels and warehouse area too; Edit is one
 * dialog (components/staff/StaffEditDialog: details, access, where they work, password) that sends only what changed,
 * Details only on your own account; the `custom` role holds exactly what is ticked; the details panel lists every
 * module the person can use; and the password dialog also offers an owner "Set a new password now" when the server
 * says it is open for that member (their sign-in is this organisation's own mailbox).
 */

/** A message that used to be a blocking alert(): now a toast (the shell mounts the Toaster). */
const notify = (message: string) =>
  toast({ title: message, variant: /fail|could not|error|not /i.test(message) ? 'destructive' : 'default' });

// ─── Helpers ──────────────────────────────────────────────────────────────────

function initials(name: string): string {
  return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
}

function formatDate(d?: string): string {
  if (!d) return 'Never';
  return localeDate(d, { day: 'numeric', month: 'short', year: 'numeric' }, 'en-IN');
}

/** A grant in words, from the server's catalogue (`Orders: Manage`); an unknown key as it is. */
function grantLabel(catalog: Catalog | null, key: string): string {
  if (key === '*') return 'Everything';
  for (const area of catalog?.catalog ?? []) {
    const action = area.actions.find((a) => a.key === key);
    if (action) return `${area.label}: ${action.label}`;
  }
  const legacy = catalog?.legacy.find((l) => l.key === key);
  return legacy?.label ?? key;
}

/** What a sign-in access answer means, in words (`StaffAccessView`). */
function accessMessage(access: any): string | null {
  if (!access) return null;
  if (access.membership === 'none') {
    const why = access.reason ? `: ${String(access.reason).replace(/_/g, ' ')}` : '';
    return `No Growcord ID sign-in for this account${why}`;
  }
  if (access.membership === 'suspended') return 'Their Growcord ID sign-in for this store is paused while the account is off';
  if (access.person === 'created' && access.password_set) return 'Growcord ID created: they can sign in with the password you set';
  if (access.person === 'created') return 'Growcord ID created: they set their own password from the sign-in page';
  if (access.person === 'linked') return 'Linked to their existing Growcord ID: they sign in with it';
  return null;
}

const isActive = (m: any) => m?.isActive !== false && m?.is_active !== false;

/** The member's phone with its dial code (`phone_number`, `dial_code`; the camelCase aliases as a fallback). */
const phoneOf = (m: any): { dial: string | null; phone: string | null } => ({
  dial: m?.dial_code ?? m?.dialCode ?? null,
  phone: m?.phone_number ?? m?.phoneNumber ?? null,
});

const listOf = (m: any, snake: string, camel: string): string[] => {
  const v = m?.[snake] ?? m?.[camel];
  return Array.isArray(v) ? v : [];
};

/** An owner account: its role or grants hold everything (`*`), as the server's owner guard reads it. */
const isOwnerAccount = (m: any): boolean => effectivePermissionsFor(m?.role, m?.permissions ?? []).includes('*');

/** One label and value line of the detail panel. */
const Fact: React.FC<{ label: React.ReactNode; children: React.ReactNode }> = ({ label, children }) => (
  <div className="grid grid-cols-[8rem_1fr] gap-3 py-1.5 text-sm">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </div>
);

// ─── Component ────────────────────────────────────────────────────────────────

const Staff: React.FC = () => {
  const { user: currentUser, hasPerm } = useAuth();
  // The server checks staff.manage for add and edit (role, grants, active, warehouse area) and
  // staff.delete for a deactivation; the buttons follow the same permissions (never `role === 'admin'`).
  const canManageStaff = hasPerm('staff.manage');
  const canDeleteStaff = hasPerm('staff.delete');
  const canReadLog = hasPerm('audit.read');
  // An owner's account is reset only by an owner (the server's owner guard).
  const viewerIsOwner = hasPerm('*');
  const { catalog } = usePermissionCatalog();
  /** A role in words: the server catalogue's label, else the admin's own table (the search below reads it too). */
  const roleLabel = useCallback((role?: string) => roleWords(catalog, role), [catalog]);
  // The server's list; until it answers, the admin's own list, which has no Custom (Custom shows only when the
  // server's catalogue lists it: a server without it refuses the role).
  const roleChoices: string[] = useMemo(
    () => (catalog?.roles?.length ? catalog.roles.map((r) => r.role) : [...ASSIGNABLE_ROLES]),
    [catalog],
  );

  const [staff, setStaff] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  // Modals
  const [showCreate, setShowCreate]       = useState(false);
  const [editingStaff, setEditingStaff]   = useState<any | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<any | null>(null);
  const [resetTarget, setResetTarget] = useState<any | null>(null);

  // Search (on this page: the list is small, and the server cannot search personal fields).
  const [search, setSearch] = useState('');

  // The detail panel follows `?member=<id>`, so a link can open it.
  const [params, setParams] = useSearchParams();
  const memberParam = params.get('member');
  const openMember = (id: string) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    next.set('member', id);
    return next;
  }, { replace: true });
  const closeMember = () => setParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete('member');
    return next;
  }, { replace: true });

  // Facility and area names for the panel, read once when a member with a warehouse area is opened.
  const [areas, setAreas] = useState<Awaited<ReturnType<typeof staffAPI.warehouseAreas>> | null>(null);
  const areasAsked = React.useRef(false);

  // Create form (STAFF-SETUP-1: the phone, sales channels and warehouse area too, all optional)
  const emptyCreate = () => ({
    name: '', email: '', password: '', role: 'staff', permissions: [] as string[],
    phone: '', dial: DEFAULT_DIAL, channels: [] as string[],
    area: { facilities: [], nodes: [] } as WarehouseAreaValue,
  });
  const [createForm, setCreateForm] = useState(emptyCreate);
  const [createError, setCreateError]     = useState('');
  const [creating, setCreating]           = useState(false);
  const [showPassword, setShowPassword]   = useState(false);
  // "Where they work" opens on a tap: the warehouse tree is read only then.
  const [createWhere, setCreateWhere]     = useState(false);

  /** Closing or cancelling Add forgets the form, the typed first password included. */
  const closeCreate = () => {
    setShowCreate(false);
    setCreateError('');
    setCreateForm(emptyCreate());
    setCreateWhere(false);
    setShowPassword(false);
  };

  useEffect(() => { fetchStaff(); }, []);

  const fetchStaff = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await staffAPI.list();
      setStaff(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setStaff([]);
      setLoadError(errText(e, 'Could not load the team.'));
    } finally { setLoading(false); }
  };

  const idOf = (m: any): string => m?._id || m?.id;

  /** An owner's account is changed only by an owner (the server's owner guard on edit, on and off, deactivate). */
  const ownerOk = (m: any): boolean => !isOwnerAccount(m) || viewerIsOwner;

  /** Reset password: staff.manage, never your own account, an active one, an owner's only by an owner. */
  const canReset = (m: any): boolean => canManageStaff && idOf(m) !== currentUser?._id && isActive(m)
    && ownerOk(m);

  const q = search.trim().toLowerCase();
  const shown = useMemo(() => (!q ? staff : staff.filter((m) => {
    const { dial, phone } = phoneOf(m);
    return [m.name, m.email, phone, phoneText(dial, phone), m.role, roleLabel(m.role)]
      .filter(Boolean).join(' ').toLowerCase().includes(q);
  })), [staff, q, roleLabel]);

  const viewing = memberParam ? staff.find((m) => idOf(m) === memberParam) ?? null : null;

  // Channel names: read only when an open member has channels, or Add has some ticked (active screen only).
  const { channels: channelList } = useStaffChannels(
    (!!viewing && listOf(viewing, 'channel_access', 'channelAccess').length > 0) || createForm.channels.length > 0,
  );

  useEffect(() => {
    if (!viewing || areasAsked.current) return;
    const scoped = listOf(viewing, 'warehouse_access', 'warehouseAccess').length > 0
      || listOf(viewing, 'warehouse_node_access', 'warehouseNodeAccess').length > 0;
    if (!scoped) return;
    areasAsked.current = true;
    staffAPI.warehouseAreas().then(setAreas).catch(() => { /* the ids are shown instead */ });
  }, [viewing]);

  /** The warehouse area in words: facility names and area codes; empty lists mean everywhere. */
  const areaWords = (m: any): string => {
    const fac = listOf(m, 'warehouse_access', 'warehouseAccess');
    const nodes = listOf(m, 'warehouse_node_access', 'warehouseNodeAccess');
    if (!fac.length && !nodes.length) return 'Everywhere';
    const f = fac.map((fid) => {
      const hit = areas?.facilities?.find((x) => x.id === fid);
      return hit ? (hit.name || hit.code) : fid.slice(0, 8);
    });
    const n = nodes.map((nid) => areas?.nodes?.find((x) => x.id === nid)?.code ?? nid.slice(0, 8));
    return [...f, ...n].join(', ');
  };

  /** Sales channels in words (the server's labels); an empty list means every channel. */
  const channelWords = (m: any): string => {
    const ch = listOf(m, 'channel_access', 'channelAccess');
    return ch.length ? ch.map((c) => channelLabel(channelList, c)).join(', ') : 'Every sales channel';
  };

  // What to act on first: accounts that are on but have never signed in.
  const counts = useMemo(() => {
    const active = staff.filter(isActive);
    return {
      active: active.length,
      off: staff.length - active.length,
      neverSignedIn: active.filter((m) => !(m.lastLogin || m.last_login)).length,
    };
  }, [staff]);

  // ── Toggle active status ──────────────────────────────────────────────────
  const toggleActive = async (staffId: string, on: boolean) => {
    setSavingId(staffId);
    try {
      const saved = await staffAPI.update(staffId, { isActive: on });
      setStaff(prev => prev.map(s => idOf(s) === staffId ? { ...s, isActive: on, is_active: on } : s));
      const msg = accessMessage(saved?.access);
      if (msg && on) notify(msg);
    } catch (e: any) { notify(errText(e, 'Failed to update status')); }
    finally { setSavingId(null); }
  };

  // ── Create staff ──────────────────────────────────────────────────────────
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.name.trim() || !createForm.email.trim()) {
      setCreateError('Name and e-mail are required.');
      return;
    }
    if (createForm.password && createForm.password.length < 8) {
      setCreateError('A password needs at least 8 characters, or leave it blank.');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const phone = createForm.phone.trim();
      const created = await staffAPI.create({
        name: createForm.name.trim(),
        email: createForm.email.trim(),
        ...(createForm.password ? { password: createForm.password } : {}),
        role: createForm.role,
        permissions: createForm.permissions,
        // Optional: sent only when filled; an empty list means every channel and everywhere.
        ...(phone ? { phone_number: phone, dial_code: createForm.dial || DEFAULT_DIAL } : {}),
        ...(createForm.channels.length ? { channel_access: createForm.channels } : {}),
        ...(createForm.area.facilities.length ? { warehouse_access: createForm.area.facilities } : {}),
        ...(createForm.area.nodes.length ? { warehouse_node_access: createForm.area.nodes } : {}),
      });
      closeCreate();
      const msg = accessMessage(created?.access);
      notify(msg ? `Staff member added. ${msg}` : 'Staff member added');
      await fetchStaff();
    } catch (err: any) {
      setCreateError(errText(err, 'Failed to create staff member.'));
    } finally { setCreating(false); }
  };

  // ── Deactivate (never a delete: the sales and activity records key on the account) ──
  const handleDeactivate = async () => {
    if (!deactivateTarget) return;
    const id = idOf(deactivateTarget);
    setSavingId(id);
    try {
      await staffAPI.delete(id);
      setStaff(prev => prev.map(s => idOf(s) === id ? { ...s, isActive: false, is_active: false } : s));
      notify('Account switched off. They can no longer sign in to this store.');
    } catch (e: any) { notify(errText(e, 'Failed to deactivate the account.')); }
    finally { setSavingId(null); setDeactivateTarget(null); }
  };

  // ── Sign-in access (Growcord ID) for an account that has none ─────────────
  const giveAccess = async (member: any) => {
    const id = idOf(member);
    setSavingId(id);
    try {
      const saved = await staffAPI.link(id);
      notify(accessMessage(saved?.access) ?? 'Sign-in access checked');
    } catch (e: any) { notify(errText(e, 'Could not give sign-in access.')); }
    finally { setSavingId(null); }
  };

  // ── Edit: one dialog for details, access, where they work and password (components/staff/StaffEditDialog) ──
  const openEdit = (member: any) => setEditingStaff(member);

  /** After a save in the edit dialog: the row takes the written fields, then the server's own record of the account. */
  const afterEdit = (id: string, fields: Record<string, unknown>, saved: any, areaRefused: boolean) => {
    const { access, ...record } = (saved && typeof saved === 'object') ? saved : ({} as any);
    setStaff(prev => prev.map(s => (idOf(s) === id ? { ...s, ...fields, ...record } : s)));
    const exceptArea = areaRefused ? ' Everything else was saved, except the warehouse area.' : '';
    if ('email' in fields) {
      const msg = accessMessage(access);
      notify(`Sign-in e-mail changed.${msg ? ` ${msg}` : ''}${exceptArea}`);
    } else {
      notify(areaRefused ? 'Changes saved, except the warehouse area.' : 'Changes saved');
    }
  };

  /** Why the password part is closed for this member, or null when it is open (the same rule as the row's button). */
  const passwordBlocked = (m: any): string | null => {
    if (canReset(m)) return null;
    if (!isActive(m)) return 'The account is switched off. Switch it on first, then help with the password.';
    if (!ownerOk(m)) return "Only the account owner can help with an owner's password.";
    return 'You cannot change the password of this account here.';
  };

  /** The extra grants in words (the role's baseline is not repeated here); for Custom they are the whole of it. */
  const permissionSummary = (perms: string[], role?: string) => {
    if (!perms?.length) return role === CUSTOM_ROLE ? 'Nothing ticked' : 'Role only';
    if (perms.includes('*')) return 'Everything';
    const shown = perms.slice(0, 2).map((p) => grantLabel(catalog, p)).join(', ');
    return perms.length > 2 ? `${shown} +${perms.length - 2}` : shown;
  };

  return (
    <TooltipProvider>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold">Staff &amp; access</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Who can sign in to this store, their role, and anything granted on top of it.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canReadLog && (
              <Button asChild variant="outline" className="gap-2">
                <Link to="/logs?entity_type=staff_member"><History className="h-4 w-4" /> Access history</Link>
              </Button>
            )}
            {canManageStaff && (
              <Button onClick={() => { setShowCreate(true); setCreateError(''); }} className="gap-2 shrink-0">
                <UserPlus className="h-4 w-4" /> Add staff
              </Button>
            )}
          </div>
        </div>

        {/* What to act on first, then the numbers. */}
        {!loading && !loadError && counts.neverSignedIn > 0 && (
          <div className="flex items-start gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              {counts.neverSignedIn === 1 ? '1 active account has' : `${counts.neverSignedIn} active accounts have`} never signed in.
              {canManageStaff && ' Use the key button on the row to check their Growcord ID sign-in.'}
            </span>
          </div>
        )}
        {!loading && !loadError && staff.length > 0 && (
          <StatGrid cols={3}>
            <StatCard label="Active" value={counts.active} />
            <StatCard label="Switched off" value={counts.off} />
            <StatCard label="Never signed in" value={counts.neverSignedIn} tone={counts.neverSignedIn > 0 ? 'warn' : 'default'} />
          </StatGrid>
        )}

        <div className="flex items-start gap-3 rounded-md border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Each person signs in with their own Growcord ID and reaches this store only. The role sets what they
            may do; extra permissions add to it{offersCustom(catalog) ? ', or pick Custom to tick exactly what they get' : ''}.
            Every change here is kept on the store&apos;s activity log.
          </span>
        </div>

        {/* Staff table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Team ({staff.length})</CardTitle>
            <CardDescription>Open a name for their details. Edit a row to change their details, access, where they work or password.</CardDescription>
            {!loading && !loadError && staff.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <SearchBox value={search} onChange={setSearch} placeholder="Name, e-mail, phone or role"
                  label="Search the team" className="w-full sm:w-80" />
                {q && <span className="text-sm tabular-nums text-muted-foreground">{shown.length} of {staff.length}</span>}
              </div>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="h-7 w-7 animate-spin text-primary" />
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
                <AlertCircle className="h-8 w-8 text-red-400" />
                <p className="text-sm text-red-700">{loadError}</p>
                <Button variant="outline" size="sm" onClick={fetchStaff} className="gap-2">
                  <RefreshCw className="h-3.5 w-3.5" /> Try again
                </Button>
              </div>
            ) : staff.length === 0 ? (
              <div className="text-center py-16 text-muted-foreground">
                <ShieldOff className="h-10 w-10 mx-auto mb-3 opacity-40" />
                <p className="text-sm font-medium">No staff members yet</p>
                {canManageStaff && <p className="text-xs mt-1">Add the first one with Add staff.</p>}
              </div>
            ) : shown.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-medium">Nobody matches that search</p>
                <p className="mt-1 text-xs text-muted-foreground">Clear the search to see the whole team.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Staff member</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Extra permissions</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Last sign-in</TableHead>
                      <TableHead className="w-[180px]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map(member => {
                      const id = idOf(member);
                      const isSaving = savingId === id;
                      const isCurrentUser = id === currentUser?._id;
                      const on = isActive(member);
                      const { dial, phone } = phoneOf(member);
                      const phoneShown = phoneText(dial, phone);
                      return (
                        <TableRow key={id} className="group">
                          <TableCell>
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-semibold text-primary shrink-0">
                                {initials(member.name || member.email || '?')}
                              </div>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => openMember(id)}
                                  className="text-left font-medium text-sm hover:text-primary hover:underline"
                                >
                                  {member.name || member.email}
                                </button>
                                <p className="text-xs text-muted-foreground break-all">{member.email}</p>
                                {phoneShown && <p className="text-xs text-muted-foreground tabular-nums">{phoneShown}</p>}
                              </div>
                              {isCurrentUser && (
                                <Badge variant="outline" className="text-[10px]">You</Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant={member.role === 'admin' ? 'default' : 'secondary'} className="text-xs whitespace-nowrap">
                              {roleLabel(member.role)}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Tooltip>
                              <TooltipTrigger>
                                <span className="text-sm text-muted-foreground hover:text-foreground cursor-help">
                                  {permissionSummary(member.permissions, member.role)}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side="bottom" className="max-w-xs">
                                {member.permissions?.length
                                  ? member.permissions.map((p: string) => grantLabel(catalog, p)).join(', ')
                                  : member.role === CUSTOM_ROLE ? 'Custom role with nothing ticked yet' : 'Only what the role gives'}
                              </TooltipContent>
                            </Tooltip>
                          </TableCell>
                          <TableCell>
                            {canManageStaff && !isCurrentUser && ownerOk(member) ? (
                              <div className="flex items-center gap-2">
                                <Switch
                                  checked={on}
                                  onCheckedChange={v => toggleActive(id, v)}
                                  disabled={isSaving}
                                  aria-label={on ? 'Switch this account off' : 'Switch this account on'}
                                />
                                <span className="text-xs text-muted-foreground">
                                  {on ? 'Active' : 'Off'}
                                </span>
                              </div>
                            ) : (
                              <Badge variant={on ? 'outline' : 'secondary'} className="text-xs">
                                {on ? 'Active' : 'Off'}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                            {formatDate(member.lastLogin || member.last_login)}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              {isSaving
                                ? <Loader2 className="h-4 w-4 animate-spin text-primary" />
                                : (
                                  <>
                                    {canManageStaff && ownerOk(member) && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(member)} aria-label={isCurrentUser ? 'Edit your details' : 'Edit'}>
                                            <Pencil className="h-3.5 w-3.5" />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>{isCurrentUser ? 'Your name, phone and e-mail' : 'Details, access, where they work, password'}</TooltipContent>
                                      </Tooltip>
                                    )}
                                    {canReset(member) && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setResetTarget(member)} aria-label="Reset password">
                                            <LockKeyhole className="h-3.5 w-3.5" />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Reset password</TooltipContent>
                                      </Tooltip>
                                    )}
                                    {canManageStaff && on && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => giveAccess(member)} aria-label="Check sign-in">
                                            <KeyRound className="h-3.5 w-3.5" />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Check their Growcord ID sign-in, and give it if missing</TooltipContent>
                                      </Tooltip>
                                    )}
                                    {canReadLog && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button asChild variant="ghost" size="icon" className="h-7 w-7">
                                            <Link to={`/logs?actor_id=${encodeURIComponent(id)}`} aria-label="Their changes">
                                              <History className="h-3.5 w-3.5" />
                                            </Link>
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>What they changed</TooltipContent>
                                      </Tooltip>
                                    )}
                                    {canDeleteStaff && !isCurrentUser && on && ownerOk(member) && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-7 w-7 text-red-500 hover:text-red-600 hover:bg-red-50"
                                            onClick={() => setDeactivateTarget(member)}
                                            aria-label="Deactivate"
                                          >
                                            <UserX className="h-3.5 w-3.5" />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>Deactivate</TooltipContent>
                                      </Tooltip>
                                    )}
                                  </>
                                )
                              }
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* The member's details beside the list (USERS-1 S1), with the actions the viewer may take. */}
        <Sheet open={!!viewing} onOpenChange={(open: boolean) => { if (!open) closeMember(); }}>
          <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
            {viewing && (() => {
              const id = idOf(viewing);
              const isSelf = id === currentUser?._id;
              const on = isActive(viewing);
              const { dial, phone } = phoneOf(viewing);
              const phoneShown = phoneText(dial, phone);
              const grants: string[] = viewing.permissions ?? [];
              return (
                <>
                  <SheetHeader>
                    <SheetTitle className="flex flex-wrap items-center gap-2">
                      {viewing.name || viewing.email}
                      {isSelf && <Badge variant="outline" className="text-[10px]">You</Badge>}
                    </SheetTitle>
                    <SheetDescription>{roleLabel(viewing.role)}, {on ? 'active' : 'switched off'}</SheetDescription>
                  </SheetHeader>

                  <div className="mt-4 flex flex-wrap gap-2">
                    {canManageStaff && ownerOk(viewing) && (
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openEdit(viewing)}>
                        <Pencil className="h-3.5 w-3.5" /> {isSelf ? 'Edit my details' : 'Edit'}
                      </Button>
                    )}
                    {canReset(viewing) && (
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setResetTarget(viewing)}>
                        <LockKeyhole className="h-3.5 w-3.5" /> Reset password
                      </Button>
                    )}
                    {canManageStaff && on && (
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={savingId === id} onClick={() => giveAccess(viewing)}>
                        <KeyRound className="h-3.5 w-3.5" /> Check sign-in
                      </Button>
                    )}
                    {canReadLog && (
                      <Button size="sm" variant="outline" className="gap-1.5" asChild>
                        <Link to={`/logs?actor_id=${encodeURIComponent(id)}`}><History className="h-3.5 w-3.5" /> What they changed</Link>
                      </Button>
                    )}
                    {canDeleteStaff && !isSelf && on && ownerOk(viewing) && (
                      <Button size="sm" variant="outline" className="gap-1.5 text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => setDeactivateTarget(viewing)}>
                        <UserX className="h-3.5 w-3.5" /> Deactivate
                      </Button>
                    )}
                  </div>

                  <dl className="mt-5 divide-y">
                    <Fact label="Name">{viewing.name || '-'}</Fact>
                    <Fact label={(
                      <span className="inline-flex items-center gap-1">
                        Signs in with
                        <InfoTip text="The e-mail to type at sign-in. Use this address, not an older one they used before." />
                      </span>
                    )}>
                      {viewing.email ? (
                        <a href={mailtoHref(viewing.email)} className="inline-flex items-center gap-1 break-all text-primary hover:underline">
                          <Mail className="h-3.5 w-3.5 shrink-0" />{viewing.email}
                        </a>
                      ) : '-'}
                    </Fact>
                    <Fact label="Phone">
                      {phoneShown ? (
                        <a href={telHref(dial, phone)} className="inline-flex items-center gap-1 tabular-nums text-primary hover:underline">
                          <Phone className="h-3.5 w-3.5" />{phoneShown}
                        </a>
                      ) : '-'}
                    </Fact>
                    <Fact label="Role">{roleLabel(viewing.role)}</Fact>
                    <Fact label="Extra permissions">
                      {grants.length
                        ? grants.map((g) => grantLabel(catalog, g)).join(', ')
                        : viewing.role === CUSTOM_ROLE ? 'Nothing ticked yet' : 'None, only what the role gives'}
                    </Fact>
                    <Fact label="Warehouse area">{areaWords(viewing)}</Fact>
                    <Fact label="Sales channels">{channelWords(viewing)}</Fact>
                    <Fact label="Status">
                      {canManageStaff && !isSelf && ownerOk(viewing) ? (
                        <span className="inline-flex items-center gap-2">
                          <Switch
                            checked={on}
                            onCheckedChange={(v) => toggleActive(id, v)}
                            disabled={savingId === id}
                            aria-label={on ? 'Switch this account off' : 'Switch this account on'}
                          />
                          {on ? 'Active' : 'Off'}
                        </span>
                      ) : (on ? 'Active' : 'Off')}
                    </Fact>
                    <Fact label="Last sign-in">
                      {(viewing.lastLogin || viewing.last_login) ? localeDateTime(viewing.lastLogin || viewing.last_login) : 'Never'}
                    </Fact>
                  </dl>

                  {/* STAFF-SETUP-1 G3c: the whole of what they can use, module by module, not only the extras. */}
                  <section className="mt-5 space-y-2">
                    <h3 className="flex items-center gap-1 text-sm font-semibold">
                      Modules they can use
                      <InfoTip text="What comes with their role and what was ticked for them, read together. Each call is still checked by the server." />
                    </h3>
                    <StaffModules catalog={catalog} role={viewing.role || 'staff'} permissions={grants} />
                  </section>
                </>
              );
            })()}
          </SheetContent>
        </Sheet>

        {resetTarget && (
          <StaffPasswordDialog key={idOf(resetTarget)} member={resetTarget} onClose={() => setResetTarget(null)} />
        )}

        {editingStaff && (
          <StaffEditDialog
            key={idOf(editingStaff)}
            member={editingStaff}
            catalog={catalog}
            roleChoices={roleChoices}
            isSelf={idOf(editingStaff) === currentUser?._id}
            viewerIsOwner={viewerIsOwner}
            passwordBlocked={passwordBlocked(editingStaff)}
            onClose={() => setEditingStaff(null)}
            onSaved={afterEdit}
          />
        )}

        {/* ── Create Staff Modal ─────────────────────────────────────────────── */}
        <Dialog open={showCreate} onOpenChange={open => { if (open) setShowCreate(true); else closeCreate(); }}>
          <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <UserPlus className="h-5 w-5" /> Add staff member
              </DialogTitle>
              <DialogDescription>
                They sign in with their Growcord ID: an existing one is linked by e-mail, otherwise one is made for them.
              </DialogDescription>
            </DialogHeader>
            {/* The form holds the typed fields only; the pickers below sit outside it, so a button or Enter inside them
                (the warehouse area search) never sends the form. Add staff member submits it by its id. */}
            <form id="staff-add-form" onSubmit={handleCreate} className="space-y-5 pt-2">
              {/* A password manager files the first password under the new member, never the viewer's own login. */}
              <input type="text" name="username" autoComplete="username" value={createForm.email} readOnly hidden />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="staff-name">Full name *</Label>
                  <Input
                    id="staff-name"
                    placeholder="Jane Doe"
                    value={createForm.name}
                    onChange={e => setCreateForm(p => ({ ...p, name: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="staff-email">E-mail *</Label>
                  <Input
                    id="staff-email"
                    type="email"
                    placeholder="jane@store.com"
                    value={createForm.email}
                    onChange={e => setCreateForm(p => ({ ...p, email: e.target.value }))}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Phone (optional)</Label>
                <PhoneInput
                  value={createForm.phone}
                  dialCode={createForm.dial}
                  onChange={({ number, dialCode }) => setCreateForm(p => ({ ...p, phone: number, dial: dialCode }))}
                />
              </div>
              <RoleSelect
                id="staff-role"
                value={createForm.role}
                onChange={role => setCreateForm(p => ({ ...p, role }))}
                choices={roleChoices}
                catalog={catalog}
              />
              <div className="space-y-1.5">
                <Label htmlFor="staff-password" className="flex items-center gap-1">
                  First password (optional)
                  <InfoTip text="Used only when this e-mail has no Growcord ID yet. Someone who already has one keeps their own password." />
                </Label>
                <div className="relative">
                  <Input
                    id="staff-password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="At least 8 characters"
                    value={createForm.password}
                    onChange={e => setCreateForm(p => ({ ...p, password: e.target.value }))}
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(p => !p)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </form>

            <div className="space-y-5 pt-5">
              {/* Where they work (optional): nothing chosen means every sales channel and everywhere in the warehouse. */}
              <div className="rounded-md border">
                <button
                  type="button"
                  onClick={() => setCreateWhere(v => !v)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-primary/5"
                  aria-expanded={createWhere}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">Where they work (optional)</span>
                    <span className="block text-xs text-muted-foreground">
                      {createForm.channels.length
                        ? createForm.channels.map(c => channelLabel(channelList, c)).join(', ')
                        : 'Every sales channel'}
                      {', '}
                      {(createForm.area.facilities.length || createForm.area.nodes.length)
                        ? `${createForm.area.facilities.length + createForm.area.nodes.length} warehouse ${createForm.area.facilities.length + createForm.area.nodes.length === 1 ? 'place' : 'places'}`
                        : 'anywhere in the warehouse'}
                    </span>
                  </span>
                  {createWhere ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
                </button>
                {createWhere && (
                  <div className="space-y-5 border-t px-3 py-3">
                    <div>
                      <h4 className="mb-2 flex items-center gap-1 text-sm font-medium">
                        Sales channels
                        <InfoTip text="The channels whose orders and sales this person works with. Nothing ticked means every channel." />
                      </h4>
                      <ChannelPicker value={createForm.channels} onChange={channels => setCreateForm(p => ({ ...p, channels }))} />
                    </div>
                    <div className="border-t pt-4">
                      <h4 className="mb-2 text-sm font-medium">Warehouse area</h4>
                      <WarehouseAreaPicker value={createForm.area} onChange={area => setCreateForm(p => ({ ...p, area }))} />
                    </div>
                  </div>
                )}
              </div>

              {/* Permissions */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-semibold">{createForm.role === CUSTOM_ROLE ? 'Modules they can use' : 'Extra permissions'}</Label>
                  {/* No "select all": every permission is what the Administrator role is
                      for, and a staff account holding all of them defeats least privilege. */}
                  <Button type="button" variant="outline" size="sm" className="h-7 text-xs"
                    onClick={() => setCreateForm(p => ({ ...p, permissions: [] }))}>
                    Clear
                  </Button>
                </div>
                <PermissionPicker
                  value={createForm.permissions}
                  role={createForm.role}
                  onChange={next => setCreateForm(p => ({ ...p, permissions: next }))}
                />
              </div>

              {createError && (
                <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />{createError}
                </div>
              )}

              <div className="flex gap-2 justify-end pt-1">
                <Button type="button" variant="outline" onClick={closeCreate}>Cancel</Button>
                <Button type="submit" form="staff-add-form" disabled={creating} className="gap-2">
                  {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                  {creating ? 'Adding...' : 'Add staff member'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* ── Deactivate Confirm ─────────────────────────────────────────────── */}
        <Dialog open={!!deactivateTarget} onOpenChange={(open: boolean) => { if (!open) setDeactivateTarget(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-red-600">
                <UserX className="h-5 w-5" /> Deactivate this account?
              </DialogTitle>
              <DialogDescription>
                <strong>{deactivateTarget?.name || deactivateTarget?.email}</strong> can no longer sign in to this
                store. Their orders, sales and changes stay on record, and you can switch the account back on at any time.
              </DialogDescription>
            </DialogHeader>
            <div className="flex gap-2 justify-end pt-2">
              <Button variant="outline" onClick={() => setDeactivateTarget(null)}>Cancel</Button>
              <Button onClick={handleDeactivate} className="bg-red-600 hover:bg-red-700 text-white">
                Deactivate
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
};

export default Staff;
