import type { LocationInput } from "@safemate/shared"; // type only: no runtime code is bundled
import { useEffect, useRef, useState } from "react";
import { post } from "./api";
import { readBattery } from "./battery";

export type GeoState = "idle" | "ok" | "denied" | "unavailable";

export const toInput = (p: GeolocationPosition): LocationInput => ({
  lat: p.coords.latitude,
  lng: p.coords.longitude,
  accuracy: Math.round(p.coords.accuracy),
  recordedAt: new Date(p.timestamp).toISOString(),
});

/** One quick fix for starting an alert. Never waits more than `timeoutMs`: an alert must not be delayed. */
export function getQuickLocation(timeoutMs = 4000): Promise<{ location?: LocationInput; state: GeoState }> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve({ state: "unavailable" });
    let done = false;
    const finish = (r: { location?: LocationInput; state: GeoState }) => {
      if (!done) {
        done = true;
        resolve(r);
      }
    };
    setTimeout(() => finish({ state: "unavailable" }), timeoutMs);
    navigator.geolocation.getCurrentPosition(
      (p) => finish({ location: toInput(p), state: "ok" }),
      (e) => finish({ state: e.code === e.PERMISSION_DENIED ? "denied" : "unavailable" }),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

/**
 * While an alert is open, follow the phone's position and send it to the server
 * at most every `everyMs`, with the battery level where the browser reports it.
 * `wakeLock` keeps the screen on (not used for a silent alert, where a lit screen could give it away).
 */
export function useLocationSharing(
  alertId: string | null,
  { everyMs = 15_000, wakeLock: keepAwake = true, onClosed }: { everyMs?: number; wakeLock?: boolean; onClosed?: () => void } = {},
): GeoState {
  const [state, setState] = useState<GeoState>("idle");
  const lastSent = useRef(0);
  const pending = useRef<LocationInput[]>([]);
  const closed = useRef(onClosed);
  closed.current = onClosed;

  useEffect(() => {
    if (!alertId || !("geolocation" in navigator)) return;
    let stopped = false;
    let wakeLock: { release: () => Promise<void> } | null = null;

    const flush = async () => {
      if (!pending.current.length || stopped) return;
      const batch = pending.current.splice(0, 50);
      try {
        await post(`/alerts/${alertId}/locations`, { locations: batch, battery: await readBattery() });
      } catch (err) {
        if ((err as { status?: number }).status === 409) {
          pending.current = []; // alert already closed
          closed.current?.();
          return;
        }
        pending.current.unshift(...batch); // keep and retry with the next fix
        pending.current = pending.current.slice(-50);
      }
    };

    const watchId = navigator.geolocation.watchPosition(
      (p) => {
        if (stopped) return;
        setState("ok");
        pending.current.push(toInput(p));
        if (Date.now() - lastSent.current >= everyMs) {
          lastSent.current = Date.now();
          void flush();
        }
      },
      (e) => setState(e.code === e.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, maximumAge: 10_000 },
    );
    const timer = setInterval(() => void flush(), everyMs);

    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
    if (keepAwake) {
      nav.wakeLock
        ?.request("screen")
        .then((l) => {
          if (stopped) void l.release();
          else wakeLock = l;
        })
        .catch(() => {});
    }

    return () => {
      stopped = true;
      navigator.geolocation.clearWatch(watchId);
      clearInterval(timer);
      // No final flush: the screen closes when the alert ends, and a closed alert refuses new points.
      void wakeLock?.release().catch(() => {});
    };
  }, [alertId, everyMs, keepAwake]);

  return state;
}

export function mapsLink(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/** Straight-line distance in metres. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6371_000 * Math.asin(Math.sqrt(a));
}
