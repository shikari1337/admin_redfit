/**
 * "My attendance" for every staff login (PEOPLE-2P, owner 2 Dec 2026: the whole team signs in, with attendance,
 * leave and payroll connected). The office team works in this admin and never opens the WMS panel, so their punch,
 * attendance, leave and payslips are one press away here: Growcord People's My work page (`/me`), which every
 * signed-in member of the store may open, and which says so plainly when HR has not set the person up yet.
 *
 * Where it goes: `productUrl('people', '/me')` in `lib/menu.ts`, the same sibling rule as the product tabs
 * (`admin-<store>.gc.mw` becomes `people-<store>.gc.mw`); never a hand-typed host. Only in the full suite admin,
 * like the product tabs: a single-product build has no People host beside it.
 */
import React from 'react';
import { CalendarCheck } from 'lucide-react';
import { productUrl } from '../lib/menu';
import { IS_SUITE } from '../lib/product';

export const MY_ATTENDANCE_LABEL = 'My attendance';
export const MY_ATTENDANCE_TIP = 'Punch in and out, and see your attendance, leave and payslips, in Growcord People.';

/** The People page, or null where this build has no People beside it. */
export function myAttendanceHref(): string | null {
  return IS_SUITE ? productUrl('people', '/me') : null;
}

/** The header entry: an icon and a word on a phone (48 px to tap), the full label on a wider screen. */
export const MyAttendanceLink: React.FC = () => {
  const href = myAttendanceHref();
  if (!href) return null;
  return (
    <a
      href={href}
      title={MY_ATTENDANCE_TIP}
      aria-label={MY_ATTENDANCE_LABEL}
      data-my-attendance
      className="inline-flex h-12 min-w-12 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-medium text-ink-soft hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 md:h-9 md:px-2.5"
    >
      <CalendarCheck className="size-5 shrink-0 md:size-4" aria-hidden />
      <span className="sm:hidden">Attendance</span>
      <span className="hidden sm:inline">{MY_ATTENDANCE_LABEL}</span>
    </a>
  );
};

export default MyAttendanceLink;
