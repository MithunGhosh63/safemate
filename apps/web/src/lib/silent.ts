import { useSyncExternalStore } from "react";

/**
 * After the duress PIN the alert looks ended, but her location keeps going to her people
 * while this page stays open. Kept in memory only: nothing on screen or in storage shows it.
 */
let silentId: string | null = null;
const listeners = new Set<() => void>();

export function setSilentAlert(id: string | null) {
  silentId = id;
  listeners.forEach((l) => l());
}

export function useSilentAlert(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => silentId,
  );
}
