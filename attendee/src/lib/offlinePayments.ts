import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

/**
 * Reservations the person chose to pay the organizer for (2026-12-04), kept
 * on the phone so My Tickets can show "Awaiting payment" and reopen the
 * payment page — its link carries a token the API gives only once, at
 * reserving. Removed once the payment is settled (paid, cancelled, expired).
 * A handful at most; the newest first.
 */
export type PendingOffline = { id: string; token: string; title: string; startsAt: string | null; amountCents: number; currency: string; dueAt: string };

const KEY = 'eventsli.app.offlinePayments';
const SECURE = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const MAX = 8;

type State = {
  list: PendingOffline[];
  loaded: boolean;
  load: () => Promise<void>;
  add: (p: PendingOffline) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

async function save(list: PendingOffline[]) {
  try {
    if (list.length) await SecureStore.setItemAsync(KEY, JSON.stringify(list), SECURE);
    else await SecureStore.deleteItemAsync(KEY, SECURE);
  } catch { /* the page still works; only the shortcut is lost */ }
}

export const useOfflinePayments = create<State>((set, get) => ({
  list: [],
  loaded: false,
  async load() {
    if (get().loaded) return;
    try {
      const raw = await SecureStore.getItemAsync(KEY, SECURE);
      set({ list: raw ? (JSON.parse(raw) as PendingOffline[]) : [], loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  async add(p) {
    await get().load();
    const list = [p, ...get().list.filter((x) => x.id !== p.id)].slice(0, MAX);
    set({ list });
    await save(list);
  },
  async remove(id) {
    await get().load();
    const list = get().list.filter((x) => x.id !== id);
    if (list.length === get().list.length) return;
    set({ list });
    await save(list);
  },
}));
