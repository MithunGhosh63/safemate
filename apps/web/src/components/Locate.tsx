import { LOCATE_SHARE_MIN } from "@safemate/shared/constants";
import type { MyLocate } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { post } from "../lib/api";
import { getQuickLocation, toInput } from "../lib/geo";
import { useI18n } from "../lib/i18n";
import { keys, useLocate } from "../lib/queries";
import { PinIcon } from "./Icons";
import { Button, Notice } from "./ui";

/** Home: "Rima asks where you are" (share for 15 min / not now), and who she is sharing with now. */
export function LocateCard() {
  const i = useI18n();
  const { s, f } = i;
  const qc = useQueryClient();
  const q = useLocate();
  const act = useMutation({
    mutationFn: async ({ id, what }: { id: string; what: "share" | "decline" | "stop" }) => {
      const body = what === "share" ? { location: (await getQuickLocation(3500)).location } : {};
      return post<MyLocate>(`/locate/${id}/${what}`, body);
    },
    onSuccess: (d) => qc.setQueryData(keys.locate, d),
    onError: () => void qc.invalidateQueries({ queryKey: keys.locate }),
  });
  const d = q.data;
  if (!d || (!d.requests.length && !d.sharing.length)) return null;
  const time = (t: string) => new Intl.DateTimeFormat(i.locale, { timeStyle: "short" }).format(new Date(t));

  return (
    <div className="mb-3 flex flex-col gap-3">
      {d.requests.map((r) => (
        <section key={r.id} className="surface p-4" aria-label={f(s.locate.asks, { name: r.contactName })}>
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand text-white">
              <PinIcon size={19} />
            </span>
            <div>
              <p className="text-[17px] font-semibold leading-snug">{f(s.locate.asks, { name: r.contactName })}</p>
              <p className="mt-0.5 text-[14px] text-muted">{f(s.locate.asksBody, { min: LOCATE_SHARE_MIN, time: time(r.askedAt) })}</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button
              tone="leaf"
              busy={act.isPending && act.variables?.id === r.id && act.variables.what === "share"}
              onClick={() => act.mutate({ id: r.id, what: "share" })}
            >
              {f(s.locate.share, { min: LOCATE_SHARE_MIN })}
            </Button>
            <Button tone="quiet" onClick={() => act.mutate({ id: r.id, what: "decline" })} disabled={act.isPending}>
              {s.locate.notNow}
            </Button>
          </div>
        </section>
      ))}
      {d.sharing.map((x) => (
        <section
          key={x.id}
          className="surface flex items-center gap-3 p-4"
          aria-label={f(s.locate.sharingWith, { name: x.contactName })}
        >
          <span className="relative inline-flex h-2.5 w-2.5 shrink-0">
            <span className="pulse-ring absolute inset-0 rounded-full bg-leaf" />
            <span className="relative h-2.5 w-2.5 rounded-full bg-leaf" />
          </span>
          <p className="flex-1 text-[15px] leading-snug">
            <strong className="block font-semibold">{f(s.locate.sharingWith, { name: x.contactName })}</strong>
            <span className="text-muted">{f(s.locate.until, { time: time(x.until) })}</span>
          </p>
          <Button tone="quiet" onClick={() => act.mutate({ id: x.id, what: "stop" })} disabled={act.isPending}>
            {s.locate.stop}
          </Button>
        </section>
      ))}
      {act.error ? <Notice tone="error">{i.errorText(act.error)}</Notice> : null}
    </div>
  );
}

/** While she shares, her location goes to that person (from any screen of the app). */
export function LocateSharing() {
  const qc = useQueryClient();
  const sharing = useLocate().data?.sharing ?? [];
  const ids = sharing.map((x) => x.id).join(",");
  const firstEnd = Math.min(...sharing.map((x) => Date.parse(x.until)));
  useEffect(() => {
    if (!ids || !("geolocation" in navigator)) return;
    let last = 0;
    const watch = navigator.geolocation.watchPosition(
      (p) => {
        if (Date.now() - last < 30_000) return;
        last = Date.now();
        for (const id of ids.split(",")) {
          post(`/locate/${id}/location`, { location: toInput(p) }).catch((err: { status?: number }) => {
            if (err.status === 404 || err.status === 409) void qc.invalidateQueries({ queryKey: keys.locate });
            else last = 0;
          });
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 30_000 },
    );
    // Drop the card (and stop the GPS) when the time is up.
    const end = setTimeout(() => void qc.invalidateQueries({ queryKey: keys.locate }), Math.max(0, firstEnd - Date.now()) + 1000);
    return () => {
      navigator.geolocation.clearWatch(watch);
      clearTimeout(end);
    };
  }, [ids, firstEnd, qc]);
  return null;
}
