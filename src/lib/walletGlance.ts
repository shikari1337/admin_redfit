/**
 * The store wallet at a glance (DASH-2JAN, owner 2 Jan 2027: the header shows the wallet balance, red when it cannot
 * cover a usual day's spend; the dashboard shows the wallet beside the sales). ONE read for the header chip and the
 * dashboard, kept light on the server:
 *   - the balance (`GET /wallet`) at most once every 5 minutes for the whole browser, not per tab;
 *   - the usual day's spend (`GET /wallet/spend` over the last 7 finished days) at most once every 30 minutes;
 *   - only while a tab is on screen (`useVisibleInterval`); the other tabs take the answer from localStorage.
 * A failed read keeps the last answer and tries again at the next turn; a person without `billing.read` asks nothing.
 * Short (red, with the word Low) is the owner's one rule: less can be spent now than a usual day takes. The server's
 * own low flag plays no part (review 1 S1: a store with no wallet yet answers low at zero).
 */
import { useCallback, useEffect, useState } from 'react';
import { walletAPI } from '../services/api';
import { storeKeyNow } from './v2/tenant';
import { stampTurn, useVisibleInterval } from './pageActive';
import { todayIso } from '../utils/date';
import { addDays } from '../components/dashboard/periods';
import { canSpend, storeWalletOf } from '../components/growship/WalletCard';

const BALANCE_MS = 5 * 60_000;
const USUAL_MS = 30 * 60_000;
/** How often a tab on screen checks whether a read is due (it asks only when one is). */
const CHECK_MS = 60_000;
const USUAL_DAYS = 7;

export interface WalletGlance {
  /** False while the store has no wallet yet (the server opens one on the first movement). */
  exists: boolean;
  balance: number;
  canSpend: number;
  currency: string;
  /** Spent per day over the last 7 finished days; null before the first read, or on a server without it. */
  usualDay: number | null;
  balanceAt: number;
  usualAt: number;
}

const keyFor = (store: string) => `gc_wallet_glance:${store}`;
/** When a tab of this browser last asked for the balance, answered or not: a failing read is also asked once in 5 minutes. */
const triedKey = (store: string) => `gc_wallet_glance_tried:${store}`;
/** The same for the usual day's read, so two hooks on one screen (header and dashboard) ask it once. */
const usualTriedKey = (store: string) => `gc_wallet_glance_usual_tried:${store}`;

function triedAt(key: string): number {
  try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
}

function read(store: string | undefined): WalletGlance | null {
  if (!store) return null;
  try {
    const raw = localStorage.getItem(keyFor(store));
    return raw ? (JSON.parse(raw) as WalletGlance) : null;
  } catch { return null; }
}

function write(store: string, g: WalletGlance): void {
  try { localStorage.setItem(keyFor(store), JSON.stringify(g)); } catch { /* private mode: this tab keeps its own */ }
}

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** Cannot cover a usual day: less can be spent now than a usual day's spend (none known, never short). */
export const walletShort = (g: WalletGlance | null): boolean =>
  !!g && g.exists !== false && g.usualDay !== null && g.usualDay > 0 && g.canSpend < g.usualDay;

export function useWalletGlance(enabled: boolean): WalletGlance | null {
  const [glance, setGlance] = useState<WalletGlance | null>(() => (enabled ? read(storeKeyNow()) : null));

  const turn = useCallback(async () => {
    const store = storeKeyNow();
    if (!store) return;
    const now = Date.now();
    const kept = read(store);
    let next: WalletGlance | null = kept;
    if ((!kept || now - kept.balanceAt >= BALANCE_MS) && now - triedAt(triedKey(store)) >= BALANCE_MS) {
      stampTurn(triedKey(store));
      try {
        const raw = await walletAPI.get();
        const w = storeWalletOf(raw);
        if (w) {
          next = {
            // `low_balance_threshold` is null only in the view of a store with no wallet yet (platform views/store.rs).
            exists: w.low_balance_threshold !== null,
            balance: w.balance,
            canSpend: canSpend(w),
            currency: String(raw?.currency ?? kept?.currency ?? 'INR'),
            usualDay: kept?.usualDay ?? null,
            balanceAt: now,
            usualAt: kept?.usualAt ?? 0,
          };
          write(store, next);
        }
      } catch { /* the last answer stays; the next turn tries again */ }
    }
    if (next && now - next.usualAt >= USUAL_MS && now - triedAt(usualTriedKey(store)) >= USUAL_MS) {
      stampTurn(usualTriedKey(store));
      const today = todayIso();
      const base: WalletGlance = next;
      try {
        const s = await walletAPI.getSpend({ from: addDays(today, -USUAL_DAYS), to: addDays(today, -1) });
        next = { ...base, usualDay: num(s?.spent) / USUAL_DAYS, usualAt: now };
      } catch {
        // A server without the route: no usual day, asked again in 30 minutes, never every minute.
        next = { ...base, usualAt: now };
      }
      write(store, next);
    }
    setGlance(next);
  }, []);

  useVisibleInterval(() => { void turn(); }, CHECK_MS, enabled);

  // Another tab's read lands here without a request of this tab's own.
  useEffect(() => {
    if (!enabled) return undefined;
    const onStorage = (e: StorageEvent) => {
      const store = storeKeyNow();
      if (store && e.key === keyFor(store)) setGlance(read(store));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [enabled]);

  return enabled ? glance : null;
}
