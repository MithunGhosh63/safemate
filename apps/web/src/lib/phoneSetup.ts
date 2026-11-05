import { useEffect, useState } from "react";
import { get, post } from "./api";
import { getQuickLocation } from "./geo";
import { currentPushEndpoint, pushSupport, subscribeToPush } from "./push";

/** Shared by the Safety check and the first-run setup. */

/** What this browser can tell us: location permission, notifications, installed. */
export function usePhoneState() {
  const [geo, setGeo] = useState<PermissionState | "unknown">("unknown");
  const [push, setPush] = useState<"on" | "off" | "blocked" | "unsupported">("off");
  const [tick, setTick] = useState(0);
  const recheck = () => setTick((t) => t + 1);

  useEffect(() => {
    let alive = true;
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((p) => {
        if (!alive) return;
        setGeo(p.state);
        p.onchange = () => setGeo(p.state);
      })
      .catch(() => setGeo("unknown"));
    const support = pushSupport();
    if (support !== "supported") setPush(support === "denied" ? "blocked" : "unsupported");
    else
      void currentPushEndpoint().then((ep) => {
        if (alive) setPush(ep && Notification.permission === "granted" ? "on" : "off");
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  const installed =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return { geo, push, installed, recheck };
}

export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

/** Turns on notifications for this phone. Returns whether it worked. */
export async function enablePush(): Promise<boolean> {
  try {
    const { publicKey } = await get<{ publicKey: string | null }>("/push/public-key");
    const sub = publicKey ? await subscribeToPush(publicKey) : null;
    if (!sub) return false;
    await post("/me/push", sub);
    return true;
  } catch {
    return false;
  }
}

/** Asks for location now (not in the middle of an emergency). */
export async function askLocation(): Promise<boolean> {
  return !!(await getQuickLocation(8000)).location;
}
