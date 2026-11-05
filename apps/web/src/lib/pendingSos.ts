import type { AlertDetail } from "@safemate/shared/types";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { post } from "./api";
import { readBattery } from "./battery";
import { getQuickLocation } from "./geo";
import { onPendingSosChange, readPendingSos, writePendingSos, type PendingSos } from "./offline";
import { keys } from "./queries";

/**
 * An SOS pressed without internet. It is kept on the phone and sent the moment the server
 * can be reached again (every 10 s and on the browser's "online" event), even after a reload.
 */
export function usePendingSos() {
  const qc = useQueryClient();
  const [pending, setPending] = useState<PendingSos | null>(readPendingSos);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);

  const start = useCallback((p: Omit<PendingSos, "smsContactIds" | "createdAt">) => {
    const next: PendingSos = { ...p, createdAt: new Date().toISOString(), smsContactIds: [] };
    writePendingSos(next);
    setPending(next);
  }, []);

  const markSms = useCallback((ids: string[]) => {
    const cur = readPendingSos();
    if (!cur) return;
    const next = { ...cur, smsContactIds: [...new Set([...cur.smsContactIds, ...ids])] };
    writePendingSos(next);
    setPending(next);
  }, []);

  const cancel = useCallback(() => {
    writePendingSos(null);
    setPending(null);
  }, []);

  // Another screen (the siren) can save an offline SOS too.
  useEffect(() => onPendingSosChange(() => setPending(readPendingSos())), []);

  const hasPending = pending !== null;
  useEffect(() => {
    if (!hasPending) return;
    let stopped = false;
    const attempt = async () => {
      if (stopped || inFlight.current || !navigator.onLine) return;
      inFlight.current = true;
      setSending(true);
      try {
        const cur = readPendingSos();
        if (!cur) return;
        const location = cur.location ?? (await getQuickLocation(3000)).location;
        const res = await post<{ alert: AlertDetail }>("/alerts", {
          source: "app_button",
          location,
          battery: (await readBattery()) ?? cur.battery,
        });
        if (cur.smsContactIds.length) {
          await post(`/alerts/${res.alert.id}/sms-opened`, { contactIds: cur.smsContactIds }).catch(() => {});
        }
        writePendingSos(null);
        qc.setQueryData(keys.active, res.alert.status === "resolved" ? null : res.alert);
        void qc.invalidateQueries({ queryKey: keys.alerts });
        if (!stopped) setPending(null);
      } catch {
        /* still unreachable: try again soon */
      } finally {
        inFlight.current = false;
        if (!stopped) setSending(false);
      }
    };
    const first = setTimeout(() => void attempt(), 3_000);
    const timer = setInterval(() => void attempt(), 10_000);
    const onOnline = () => void attempt();
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [hasPending, qc]);

  return { pending, sending, start, markSms, cancel };
}
