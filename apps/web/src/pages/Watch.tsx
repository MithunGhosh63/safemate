import type { WatchView } from "@safemate/shared/types";
import { LOW_BATTERY_PCT } from "@safemate/shared/constants";
import { formatBdPhone } from "@safemate/shared/phone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router";
import { useEffect, useState } from "react";
import { PhoneIcon, PinIcon } from "../components/Icons";
import { MapView } from "../components/MapView";
import { NearbyHelp } from "../components/NearbyHelp";
import { Button, LanguageSwitch, Notice, Spinner } from "../components/ui";
import { get, post } from "../lib/api";
import { mapsLink, toInput } from "../lib/geo";
import { useNow } from "../lib/hooks";
import { useI18n, useNameList, useRelativeTime } from "../lib/i18n";
import { useEventStream } from "../lib/stream";
import { Chat } from "../components/Chat";

/**
 * What a trusted contact sees after tapping the alert link.
 * Built for a hurry: who, where, and two big actions — "I'm coming" and "Call".
 */
export function Watch() {
  const { token = "" } = useParams();
  const i = useI18n();
  const { s, f, locale } = i;
  const qc = useQueryClient();
  const now = useNow(10_000);
  const rel = useRelativeTime();
  const names = useNameList();
  const key = ["watch", token];

  const q = useQuery({
    queryKey: key,
    queryFn: async () => (await get<{ view: WatchView }>(`/watch/${token}`)).view,
    refetchInterval: (query) => (query.state.data?.status === "resolved" ? false : 30_000),
  });
  useEventStream(q.data && q.data.status !== "resolved" ? `/api/watch/${token}/stream` : null, () => {
    void qc.invalidateQueries({ queryKey: ["messages"] });
    void qc.invalidateQueries({ queryKey: key });
  });

  const ack = useMutation({
    mutationFn: (type: "coming" | "cant_help") => post<{ view: WatchView }>(`/watch/${token}/ack`, { type }),
    onSuccess: (d) => qc.setQueryData(key, d.view),
  });

  if (q.isLoading) {
    return (
      <div className="grid min-h-dvh place-items-center text-muted">
        <Spinner />
      </div>
    );
  }
  if (q.error || !q.data) {
    return (
      <div className="mx-auto max-w-[30rem] px-6 py-16">
        <Notice tone="error">{i.errorText(q.error)}</Notice>
      </div>
    );
  }

  const v = q.data;
  const first = v.ownerName.split(" ")[0] ?? v.ownerName;

  if (v.status === "resolved" && v.endedByPassword) {
    // P28: she has an alert PIN, but the alert was ended with her password. Probably fine; ask them to check.
    return (
      <div className="safe-top mx-auto flex min-h-dvh max-w-[30rem] flex-col px-6 pt-8">
        <div className="mb-8 flex justify-end">
          <LanguageSwitch />
        </div>
        <div className="rounded-[var(--radius-soft)] bg-turmeric-wash px-6 py-8 text-[#5c3d05]">
          <h1 className="text-[28px] font-bold leading-tight">{f(s.watch.passwordTitle, { name: first })}</h1>
          <p className="mt-2 text-[17px]">{s.watch.passwordBody}</p>
        </div>
        <a
          href={`tel:${v.ownerPhone}`}
          className="mt-4 flex h-14 items-center justify-center gap-2 rounded-[var(--radius-soft)] bg-brand text-lg font-semibold text-white"
        >
          <PhoneIcon size={20} />
          {f(s.watch.callHer, { name: first })}
          <span className="font-normal opacity-80">{formatBdPhone(v.ownerPhone)}</span>
        </a>
      </div>
    );
  }

  if (v.status === "resolved") {
    return (
      <div className="safe-top mx-auto flex min-h-dvh max-w-[30rem] flex-col px-6 pt-8">
        <div className="mb-8 flex justify-end">
          <LanguageSwitch />
        </div>
        <div className="rounded-[var(--radius-soft)] bg-leaf px-6 py-8 text-white">
          <h1 className="text-[28px] font-bold">{f(s.watch.safeTitle, { name: first })}</h1>
          <p className="mt-2 text-[17px] opacity-95">{v.resolveReason === "false_alarm" ? s.watch.mistakeBody : s.watch.safeBody}</p>
        </div>
      </div>
    );
  }

  const last = v.lastLocation;
  const others = v.helpers.filter((h) => h.ackType === "coming").map((h) => h.name);

  return (
    <div className="flex min-h-dvh flex-col pb-10">
      <header className={`${v.isTest ? "hero-ink" : "hero-danger"} safe-top px-5 pb-7 pt-5 text-white`} aria-live="polite">
        <div className="mx-auto max-w-[34rem]">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[15px] font-medium">
              <span className="relative inline-flex h-2.5 w-2.5">
                <span className="pulse-ring absolute inset-0 rounded-full bg-white" />
                <span className="relative h-2.5 w-2.5 rounded-full bg-white" />
              </span>
              {s.watch.live}
            </span>
            <LanguageSwitch />
          </div>
          <h1 className="mt-4 text-[30px] font-bold leading-tight">{f(s.watch.needsHelp, { name: v.ownerName })}</h1>
          <p className="mt-1 text-[15px] opacity-90">{rel(v.startedAt, now)}</p>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[34rem] px-5 pt-5">
        {v.duress ? (
          <section role="alert" className="mb-4 rounded-[var(--radius-soft)] border-2 border-thread bg-thread-wash px-4 py-4">
            <h2 className="text-[19px] font-bold text-thread-deep">{s.watch.duressTitle}</h2>
            <p className="mt-1 text-[15px] text-ink">{f(s.watch.duressBody, { name: first })}</p>
          </section>
        ) : null}

        {v.trip && !v.duress ? (
          <section className="mb-4 rounded-[var(--radius-soft)] border border-turmeric/40 bg-turmeric-wash px-4 py-4">
            <h2 className="text-[19px] font-bold text-turmeric">{f(s.watch.tripTitle, { name: first })}</h2>
            <p className="mt-1 text-[15px] text-ink">
              {f(s.watch.tripBody, {
                name: first,
                time: new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(v.trip.dueAt)),
              })}
            </p>
            {v.trip.note ? (
              <p className="mt-1 text-[15px] font-semibold text-ink">{f(s.watch.tripNote, { note: v.trip.note })}</p>
            ) : null}
            {v.trip.vehicle ? (
              <p className="mt-1 text-[15px] font-semibold text-ink">{f(s.watch.tripVehicle, { vehicle: v.trip.vehicle })}</p>
            ) : null}
          </section>
        ) : null}

        {v.checkinMissedAt && !v.duress ? (
          <section className="mb-4 rounded-[var(--radius-soft)] border border-turmeric/40 bg-turmeric-wash px-4 py-4">
            <h2 className="text-[19px] font-bold text-turmeric">{f(s.watch.checkinTitle, { name: first })}</h2>
            <p className="mt-1 text-[15px] text-ink">
              {f(s.watch.checkinBody, {
                time: new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(v.checkinMissedAt)),
              })}
            </p>
          </section>
        ) : null}

        {v.isTest ? (
          <div className="mb-4">
            <Notice tone="info">{f(s.watch.test, { name: first })}</Notice>
          </div>
        ) : null}

        {last ? (
          <>
            <MapView
              points={v.locations.length ? v.locations : [last]}
              height={280}
              label={f(s.watch.needsHelp, { name: v.ownerName })}
            />
            <div className="mt-2 flex items-center justify-between gap-3 text-[15px]">
              <span className="text-muted">{f(s.watch.updated, { time: rel(last.recordedAt, now) })}</span>
              <a
                href={mapsLink(last.lat, last.lng)}
                target="_blank"
                rel="noreferrer noopener"
                className="flex items-center gap-1 font-semibold text-ink underline underline-offset-4"
              >
                <PinIcon size={17} />
                {s.watch.openMaps}
              </a>
            </div>
          </>
        ) : (
          <Notice tone="warn">{s.watch.noLocation}</Notice>
        )}

        {v.batteryPct !== null ? (
          v.batteryPct <= LOW_BATTERY_PCT ? (
            <div className="mt-3">
              <Notice tone="warn">{f(s.watch.batteryLow, { pct: v.batteryPct })}</Notice>
            </div>
          ) : (
            <p className="mt-2 text-[15px] text-muted">{f(s.watch.battery, { pct: v.batteryPct })}</p>
          )
        ) : null}

        {v.photos.length ? (
          <section className="mt-5" aria-labelledby="photos-h">
            <h2 id="photos-h" className="mb-2 text-[17px] font-semibold">
              {s.photos.title}
            </h2>
            <ul className="grid grid-cols-2 gap-2">
              {[...v.photos].reverse().map((p) => (
                <li key={p.id}>
                  <a href={`/api/watch/${token}/photos/${p.id}`} target="_blank" rel="noreferrer">
                    <img
                      src={`/api/watch/${token}/photos/${p.id}`}
                      alt={f(s.photos.alt, { time: rel(p.at, now) })}
                      loading="lazy"
                      className="aspect-square w-full rounded-[var(--radius-soft)] bg-line object-cover"
                    />
                  </a>
                  <p className="mt-1 text-[13px] text-muted">{rel(p.at, now)}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {v.audio.length ? (
          <section className="mt-5" aria-labelledby="audio-h">
            <h2 id="audio-h" className="mb-2 text-[17px] font-semibold">
              {s.watch.audioTitle}
            </h2>
            <ul className="flex flex-col gap-3">
              {[...v.audio].reverse().map((c) => (
                <li key={c.id} className="surface px-3 py-3">
                  <p className="mb-1.5 text-[14px] text-muted">{f(s.watch.clip, { n: c.seq + 1, time: rel(c.at, now) })}</p>
                  <audio controls preload="none" src={`/api/watch/${token}/audio/${c.id}`} className="w-full" />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="mt-6 flex flex-col gap-3">
          {v.myAck === "coming" ? (
            <>
              <Notice tone="ok">{f(s.watch.youAreComing, { name: first })}</Notice>
              {v.duress ? null : <ShareMyLocation token={token} name={first} />}
            </>
          ) : v.myAck === "cant_help" ? (
            <Notice tone="info">{s.watch.youCant}</Notice>
          ) : null}

          {v.myAck !== "coming" ? (
            <Button
              tone="leaf"
              size="lg"
              block
              busy={ack.isPending && ack.variables === "coming"}
              onClick={() => ack.mutate("coming")}
            >
              {s.watch.iAmComing}
            </Button>
          ) : null}

          {/* After the duress PIN a ringing phone could put her at risk: 999 comes first, no call button. */}
          {v.duress ? null : (
            <a
              href={`tel:${v.ownerPhone}`}
              className="flex h-14 items-center justify-center gap-2 rounded-[var(--radius-soft)] bg-brand text-lg font-semibold text-white"
            >
              <PhoneIcon size={20} />
              {f(s.watch.callHer, { name: first })}
              <span className="font-normal opacity-80">{formatBdPhone(v.ownerPhone)}</span>
            </a>
          )}
          <a
            href="tel:999"
            className={`flex items-center justify-center gap-2 rounded-[var(--radius-soft)] font-semibold ${
              v.duress ? "h-14 bg-thread text-lg text-white" : "h-12 border border-thread text-[17px] text-thread"
            }`}
          >
            <PhoneIcon size={19} />
            {s.watch.call999}
          </a>

          {others.length ? <p className="text-[15px] text-leaf-ink">{f(s.watch.alsoComing, { names: names(others) })}</p> : null}

          {v.myAck === null ? (
            <button
              onClick={() => ack.mutate("cant_help")}
              disabled={ack.isPending}
              className="mt-1 h-11 text-[15px] font-medium text-muted underline underline-offset-4"
            >
              {s.watch.cantHelp}
            </button>
          ) : null}
          {ack.error ? <Notice tone="error">{i.errorText(ack.error)}</Notice> : null}
          <p className="mt-2 text-sm text-muted">{s.watch.tip}</p>
        </section>
        {v.duress ? null : <Chat url={`/watch/${token}/messages`} quick={s.chat.peopleAlert} />}
        {last ? <NearbyHelp token={token} last={last} /> : null}
      </main>
    </div>
  );
}

/**
 * "I'm coming": the helper can let her see how far away they are. Sent every 30 s while this
 * page is open; the server keeps it only while the alert is open and shows it to her alone.
 */
function ShareMyLocation({ token, name }: { token: string; name: string }) {
  const { s, f } = useI18n();
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState<"denied" | "ended" | null>(null);
  useEffect(() => {
    if (!on || !("geolocation" in navigator)) return;
    let last = 0;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (Date.now() - last < 30_000) return;
        last = Date.now();
        post(`/watch/${token}/location`, { location: toInput(p) }).catch((err: { status?: number }) => {
          if (err.status === 409) {
            setOn(false);
            setProblem("ended");
          } else last = 0;
        });
      },
      (e) => {
        if (e.code === e.PERMISSION_DENIED) {
          setOn(false);
          setProblem("denied");
        }
      },
      { enableHighAccuracy: true, maximumAge: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on, token]);

  if (problem === "ended") return null;
  return on ? (
    <div className="flex items-center gap-3 rounded-[var(--radius-soft)] border border-line bg-white px-4 py-3">
      <span className="relative inline-flex h-2.5 w-2.5 shrink-0">
        <span className="pulse-ring absolute inset-0 rounded-full bg-leaf" />
        <span className="relative h-2.5 w-2.5 rounded-full bg-leaf" />
      </span>
      <p className="flex-1 text-[15px]">{f(s.watch.sharingMine, { name })}</p>
      <Button size="sm" tone="quiet" onClick={() => setOn(false)}>
        {s.watch.stopSharing}
      </Button>
    </div>
  ) : (
    <div className="rounded-[var(--radius-soft)] border border-line bg-white px-4 py-3">
      <p className="text-[15px] text-ink-2">{f(s.watch.shareMineBody, { name })}</p>
      <div className="mt-2">
        <Button size="sm" tone="outline" onClick={() => (setProblem(null), setOn(true))}>
          <PinIcon size={16} />
          {f(s.watch.shareMine, { name })}
        </Button>
      </div>
      {problem === "denied" ? <p className="mt-2 text-[14px] text-thread-deep">{s.watch.shareMineDenied}</p> : null}
    </div>
  );
}
