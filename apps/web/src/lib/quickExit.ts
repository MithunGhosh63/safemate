import { useSyncExternalStore } from "react";
import { queryClient } from "./queries";

/**
 * Quick exit: one tap leaves SafeMate for an ordinary page, for when someone comes close.
 * Turned on per phone (it is a choice about this phone and who sees it), off by default.
 * She stays logged in, so the SOS is still one hold away when she opens the app again.
 */
const KEY = "safemate.quickExit";
const EXIT_URL = "https://www.google.com/";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setQuickExit(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // storage blocked: the button just won't stay on after a reload
  }
  listeners.forEach((l) => l());
}

export function useQuickExit(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);
}

export function quickExit() {
  // Forget what is on screen in memory, then leave without adding a history entry.
  queryClient.clear();
  document.body.style.visibility = "hidden";
  window.location.replace(EXIT_URL);
}
