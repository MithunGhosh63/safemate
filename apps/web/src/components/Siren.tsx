import type { AlertDetail } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { post } from "../lib/api";
import { readBattery } from "../lib/battery";
import { getQuickLocation } from "../lib/geo";
import { useI18n } from "../lib/i18n";
import { isUnreachable, writePendingSos } from "../lib/offline";
import { keys } from "../lib/queries";
import { resumeSiren, stopSiren, useSiren, useSirenMuted } from "../lib/siren";
import { HoldBar } from "./Hold";
import { Notice } from "./ui";

/** Full screen while the siren sounds: flashing red and white, with Stop and (held) SOS. */
export function SirenScreen() {
  const { s, errorText } = useI18n();
  const on = useSiren();
  const muted = useSirenMuted();
  const qc = useQueryClient();
  const sos = useMutation({
    mutationFn: async () => {
      const [{ location }, battery] = await Promise.all([getQuickLocation(3500), readBattery()]);
      try {
        return await post<{ alert: AlertDetail }>("/alerts", { source: "app_button", location, battery });
      } catch (err) {
        // No internet: keep it on the phone like the main SOS button does (sent later, SMS from this phone now).
        if (isUnreachable(err)) {
          writePendingSos({ location, battery, createdAt: new Date().toISOString(), smsContactIds: [] });
          return null;
        }
        throw err;
      }
    },
    onSuccess: (d) => {
      if (!d) return;
      qc.setQueryData(keys.active, d.alert.status === "resolved" ? null : d.alert);
      void qc.invalidateQueries({ queryKey: keys.alerts });
    },
  });
  if (!on) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={s.siren.on}
      className="siren-flash fixed inset-0 z-[65] grid place-items-center p-6"
      onPointerDown={resumeSiren}
    >
      <div className="w-full max-w-[22rem] rounded-[28px] bg-white/95 p-6 text-center text-ink shadow-[var(--shadow-float)]">
        <p className="text-[34px] font-bold leading-tight text-thread">{s.siren.on}</p>
        <p className="mt-1 text-[15px] text-ink-2">{muted ? s.siren.tapToSound : s.siren.hint}</p>
        <button
          type="button"
          onClick={stopSiren}
          autoFocus
          className="mt-5 h-16 w-full rounded-[var(--radius-soft)] bg-ink text-[20px] font-bold text-white active:scale-[0.98]"
        >
          {s.siren.stop}
        </button>
        <div className="mt-3">
          {sos.isSuccess ? (
            <Notice tone={sos.data ? "ok" : "warn"}>{sos.data ? s.siren.sosSent : s.siren.offline}</Notice>
          ) : (
            <HoldBar
              label={sos.isPending ? s.home.sending : s.siren.alsoSos}
              tone="quiet"
              onComplete={() => sos.mutate()}
              disabled={sos.isPending}
            />
          )}
        </div>
        {sos.error ? (
          <div className="mt-3">
            <Notice tone="error">{errorText(sos.error)}</Notice>
          </div>
        ) : null}
      </div>
    </div>
  );
}
