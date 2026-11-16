import { useEffect, useState } from 'react';
import { getFulfilmentBoard } from '../lib/v2/flow';

/**
 * The live counts the menu shows beside an item (`MenuItem.badge`). Today one: `needs_person`, the orders the
 * automatic rule held plus the steps held for a person (`GET /commerce/fulfilment/board`, `orders.read`).
 * Read when the menu opens and every minute while the page is in view; a refusal or an older server shows no
 * count (never an error in the menu). Nothing is read for a person without the permission.
 */
export type MenuBadges = Partial<Record<'needs_person', number>>;

export function useMenuBadges(enabled: boolean): MenuBadges {
  const [badges, setBadges] = useState<MenuBadges>({});
  useEffect(() => {
    if (!enabled) { setBadges({}); return; }
    let live = true;
    const read = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      getFulfilmentBoard()
        .then((b) => { if (live) setBadges({ needs_person: Math.max(0, (b?.needs_person ?? 0) + (b?.held_steps ?? 0)) }); })
        .catch(() => { if (live) setBadges({}); });
    };
    read();
    const t = window.setInterval(read, 60000);
    return () => { live = false; window.clearInterval(t); };
  }, [enabled]);
  return badges;
}
