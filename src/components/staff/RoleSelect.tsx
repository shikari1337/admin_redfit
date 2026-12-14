import React from 'react';
import { AlertCircle } from 'lucide-react';
import { Label } from '@/components/ui/label';
import InfoTip from '../common/InfoTip';
import { FLOOR_ROLES } from '../../lib/rbac';
import { CUSTOM_ROLE, offersCustom, type Catalog } from '../PermissionPicker';
import { roleDesc, roleWords } from './staffWords';

/** Why Custom is not always the right move: some things go by the role's NAME, not by its permissions (lead, 14 Dec). */
const CUSTOM_NOTICES = 'Notices that go to a role, such as Item not found by the picker, follow the role name. If this person should keep getting them, keep their role, or add Custom to that notice in the notification settings.';
const CUSTOM_FLOOR = 'Pickers and packers should keep their own role: the warehouse phone screens open by it.';

/**
 * The role choice of Add staff and Edit. The list is the server's catalogue (`roles`), so Custom shows when the server
 * lists it; the words are the catalogue's own label, else the admin's table. `fromRole` is the member's role before
 * this edit: moving a warehouse floor role to Custom shows the floor sentence as a visible line, not only in the tip.
 */
const RoleSelect: React.FC<{
  id: string;
  value: string;
  onChange: (role: string) => void;
  choices: string[];
  catalog: Catalog | null;
  fromRole?: string;
}> = ({ id, value, onChange, choices, catalog, fromRole }) => {
  const isCustom = value === CUSTOM_ROLE;
  const desc = roleDesc(catalog, value);
  const floorToCustom = isCustom && !!fromRole && fromRole !== CUSTOM_ROLE && FLOOR_ROLES.includes(fromRole);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1">
        Role
        <InfoTip
          text={isCustom ? (
            <span className="block space-y-1.5">
              <span className="block">{desc || 'They get only the modules and actions you tick below.'}</span>
              <span className="block">{CUSTOM_NOTICES}</span>
              <span className="block">{CUSTOM_FLOOR}</span>
            </span>
          ) : (
            desc || `The role decides which panels they work in and what they may do there. Extra permissions add to it; to take access away, pick a narrower role${offersCustom(catalog) ? ', or Custom to choose every tick yourself' : ''}.`
          )}
        />
      </Label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
      >
        {!choices.includes(value) && <option value={value}>{roleWords(catalog, value)}</option>}
        {choices.map((r) => (
          <option key={r} value={r}>{roleWords(catalog, r)}</option>
        ))}
      </select>
      {floorToCustom && (
        <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          {CUSTOM_FLOOR}
        </p>
      )}
    </div>
  );
};

export default RoleSelect;
