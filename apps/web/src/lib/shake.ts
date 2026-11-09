import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Shake to send SOS (D58): a choice about this phone, so it is kept on the phone, off by default.
 * Works only while SafeMate is open on the screen (a web app gets no motion data otherwise).
 * A shake starts the same 5-second countdown as the SOS shortcut, so a mistake is one tap to undo.
 */
const KEY = "safemate.shakeSos";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setShakeSos(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // storage blocked: it just won't stay on after a reload
  }
  listeners.forEach((l) => l());
}

export function useShakeSos(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, read);
}

export const motionSupported = () => typeof window !== "undefined" && "DeviceMotionEvent" in window;

/**
 * iPhone asks for motion access, and only after a tap. Chrome has the same call but answers
 * "prompt" while motion is simply allowed, so only a clear "denied" counts as no.
 */
export async function askMotionPermission(): Promise<boolean> {
  const DME = window.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
  if (typeof DME?.requestPermission !== "function") return true;
  try {
    return (await DME.requestPermission()) !== "denied";
  } catch {
    return false;
  }
}

/** A hard jolt: this much beyond gravity (m/s²). Walking and running stay well below it. */
const JOLT = 15;
/** this many jolts, at least 120 ms apart, within 1.5 s */
const JOLTS = 4;
const WINDOW_MS = 1500;
const GAP_MS = 120;
const QUIET_MS = 8000;

export function useShakeDetector(enabled: boolean, onShake: () => void) {
  const cb = useRef(onShake);
  cb.current = onShake;
  useEffect(() => {
    if (!enabled || !motionSupported()) return;
    let jolts: number[] = [];
    let quietUntil = 0;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x === null || a.y === null || a.z === null || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now < quietUntil) return;
      const force = Math.abs(Math.hypot(a.x, a.y, a.z) - 9.81);
      if (force < JOLT) return;
      if (jolts.length && now - jolts[jolts.length - 1]! < GAP_MS) return;
      jolts = [...jolts.filter((t) => now - t < WINDOW_MS), now];
      if (jolts.length >= JOLTS) {
        jolts = [];
        quietUntil = now + QUIET_MS;
        cb.current();
      }
    };
    window.addEventListener("devicemotion", onMotion);
    return () => window.removeEventListener("devicemotion", onMotion);
  }, [enabled]);
}
