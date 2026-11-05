import type { LocationInput } from "@safemate/shared"; // type only
import type { Contact, Me, Trip } from "@safemate/shared/types";
import { useSyncExternalStore } from "react";

/**
 * What the app keeps on her own phone so SOS still works without internet:
 * her profile and her trusted people's names and numbers. Cleared on log out.
 */
const DATA_KEY = "sm_offline_v1";
const PENDING_KEY = "sm_pending_sos_v1";
const TRIP_KEY = "sm_trip_v1";

type SavedContact = Pick<Contact, "id" | "name" | "phone" | "priority">;
interface OfflineData {
  me?: Me;
  contacts?: SavedContact[];
}

function read<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: offline help is best effort */
  }
}

export function saveMeOffline(me: Me | null) {
  if (!me) return clearOffline();
  write(DATA_KEY, { ...(read<OfflineData>(DATA_KEY) ?? {}), me });
}
export function saveContactsOffline(contacts: Contact[]) {
  const slim = contacts.map(({ id, name, phone, priority }) => ({ id, name, phone, priority }));
  write(DATA_KEY, { ...(read<OfflineData>(DATA_KEY) ?? {}), contacts: slim });
}
export const offlineMe = () => read<OfflineData>(DATA_KEY)?.me ?? null;
export const offlineContacts = () => read<OfflineData>(DATA_KEY)?.contacts ?? null;

export function clearOffline() {
  write(DATA_KEY, null);
  write(TRIP_KEY, null);
  writePendingSos(null);
}

/** Her safe trip, so the countdown still shows if the app is reopened without internet. */
export const offlineTrip = () => read<Trip>(TRIP_KEY);
export const saveTripOffline = (t: Trip | null) => write(TRIP_KEY, t);

/** An SOS pressed while offline. Sent to the server as soon as it can be reached. */
export interface PendingSos {
  createdAt: string;
  location?: LocationInput;
  battery?: number;
  /** people she opened the SMS app for, reported once the alert exists */
  smsContactIds: string[];
}
export const readPendingSos = () => read<PendingSos>(PENDING_KEY);

const pendingListeners = new Set<() => void>();
export function writePendingSos(p: PendingSos | null) {
  write(PENDING_KEY, p);
  pendingListeners.forEach((l) => l());
}

/** Called whenever the waiting offline SOS changes, from any screen. */
export function onPendingSosChange(l: () => void): () => void {
  pendingListeners.add(l);
  return () => {
    pendingListeners.delete(l);
  };
}

/** True while an offline SOS is waiting to be sent (the layout hides its tabs, like during an alert). */
export function useHasPendingSos(): boolean {
  return useSyncExternalStore(
    (l) => {
      pendingListeners.add(l);
      return () => pendingListeners.delete(l);
    },
    () => readPendingSos() !== null,
  );
}

/** No answer from the server: no network, or the server/proxy is down. */
export function isUnreachable(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  return status === 0 || (typeof status === "number" && status >= 500);
}
