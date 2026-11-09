import type { AlertDetail } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ActiveAlert } from "../components/ActiveAlert";
import { FakeCallSheet } from "../components/FakeCall";
import { HelplinesSheet } from "../components/Helplines";
import { LocateCard } from "../components/Locate";
import { DeviceIcon, PhoneIcon, PinIcon, SirenIcon } from "../components/Icons";
import { OfflineSos } from "../components/OfflineSos";
import { SafeTrip, SaferRideTile, ShareLocationTile } from "../components/SafeTrip";
import { CheckinCard } from "../components/Checkin";
import { SafetyCheck } from "../components/SafetyCheck";
import { SosButton } from "../components/SosButton";
import { ArrivedButton } from "../components/Arrived";
import { Button, buttonClasses, Initials, Notice, Spinner } from "../components/ui";
import { post } from "../lib/api";
import { readBattery } from "../lib/battery";
import { getQuickLocation, type GeoState } from "../lib/geo";
import { useInstallPrompt } from "../lib/hooks";
import { useI18n } from "../lib/i18n";
import { startSiren } from "../lib/siren";
import { isUnreachable, type PendingSos } from "../lib/offline";
import { usePendingSos } from "../lib/pendingSos";
import { keys, useActiveAlert, useActiveTrip, useContacts, useDevices, useMe } from "../lib/queries";
import { vibrate } from "../lib/vibrate";

export function Home() {
  const active = useActiveAlert();
  const offline = usePendingSos();
  if (active.data) return <ActiveAlert alert={active.data} />;
  if (offline.pending) {
    return <OfflineSos pending={offline.pending} sending={offline.sending} onSms={offline.markSms} onCancel={offline.cancel} />;
  }
  if (active.isLoading) {
    return (
      <div className="grid min-h-[60dvh] place-items-center text-muted">
        <Spinner />
      </div>
    );
  }
  return <Ready onOffline={offline.start} />;
}

function Ready({ onOffline }: { onOffline: (p: Omit<PendingSos, "smsContactIds" | "createdAt">) => void }) {
  const i = useI18n();
  const { s, f } = i;
  const qc = useQueryClient();
  const me = useMe().data!;
  const contacts = useContacts();
  const devices = useDevices();
  const install = useInstallPrompt();
  const [geo, setGeo] = useState<GeoState>("idle");
  const [sheet, setSheet] = useState<"fake" | "help" | null>(null);
  const tripOn = !!useActiveTrip().data;
  const [countdown, setCountdown] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  const handled = useRef(false);

  const start = useMutation({
    mutationFn: async (source: "app_button" | "app_test") => {
      const [{ location, state }, battery] = await Promise.all([getQuickLocation(3500), readBattery()]);
      setGeo(state);
      try {
        return await post<{ alert: AlertDetail }>("/alerts", {
          source,
          location,
          battery,
        });
      } catch (err) {
        // No internet (or server down): a real SOS falls back to SMS from this phone.
        if (source === "app_button" && isUnreachable(err)) {
          onOffline({ location, battery });
          return null;
        }
        throw err;
      }
    },
    onSuccess: (d) => {
      if (!d) return;
      // An alert that shows as ended here (one running silently) must not open the alert screen.
      qc.setQueryData(keys.active, d.alert.status === "resolved" ? null : d.alert);
      if (d.alert.source === "app_test") void qc.invalidateQueries({ queryKey: keys.me }); // safety check: "tested"
      void qc.invalidateQueries({ queryKey: keys.alerts });
    },
  });

  // Long-press shortcuts on the app icon (manifest): /?do=sos | siren | fakecall.
  useEffect(() => {
    const what = params.get("do");
    if (!what) {
      handled.current = false; // ready for the next shortcut or shake
      return;
    }
    if (handled.current) return;
    handled.current = true;
    setParams({}, { replace: true });
    if (what === "sos") setCountdown(SOS_COUNTDOWN);
    else if (what === "siren") startSiren();
    else if (what === "fakecall") setSheet("fake");
  }, [params, setParams]);

  const trip = useActiveTrip();
  const people = contacts.data ?? [];
  const device = devices.data?.devices[0];
  const firstRound = Math.min(me.settings.initialNotifyCount, people.length);

  return (
    <div className="flex w-full flex-col">
      <section className="hero-deep safe-top relative overflow-hidden px-5 pb-12 pt-5 text-white">
        <div className="relative mx-auto max-w-[34rem]">
          <header className="relative z-10 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-[24px] font-bold leading-tight">{f(s.home.greeting, { name: me.name.split(" ")[0] ?? me.name })}</h1>
              <p className="mt-0.5 text-[15px] text-white/80">{s.home.subtitle}</p>
            </div>
            <Link
              to="/device"
              aria-label={device ? undefined : s.home.noDevice}
              className={`mt-0.5 flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-card text-[14px] text-ink-2 shadow-[var(--shadow-card)] ${
                device ? "px-3 py-1.5" : "h-11 w-11 justify-center"
              }`}
            >
              <DeviceIcon size={device ? 18 : 20} />
              {device
                ? device.batteryPct !== null
                  ? f(s.home.deviceLine, { name: device.name, pct: device.batteryPct })
                  : f(s.home.deviceNoBattery, { name: device.name })
                : null}
            </Link>
          </header>

          <div className="mt-6 flex flex-col items-center gap-4">
            <div className="relative grid place-items-center">
              <SosBackdrop people={people.map((c) => c.name)} firstRound={firstRound} />
              <SosButton
                onTrigger={() => start.mutate("app_button")}
                busy={start.isPending}
                label="SOS"
                sublabel={start.isPending ? s.home.sending : s.home.holdSeconds}
                ariaLabel={s.home.holdToAlert}
              />
            </div>
            {/* Above the rings behind the SOS. */}
            <div className="relative z-10 flex flex-col items-center gap-4">
              <p className="max-w-[26ch] text-center text-[17px] font-medium text-white/85">{s.home.holdToAlert}</p>
              {start.error ? <Notice tone="error">{i.errorText(start.error)}</Notice> : null}
              {geo === "denied" ? <Notice tone="warn">{s.home.locationDenied}</Notice> : null}
            </div>
          </div>
        </div>
      </section>

      <div className="relative -mt-7 rounded-t-[28px] bg-paper px-5 pt-6">
        <div className="mx-auto w-full max-w-[34rem]">
          {/* Questions waiting for her answer go first. */}
          <CheckinCard top />
          <LocateCard />
          {/* A trip that is on is the most urgent thing here: it goes first. */}
          {tripOn ? (
            <>
              <SafeTrip canStart={people.length > 0} />
              {me.settings.showSafetyScore ? (
                <div className="mt-3">
                  <SafetyCheck onTest={() => start.mutate("app_test")} testing={start.isPending} />
                </div>
              ) : null}
            </>
          ) : (
            <>
              {me.settings.showSafetyScore ? (
                <div className="mb-3">
                  <SafetyCheck onTest={() => start.mutate("app_test")} testing={start.isPending} />
                </div>
              ) : null}
              <SafeTrip canStart={people.length > 0} />
            </>
          )}
          <CheckinCard />

          <div className="mt-3 grid grid-cols-3 gap-2.5">
            <SaferRideTile canStart={people.length > 0} className={tile} />
            <ShareLocationTile canStart={people.length > 0} className={tile} />
            <Link to="/places" className={tile}>
              <span className="grid h-10 w-10 place-items-center rounded-full bg-info-wash text-info-ink">
                <PinIcon size={19} />
              </span>
              {s.places.tile}
            </Link>
            <button type="button" onClick={startSiren} className={tile}>
              <span className="grid h-10 w-10 place-items-center rounded-full bg-thread text-white">
                <SirenIcon size={19} />
              </span>
              {s.siren.button}
            </button>
            <button type="button" onClick={() => setSheet("fake")} className={tile}>
              <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-wash text-brand-deep">
                <PhoneIcon size={19} />
              </span>
              {s.fakeCall.title}
            </button>
            <button type="button" onClick={() => setSheet("help")} className={tile}>
              <span className="grid h-10 w-10 place-items-center rounded-full bg-thread-wash text-[12px] font-bold text-thread-deep">
                999
              </span>
              {s.helplines.button}
            </button>
          </div>
          {/* "I've arrived" is the trip card's job while a safe trip is on. */}
          {people.length && !trip.data ? (
            <ArrivedButton people={people} saved={me.settings.arrivedTo} firstRound={firstRound} />
          ) : null}
          <FakeCallSheet open={sheet === "fake"} onClose={() => setSheet(null)} />
          {countdown !== null ? (
            <SosCountdown
              from={countdown}
              onCancel={() => setCountdown(null)}
              onGo={() => {
                setCountdown(null);
                start.mutate("app_button");
              }}
            />
          ) : null}
          <HelplinesSheet open={sheet === "help"} onClose={() => setSheet(null)} />

          <section className="mt-6" aria-labelledby="circle-h">
            {contacts.isLoading ? null : people.length === 0 ? (
              <div className="rounded-[var(--radius-soft)] border border-thread/30 bg-thread-wash px-5 py-4">
                <h2 id="circle-h" className="text-lg font-semibold text-thread-deep">
                  {s.home.noContactsTitle}
                </h2>
                <p className="mt-1 text-[15px] text-ink-2">{s.home.noContactsBody}</p>
                <Link to="/people" className={`${buttonClasses("thread", "md")} mt-3`}>
                  {s.home.addPeople}
                </Link>
              </div>
            ) : (
              <Link to="/people" className="surface block px-5 py-4 transition-transform active:scale-[0.99]">
                <h2 id="circle-h" className="text-lg font-semibold">
                  {f(s.home.circleCount, { n: people.length })}
                </h2>
                <p className="text-[15px] text-muted">{f(s.home.firstRound, { n: firstRound })}</p>
                <div className="mt-3 flex items-center" aria-hidden="true">
                  {people.slice(0, 5).map((c, idx) => (
                    <span key={c.id} className="flex items-center">
                      {idx > 0 ? <span className={`stitch-x w-5 ${idx < firstRound ? "text-thread" : "text-ink/30"}`} /> : null}
                      <Initials name={c.name} className={idx < firstRound ? "" : "bg-ink/50"} />
                    </span>
                  ))}
                </div>
              </Link>
            )}
          </section>

          <section className="mt-6 flex flex-col gap-2">
            <Button tone="outline" onClick={() => start.mutate("app_test")} disabled={start.isPending}>
              {s.home.test}
            </Button>
            <p className="text-center text-sm text-muted">{s.home.testHint}</p>
          </section>

          {install.canInstall ? (
            <section className="mt-6 flex items-center justify-between gap-3 rounded-[var(--radius-soft)] bg-brand px-4 py-3 text-white">
              <p className="text-[15px]">{s.home.installHint}</p>
              <button
                onClick={() => void install.install()}
                className="shrink-0 rounded-full bg-white px-4 py-1.5 font-semibold text-ink"
              >
                {s.home.install}
              </button>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Where her people sit around the SOS (degrees, 0 = right): two above, two below, clear of the text. */
const ORBIT_ANGLES = [-150, -30, 160, 20];
const ORBIT_R = 150;

/**
 * Behind the SOS: soft light rings (slowly breathing), and the people an SOS reaches around it
 * (white for those told at once, lavender for those told if nobody answers). Decoration only.
 */
function SosBackdrop({ people, firstRound }: { people: string[]; firstRound: number }) {
  const shown = people.slice(0, ORBIT_ANGLES.length);
  const at = (k: number) => {
    const a = (ORBIT_ANGLES[k]! * Math.PI) / 180;
    return { x: Math.cos(a) * ORBIT_R, y: Math.sin(a) * ORBIT_R };
  };
  return (
    <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 h-0 w-0">
      <svg className="absolute overflow-visible" style={{ left: 0, top: 0 }} width="1" height="1">
        <g className="ring-breathe">
          <circle r="182" fill="#fff" opacity="0.05" />
          <circle r="158" fill="#fff" opacity="0.07" />
          <circle r="136" fill="#fff" opacity="0.09" />
        </g>
      </svg>
      {shown.map((name, k) => {
        const { x, y } = at(k);
        return (
          <span key={k} className="absolute" style={{ left: x - 21, top: y - 21 }}>
            <Initials
              name={name}
              className={`!h-[42px] !w-[42px] !text-[14px] !ring-[3px] ${k < firstRound ? "" : "bg-brand-soft"}`}
            />
          </span>
        );
      })}
    </div>
  );
}

const tile =
  "surface flex min-h-[92px] flex-col items-center justify-center gap-1.5 px-1.5 py-2.5 text-center text-[14px] font-semibold leading-tight transition-transform active:scale-[0.98]";

const SOS_COUNTDOWN = 5;

/**
 * The SOS shortcut: no hold needed (she may only manage a long-press and a tap), but a few
 * seconds to cancel a mistake, then the SOS goes exactly like the button's.
 */
function SosCountdown({ from, onCancel, onGo }: { from: number; onCancel: () => void; onGo: () => void }) {
  const { s, f } = useI18n();
  const [left, setLeft] = useState(from);
  const go = useRef(onGo);
  go.current = onGo;
  useEffect(() => {
    vibrate(200);
    const t = setInterval(() => setLeft((n) => n - 1), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (left <= 0) go.current();
    else vibrate(80);
  }, [left]);
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sos-cd"
      className="fixed inset-0 z-[65] flex flex-col items-center justify-center gap-6 bg-thread px-6 text-center text-white"
    >
      <p id="sos-cd" className="text-[22px] font-semibold">
        {s.shortcut.sosIn}
      </p>
      <p className="text-[96px] font-bold leading-none tabular-nums" aria-live="assertive">
        {Math.max(left, 0)}
      </p>
      <p className="max-w-[18rem] text-[16px] text-white/85">{f(s.shortcut.sosBody, { n: from })}</p>
      <div className="flex w-full max-w-[22rem] flex-col gap-3">
        <button
          type="button"
          onClick={onCancel}
          autoFocus
          className="h-16 rounded-[var(--radius-soft)] bg-white text-[20px] font-bold text-thread-deep"
        >
          {s.shortcut.cancel}
        </button>
        <button
          type="button"
          onClick={() => go.current()}
          className="h-12 rounded-[var(--radius-soft)] border-2 border-white/70 text-[17px] font-semibold"
        >
          {s.shortcut.sendNow}
        </button>
      </div>
    </div>
  );
}
