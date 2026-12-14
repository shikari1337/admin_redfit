import React, { useMemo, useState } from 'react';
import { AlertCircle, Loader2, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import InfoTip from '../common/InfoTip';
import PhoneInput, { DEFAULT_DIAL } from '../PhoneInput';
import PermissionPicker, { CUSTOM_ROLE, type Catalog } from '../PermissionPicker';
import WarehouseAreaPicker, { type WarehouseAreaValue } from './WarehouseAreaPicker';
import ChannelPicker from './ChannelPicker';
import RoleSelect from './RoleSelect';
import { StaffPasswordPanel } from './StaffPasswordDialog';
import { staffAPI } from '../../services/api';
import { errText, sameSet } from './staffWords';

/**
 * ONE place to change a staff member (STAFF-SETUP-1 D4): Details (name, phone, sign-in e-mail), Access (role and
 * modules), Where they work (sales channels, warehouse area) and Password (the password panel). Save sends only what
 * changed. On the viewer's own account only Details is offered: nobody changes their own role, modules or reach
 * (the server refuses it, `identity.own_access_protected`). The sign-in e-mail is an account owner's change only
 * (DEC-109 (3)); everyone else sees it read only.
 *
 * The warehouse area is its own call after the rest, as before (it validates the area ids), so a refusal there is
 * never reported as a save of the other parts that did not happen, or the other way round.
 */

type Part = 'details' | 'access' | 'where' | 'password';

const listOf = (m: any, snake: string, camel: string): string[] => {
  const v = m?.[snake] ?? m?.[camel];
  return Array.isArray(v) ? v : [];
};

export interface StaffEditProps {
  member: any;
  catalog: Catalog | null;
  roleChoices: string[];
  /** The viewer's own account: Details only. */
  isSelf: boolean;
  /** The viewer holds `*`: may change the sign-in e-mail. */
  viewerIsOwner: boolean;
  /** Null when the password part is offered; else the words why not (an account that is off ...). */
  passwordBlocked: string | null;
  onClose: () => void;
  /**
   * After a save: the fields written (snake_case), the server's answer (the account and its `access`), and whether the
   * warehouse area was refused after the rest was saved.
   */
  onSaved: (id: string, fields: Record<string, unknown>, saved: any, areaRefused: boolean) => void;
}

const StaffEditDialog: React.FC<StaffEditProps> = ({
  member, catalog, roleChoices, isSelf, viewerIsOwner, passwordBlocked, onClose, onSaved,
}) => {
  const id: string = member?._id || member?.id;
  // What the account holds now; moves forward after a save that wrote part of the changes (the area refused).
  const [orig, setOrig] = useState(() => ({
    name: String(member?.name ?? ''),
    email: String(member?.email ?? ''),
    phone: String(member?.phone_number ?? member?.phoneNumber ?? ''),
    dial: String(member?.dial_code ?? member?.dialCode ?? ''),
    role: String(member?.role || 'staff'),
    perms: [...(member?.permissions ?? [])] as string[],
    channels: listOf(member, 'channel_access', 'channelAccess'),
    facilities: listOf(member, 'warehouse_access', 'warehouseAccess'),
    nodes: listOf(member, 'warehouse_node_access', 'warehouseNodeAccess'),
  }));

  const [part, setPart] = useState<Part>('details');
  const [name, setName] = useState(orig.name);
  const [email, setEmail] = useState(orig.email);
  const [phone, setPhone] = useState({ number: orig.phone, dialCode: orig.dial });
  const [role, setRole] = useState(orig.role);
  const [perms, setPerms] = useState<string[]>(orig.perms);
  const [channels, setChannels] = useState<string[]>(orig.channels);
  const [area, setArea] = useState<WarehouseAreaValue>({ facilities: orig.facilities, nodes: orig.nodes });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [areaNote, setAreaNote] = useState('');

  // What changed, part by part: only these are sent.
  const changes = useMemo(() => {
    const body: Record<string, unknown> = {};
    if (name.trim() !== orig.name) body.name = name.trim();
    const numberNow = phone.number.trim();
    if (numberNow !== orig.phone || (numberNow && (phone.dialCode || DEFAULT_DIAL) !== (orig.dial || DEFAULT_DIAL))) {
      // An emptied number clears the number only: the server never clears a dial code (a blank one is refused, and
      // that would refuse the whole save), so the stored dial code stays.
      body.phone_number = numberNow;
      if (numberNow) body.dial_code = phone.dialCode || DEFAULT_DIAL;
    }
    if (viewerIsOwner && email.trim() !== orig.email) body.email = email.trim();
    if (!isSelf) {
      if (role !== orig.role) body.role = role;
      if (!sameSet(perms, orig.perms)) body.permissions = perms;
      if (!sameSet(channels, orig.channels)) body.channel_access = channels;
    }
    const areaChanged = !isSelf && (!sameSet(area.facilities, orig.facilities) || !sameSet(area.nodes, orig.nodes));
    return { body, areaChanged };
  }, [name, phone, email, role, perms, channels, area, orig, isSelf, viewerIsOwner]);

  const dirty = {
    details: ['name', 'phone_number', 'email'].some((k) => k in changes.body),
    access: ['role', 'permissions'].some((k) => k in changes.body),
    where: 'channel_access' in changes.body || changes.areaChanged,
  };
  const anything = Object.keys(changes.body).length > 0 || changes.areaChanged;

  const save = async () => {
    if (!anything || saving) return;
    if ('name' in changes.body && !String(changes.body.name)) { setPart('details'); setError('A name is needed.'); return; }
    if ('email' in changes.body && !/^[^\s@]+@[^\s@]+$/.test(String(changes.body.email))) {
      setPart('details'); setError('Type the full e-mail they will sign in with.'); return;
    }
    setSaving(true); setError(''); setAreaNote('');
    const fields: Record<string, unknown> = { ...changes.body };
    let saved: any = null;
    try {
      if (Object.keys(changes.body).length) saved = await staffAPI.update(id, changes.body as any);
    } catch (e: any) {
      setError(errText(e, 'The changes were not saved.'));
      setSaving(false);
      return;
    }
    const b = changes.body as Record<string, any>;
    if (Object.keys(b).length) {
      // A second Save after a refused area sends only what is still unsaved.
      setOrig((o) => ({
        ...o,
        ...('name' in b ? { name: b.name } : {}),
        ...('email' in b ? { email: b.email } : {}),
        ...('phone_number' in b ? { phone: b.phone_number, dial: b.dial_code ?? o.dial } : {}),
        ...('role' in b ? { role: b.role } : {}),
        ...('permissions' in b ? { perms: b.permissions } : {}),
        ...('channel_access' in b ? { channels: b.channel_access } : {}),
      }));
    }
    let areaOk = true;
    if (changes.areaChanged) {
      try {
        await staffAPI.setWarehouseAccess(id, { warehouse_access: area.facilities, warehouse_node_access: area.nodes });
        fields.warehouse_access = area.facilities;
        fields.warehouse_node_access = area.nodes;
      } catch (e: any) {
        areaOk = false;
        setAreaNote(errText(e, 'The warehouse area could not be saved.')
          + (Object.keys(changes.body).length ? ' Everything else was saved.' : ''));
        setPart('where');
      }
    }
    // Tell the page only what was written: an area-only change that was refused wrote nothing.
    if (Object.keys(changes.body).length || (changes.areaChanged && areaOk)) onSaved(id, fields, saved, !areaOk);
    setSaving(false);
    if (areaOk) onClose();
  };

  const isCustom = role === CUSTOM_ROLE;
  const ticked = perms.length;
  /** A small mark on a part that has unsaved changes. */
  const dot = (on: boolean) => (on ? <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-primary" aria-label="changed" /> : null);

  const details = (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="edit-name">Full name</Label>
        <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </div>
      <div className="space-y-1.5">
        <Label>Phone</Label>
        <PhoneInput value={phone.number} dialCode={phone.dialCode || undefined} onChange={setPhone} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="edit-email" className="flex items-center gap-1">
          Signs in with
          <InfoTip text={!viewerIsOwner
            ? `The e-mail ${isSelf ? 'you type' : 'they type'} at sign-in. Only the account owner can change it.`
            : isSelf
              ? 'The e-mail you type at sign-in. A new address moves your account, with its role and modules, to the Growcord ID of that address, or one is made for it. You sign in with the new address from then on, and reset links go there.'
              : 'The e-mail they type at sign-in. A new address moves this account, with its role and modules, to the Growcord ID of that address, or one is made for it. They sign in with the new address from then on, and reset links go there.'} />
        </Label>
        {viewerIsOwner ? (
          <>
            <Input id="edit-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
            {'email' in changes.body && (
              <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                {isSelf ? 'From your next sign-in you use' : 'From the next sign-in they use'} the new address, not {orig.email || 'the old one'}.
              </p>
            )}
          </>
        ) : (
          <p id="edit-email" className="break-all text-sm">{orig.email || '-'}</p>
        )}
      </div>
    </div>
  );

  return (
    <Dialog open onOpenChange={(open: boolean) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Pencil className="h-5 w-5" /> {isSelf ? 'Your details' : 'Edit staff member'}
          </DialogTitle>
          <DialogDescription>
            {member?.name || member?.email}{member?.name && member?.email ? ` (${member.email})` : ''}
            {isSelf && (
              <span className="ml-1 inline-flex items-center align-middle">
                <InfoTip text="Your own role, modules and where you work are changed by another manager or the account owner, never by yourself." />
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        {isSelf ? (
          <div className="pt-2">{details}</div>
        ) : (
          <Tabs value={part} onValueChange={(v) => setPart(v as Part)} className="pt-1">
            <TabsList className="grid h-auto w-full grid-cols-2 gap-1 bg-primary/5 sm:grid-cols-4">
              <TabsTrigger value="details" className="py-1.5 data-[state=active]:bg-white">Details{dot(dirty.details)}</TabsTrigger>
              <TabsTrigger value="access" className="py-1.5 data-[state=active]:bg-white">Access{dot(dirty.access)}</TabsTrigger>
              <TabsTrigger value="where" className="py-1.5 data-[state=active]:bg-white">Where they work{dot(dirty.where)}</TabsTrigger>
              <TabsTrigger value="password" className="py-1.5 data-[state=active]:bg-white">Password</TabsTrigger>
            </TabsList>

            <TabsContent value="details" className="pt-3">{details}</TabsContent>

            <TabsContent value="access" className="space-y-4 pt-3">
              <RoleSelect id="edit-role" value={role} onChange={setRole} choices={roleChoices} catalog={catalog} fromRole={orig.role} />
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">
                  {isCustom
                    ? `${ticked} ticked`
                    : `${ticked} extra permission${ticked === 1 ? '' : 's'} ticked`}
                </span>
                {/* No "select all": granting every permission is what the admin ROLE is for; a staff account with
                    all of them is an admin with extra steps, and it defeats least privilege. */}
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => setPerms([])}>
                  {isCustom ? 'Clear all ticks' : 'Clear extras'}
                </Button>
              </div>
              <PermissionPicker value={perms} role={role} onChange={setPerms} />
            </TabsContent>

            <TabsContent value="where" className="space-y-5 pt-3">
              <div>
                <h4 className="mb-2 flex items-center gap-1 text-sm font-medium">
                  Sales channels
                  <InfoTip text="The channels whose orders and sales this person works with. Nothing ticked means every channel." />
                </h4>
                <ChannelPicker value={channels} onChange={setChannels} />
              </div>
              {/* Where they may work: migration 217, plan 4.2, ask A10. */}
              <div className="border-t pt-4">
                <h4 className="mb-2 text-sm font-medium">Warehouse area</h4>
                <WarehouseAreaPicker value={area} onChange={setArea} />
                {areaNote && (
                  <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">{areaNote}</p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="password" className="pt-3">
              {passwordBlocked
                ? <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{passwordBlocked}</p>
                : <StaffPasswordPanel member={member} />}
            </TabsContent>
          </Tabs>
        )}

        {error && (
          <div className="mt-3 flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />{error}
          </div>
        )}
        {areaNote && part !== 'where' && (
          <p className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">{areaNote}</p>
        )}

        <div className="flex justify-end gap-2 pt-3">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={save} disabled={!anything || saving} className="gap-2">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {anything ? 'Save changes' : 'Nothing changed'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default StaffEditDialog;
