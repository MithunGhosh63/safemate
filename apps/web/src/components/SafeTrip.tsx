import { TRIP_NOTE_MAX } from "@safemate/shared/constants";
import type { ChatView, Contact, Trip } from "@safemate/shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { get, post } from "../lib/api";
import { getQuickLocation, toInput } from "../lib/geo";
import { useNow } from "../lib/hooks";
import { shrinkPhoto, uploadPlatePhoto } from "../lib/photo";
import { useI18n, useNameList } from "../lib/i18n";
import { isUnreachable } from "../lib/offline";
import { pushSupport, subscribeToPush } from "../lib/push";
import { keys, useActiveTrip, useContacts, useMe } from "../lib/queries";
import { setSilentAlert } from "../lib/silent";
import { smsHref } from "../lib/sms";
import { CameraIcon, MessageIcon, PinIcon, ShareIcon, TripIcon } from "./Icons";
import { Button, Field, Notice, Sheet, buttonClasses } from "./ui";
import { Chat } from "./Chat";

const CHOICES = [15, 30, 45, 60, 90, 120];

/**
 * Safe trip: she says how long she needs. If she has not tapped "I'm here" by then, she gets a
 * reminder, and a few minutes later her people are alerted. The server keeps the time, so it
 * works even if her phone is switched off or taken.
 */
export function SafeTrip({ canStart }: { canStart: boolean }) {
  const trip = useActiveTrip();
  if (trip.isLoading) return null;
  return trip.data ? <TripCard trip={trip.data} /> : <StartTrip canStart={canStart} />;
}

/** The reminder needs notifications on her own phone. Asks only when she starts a trip. */
async function ensureReminders(): Promise<void> {
  if (pushSupport() !== "supported") return;
  try {
    const { publicKey } = await get<{ publicKey: string | null }>("/push/public-key");
    if (!publicKey) return;
    const sub = await subscribeToPush(publicKey);
    if (sub) await post("/me/push", sub);
  } catch {
    /* the alert itself does not depend on the reminder */
  }
}

interface StartValues {
  minutes: number;
  note?: string;
  vehicle?: string;
  followers: string[];
  plate: Blob | null;
}

/** Starts a safe trip (with the plate photo, if she took one). Used by Safe trip and by Safer ride. */
function useStartTrip(onDone: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: StartValues) => {
      void ensureReminders();
      const { location } = await getQuickLocation(3000);
      const trip = (
        await post<{ trip: Trip }>("/trips", {
          minutes: v.minutes,
          note: v.note?.trim() || undefined,
          vehicle: v.vehicle?.trim() || undefined,
          location,
          followers: v.followers,
        })
      ).trip;
      // The trip has started either way; if the photo fails, the trip card offers it again.
      if (v.plate)
        await uploadPlatePhoto(trip.id, v.plate).then(
          () => (trip.vehiclePhoto = true),
          () => {},
        );
      return trip;
    },
    onSuccess: (t) => {
      qc.setQueryData(keys.trip, t);
      onDone();
    },
  });
}

function StartTrip({ canStart }: { canStart: boolean }) {
  const { s, f, locale, errorText } = useI18n();
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState(30);
  const [note, setNote] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [plate, setPlate] = useState<Blob | null>(null);
  const [followers, setFollowers] = useState<string[]>([]);
  const contacts = useContacts().data ?? [];
  const now = useNow(30_000);

  const start = useStartTrip(() => {
    setOpen(false);
    setNote("");
    setVehicle("");
    setPlate(null);
    setFollowers([]);
  });

  const time = (ms: number) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(ms));

  return (
    <>
      <button
        type="button"
        onClick={() => {
          start.reset();
          setOpen(true);
        }}
        className="surface flex w-full items-center gap-3.5 px-4 py-4 text-left transition-transform active:scale-[0.99]"
      >
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-brand-wash text-brand">
          <TripIcon size={22} />
        </span>
        <span className="min-w-0">
          <span className="block text-[17px] font-semibold">{s.trip.title}</span>
          <span className="block text-[15px] text-muted">{s.trip.pitch}</span>
        </span>
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} title={s.trip.title}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canStart) start.mutate({ minutes, note, vehicle, followers, plate });
          }}
        >
          <fieldset>
            <legend className="mb-2 text-[15px] font-medium text-ink-2">{s.trip.howLong}</legend>
            <div className="grid grid-cols-3 gap-2">
              {CHOICES.map((m) => (
                <label
                  key={m}
                  className={`flex h-12 cursor-pointer items-center justify-center rounded-[var(--radius-soft)] border text-[16px] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-turmeric-bright ${
                    minutes === m ? "border-brand bg-brand text-white" : "border-line bg-card text-ink"
                  }`}
                >
                  <input
                    type="radio"
                    name="minutes"
                    value={m}
                    checked={minutes === m}
                    onChange={() => setMinutes(m)}
                    className="sr-only"
                  />
                  {m < 60
                    ? f(s.trip.min, { n: m })
                    : m % 60
                      ? f(s.trip.hoursMin, { h: Math.floor(m / 60), m: m % 60 })
                      : f(s.trip.hours, { h: m / 60 })}
                </label>
              ))}
            </div>
          </fieldset>
          <Field
            label={s.trip.noteLabel}
            placeholder={s.trip.notePlaceholder}
            maxLength={TRIP_NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div>
            <Field
              label={s.trip.vehicleLabel}
              hint={s.trip.vehicleHint}
              maxLength={40}
              autoComplete="off"
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value)}
            />
            <PlatePicker photo={plate} onChange={setPlate} />
          </div>
          {contacts.length ? (
            <fieldset>
              <legend className="mb-1 text-[15px] font-medium text-ink-2">{s.trip.followLabel}</legend>
              <p className="mb-2 text-[13.5px] text-muted">{s.trip.followHint}</p>
              <FollowerChips contacts={contacts} value={followers} onChange={setFollowers} />
            </fieldset>
          ) : null}
          <p className="text-[15px] text-ink-2">{f(s.trip.explain, { time: time(now + minutes * 60_000) })}</p>
          {!canStart ? <Notice tone="warn">{s.trip.needPeople}</Notice> : null}
          {start.error ? <Notice tone="error">{errorText(start.error)}</Notice> : null}
          <Button type="submit" size="lg" block busy={start.isPending} disabled={!canStart}>
            {s.trip.start}
          </Button>
        </form>
      </Sheet>
    </>
  );
}

/** Up to 3 of her people who may follow the trip live. */
function FollowerChips({ contacts, value, onChange }: { contacts: Contact[]; value: string[]; onChange: (ids: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {contacts.map((c) => {
        const on = value.includes(c.id);
        const full = !on && value.length >= 3;
        return (
          <label
            key={c.id}
            className={`flex h-10 cursor-pointer items-center rounded-full border px-4 text-[15px] font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-turmeric-bright ${
              on ? "border-brand bg-brand text-white" : full ? "border-line bg-card text-muted" : "border-line bg-card text-ink"
            }`}
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={on}
              disabled={full}
              onChange={() => onChange(on ? value.filter((x) => x !== c.id) : [...value, c.id])}
            />
            {c.name}
          </label>
        );
      })}
    </div>
  );
}

/** A small "photo of the number plate" button; shows the photo once taken, with a way to remove it. */
function PlatePicker({ photo, onChange }: { photo: Blob | null; onChange: (b: Blob | null) => void }) {
  const { s } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!photo) return setUrl(null);
    const u = URL.createObjectURL(photo);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  return (
    <div className="mt-2 flex items-center gap-3">
      {url ? (
        <img src={url} alt={s.trip.platePhoto} className="h-14 w-20 shrink-0 rounded-xl border border-line object-cover" />
      ) : null}
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="flex h-11 items-center gap-2 rounded-full border border-line bg-card px-4 text-[15px] font-medium text-ink"
      >
        <CameraIcon size={18} />
        {photo ? s.trip.platePhotoChange : s.trip.platePhoto}
      </button>
      {photo ? (
        <button type="button" onClick={() => onChange(null)} className="h-11 text-[14.5px] text-muted underline underline-offset-4">
          {s.trip.platePhotoRemove}
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-label={s.trip.platePhoto}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onChange(await shrinkPhoto(file));
        }}
      />
    </div>
  );
}

/** On the trip card: messages with the people following the trip (a sheet). */
function TripChatButton({ trip, dark }: { trip: Trip; dark: boolean }) {
  const { s } = useI18n();
  const [open, setOpen] = useState(false);
  const url = `/trips/${trip.id}/messages`;
  const q = useQuery({ queryKey: ["messages", url], queryFn: () => get<ChatView>(url), refetchInterval: 20_000 });
  const fromThem = q.data?.messages.filter((m) => !m.mine).length ?? 0;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`mt-2 flex h-10 items-center gap-2 text-[15px] font-semibold underline underline-offset-4 ${dark ? "text-white" : "text-brand"}`}
      >
        <MessageIcon size={17} />
        {s.chat.open}
        {fromThem ? (
          <span
            className={`rounded-full px-2 py-0.5 text-[13px] no-underline ${dark ? "bg-white text-brand" : "bg-brand text-white"}`}
          >
            {fromThem}
          </span>
        ) : null}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={s.chat.titleHer}>
        <Chat url={url} quick={s.chat.herTrip} title={s.chat.title} />
      </Sheet>
    </>
  );
}

/** On the trip card: add (or change) the plate photo after the trip has started. */
function TripPlate({ trip, dark }: { trip: Trip; dark: boolean }) {
  const { s } = useI18n();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const send = useMutation({
    mutationFn: async (file: File) => uploadPlatePhoto(trip.id, await shrinkPhoto(file)),
    onSuccess: () => qc.setQueryData<Trip | null>(keys.trip, (t) => (t ? { ...t, vehiclePhoto: true } : t)),
  });
  return (
    <div className={`mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14.5px] ${dark ? "text-white/85" : "text-ink-2"}`}>
      {trip.vehiclePhoto ? <span>✓ {s.trip.platePhotoAdded}</span> : null}
      <button
        type="button"
        disabled={send.isPending}
        onClick={() => input.current?.click()}
        className="flex h-9 items-center gap-1.5 font-semibold underline underline-offset-4"
      >
        <CameraIcon size={16} />
        {trip.vehiclePhoto ? s.trip.platePhotoChange : s.trip.platePhoto}
      </button>
      {send.isError ? <span role="alert">{s.trip.platePhotoFailed}</span> : null}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-label={s.trip.platePhoto}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) send.mutate(file);
        }}
      />
    </div>
  );
}

/** While the trip screen is open, her phone tells the server where she is (at most once a minute). */
function useTripLocation(tripId: string, everyMs: number) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!("geolocation" in navigator)) return;
    let last = 0;
    let stopped = false;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (stopped || Date.now() - last < everyMs) return;
        last = Date.now();
        post(`/trips/${tripId}/location`, { location: toInput(p) }).catch((err: { status?: number }) => {
          if (err.status === 404 || err.status === 409) {
            stopped = true; // the trip ended (or became an alert) elsewhere
            void qc.invalidateQueries({ queryKey: keys.trip });
            void qc.invalidateQueries({ queryKey: keys.active });
          } else last = 0; // try again with the next position
        });
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 30_000 },
    );
    return () => {
      stopped = true;
      navigator.geolocation.clearWatch(id);
    };
  }, [tripId, qc, everyMs]);
}

function TripCard({ trip }: { trip: Trip }) {
  const i = useI18n();
  const { s, f, locale } = i;
  const qc = useQueryClient();
  const me = useMe().data;
  const share = trip.kind === "share";
  const due = Date.parse(trip.dueAt);
  const alertAt = due + trip.graceSec * 1000;
  const [fast, setFast] = useState(false);
  const now = useNow(fast ? 1000 : 15_000);
  // Sharing her location just ends at its time; only a safe trip can be overdue.
  const overdue = !share && now >= due;
  useEffect(() => setFast(Date.now() >= due - 60_000), [now, due]);
  // Followers watch the map: send the location more often while someone is following.
  useTripLocation(trip.id, trip.followers.length ? 30_000 : 60_000);
  const contacts = useContacts().data ?? [];
  const names = useNameList();

  // The alert has started on the server: show it as soon as possible.
  useEffect(() => {
    if (now < alertAt) return;
    void qc.invalidateQueries({ queryKey: keys.active });
    void qc.invalidateQueries({ queryKey: keys.trip });
  }, [now >= alertAt]); // eslint-disable-line react-hooks/exhaustive-deps

  type Reason = "arrived" | "cancelled";
  const end = useMutation({
    mutationFn: (body: { reason: Reason; pin?: string; password?: string }) =>
      post<{ ok: true; silent?: string }>(`/trips/${trip.id}/end`, body),
    onSuccess: (d) => {
      // Duress PIN: looks exactly the same, while her phone keeps sending its location quietly.
      if (d.silent) setSilentAlert(d.silent);
      setEnding(null);
      qc.setQueryData(keys.trip, null);
    },
    onError: (err: { status?: number }) => {
      setSecret("");
      if (err.status === 409) void qc.invalidateQueries({ queryKey: keys.trip });
    },
  });
  const extend = useMutation({
    mutationFn: async () => (await post<{ trip: Trip }>(`/trips/${trip.id}/extend`, { minutes: share ? 60 : 15 })).trip,
    onSuccess: (t) => qc.setQueryData(keys.trip, t),
  });

  const [ending, setEnding] = useState<Reason | null>(null);
  const [usePassword, setUsePassword] = useState(false);
  const [secret, setSecret] = useState("");
  const finish = (reason: Reason) => {
    end.reset();
    if (me?.pinSet) {
      setSecret("");
      setUsePassword(false);
      setEnding(reason);
    } else end.mutate({ reason });
  };

  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(due));
  const left = Math.max(0, Math.ceil((due - now) / 60_000));
  const graceLeft = Math.max(0, Math.ceil((alertAt - now) / 1000));
  const mmss = `${Math.floor(graceLeft / 60)}:${String(graceLeft % 60).padStart(2, "0")}`;
  const error = end.error ?? extend.error;

  return (
    <>
      <section
        aria-live="polite"
        className={`rounded-[22px] px-5 py-5 ${overdue ? "border-2 border-thread bg-thread-wash" : "hero-ink text-white shadow-[var(--shadow-float)]"}`}
      >
        <p className={`flex items-center gap-2 text-[15px] ${overdue ? "text-thread-deep" : "opacity-90"}`}>
          {share ? <PinIcon size={18} /> : <TripIcon size={18} />}
          {share ? s.live.on : trip.note ? f(s.trip.onWithNote, { note: trip.note }) : s.trip.on}
        </p>
        {trip.vehicle ? (
          <p className={`mt-0.5 text-[15px] font-semibold ${overdue ? "text-ink" : ""}`}>
            {f(s.trip.vehicle, { vehicle: trip.vehicle })}
          </p>
        ) : null}
        {overdue ? (
          <>
            <p className="mt-1 text-[24px] font-bold leading-tight text-thread-deep">{s.trip.timeUp}</p>
            <p className="mt-1 text-[16px] text-ink">{graceLeft > 0 ? f(s.trip.alertIn, { time: mmss }) : s.trip.alerting}</p>
          </>
        ) : (
          <>
            <p className="mt-1 text-[28px] font-bold leading-tight">
              {left >= 60 ? f(s.trip.leftHours, { h: Math.floor(left / 60), m: left % 60 }) : f(s.trip.left, { n: left })}
            </p>
            <p className="text-[15px] opacity-90">{f(share ? s.live.until : s.trip.checkInBy, { time })}</p>
          </>
        )}

        {trip.followers.length ? (
          <div className={`mt-3 text-[14.5px] ${overdue ? "text-ink-2" : "text-white/85"}`}>
            <p>{f(share ? s.live.seeing : s.trip.following, { names: names(trip.followers.map((x) => x.name)) })}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {trip.followers
                .filter((x) => !x.told && !x.openedAt)
                .map((x) => {
                  const phone = contacts.find((c) => c.id === x.contactId)?.phone;
                  return phone ? (
                    <a
                      key={x.contactId}
                      href={smsHref(
                        [phone],
                        share
                          ? `I'm sharing my location with you on SafeMate: ${x.url}`
                          : `I'm on my way${trip.note ? ` (${trip.note})` : ""}${trip.vehicle ? `, vehicle ${trip.vehicle}` : ""}. Follow my trip on SafeMate: ${x.url}`,
                      )}
                      className={`rounded-full px-3 py-1 text-[14px] font-semibold ${overdue ? "bg-brand text-white" : "bg-white text-ink"}`}
                    >
                      {f(s.trip.smsLink, { name: x.name })}
                    </a>
                  ) : null;
                })}
            </div>
          </div>
        ) : null}

        {trip.followers.length ? <TripChatButton trip={trip} dark={!overdue} /> : null}

        {overdue || share ? null : <TripPlate trip={trip} dark />}

        {share ? (
          <>
            <p className="mt-3 text-[14px] text-white/80">{s.live.keepOpen}</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button tone="light" busy={extend.isPending} onClick={() => extend.mutate()}>
                {s.live.more}
              </Button>
              <Button tone="onDark" busy={end.isPending} onClick={() => finish("cancelled")}>
                {s.live.stop}
              </Button>
            </div>
          </>
        ) : (
          <div className="mt-4 flex flex-col gap-2">
            <Button
              tone="leaf"
              size="lg"
              block
              busy={end.isPending && end.variables?.reason === "arrived"}
              onClick={() => finish("arrived")}
            >
              {s.trip.arrived}
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button tone={overdue ? "outline" : "light"} busy={extend.isPending} onClick={() => extend.mutate()}>
                {s.trip.more}
              </Button>
              <Button tone={overdue ? "outline" : "onDark"} onClick={() => finish("cancelled")}>
                {s.trip.cancel}
              </Button>
            </div>
          </div>
        )}

        {error && !ending ? (
          <div className="mt-3">
            <Notice tone="error">{isUnreachable(error) ? f(s.trip.offline, { time }) : i.errorText(error)}</Notice>
          </div>
        ) : null}
      </section>

      <Sheet open={ending !== null} onClose={() => setEnding(null)} title={s.active.pinTitle}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ending || !secret) return;
            end.mutate(usePassword ? { reason: ending, password: secret } : { reason: ending, pin: secret });
          }}
        >
          <Field
            key={usePassword ? "pw" : "pin"}
            label={usePassword ? s.auth.password : s.active.pinLabel}
            type="password"
            inputMode={usePassword ? "text" : "numeric"}
            autoComplete={usePassword ? "current-password" : "off"}
            maxLength={usePassword ? 128 : 6}
            autoFocus
            value={secret}
            onChange={(e) => setSecret(usePassword ? e.target.value : e.target.value.replace(/\D/g, ""))}
          />
          {end.error ? (
            <Notice tone="error">{isUnreachable(end.error) ? f(s.trip.offline, { time }) : i.errorText(end.error)}</Notice>
          ) : null}
          <Button type="submit" tone="leaf" size="lg" block busy={end.isPending} disabled={!secret}>
            {ending === "cancelled" ? (share ? s.live.stop : s.trip.cancel) : s.trip.arrived}
          </Button>
          <button
            type="button"
            onClick={() => {
              setUsePassword(!usePassword);
              setSecret("");
              end.reset();
            }}
            className="h-11 text-[15px] font-medium text-muted underline underline-offset-4"
          >
            {usePassword ? s.active.usePin : s.active.usePassword}
          </button>
        </form>
      </Sheet>
    </>
  );
}

const RIDES = ["cng", "rickshaw", "bike", "car", "bus"] as const;
type Ride = (typeof RIDES)[number];
const RIDE_MINUTES = [15, 30, 45, 60];

/**
 * Safer ride, from a Home tile: the camera opens at once for the number plate, she picks the ride,
 * and one tap starts a safe trip that her first people can follow live.
 */
export function SaferRideTile({ canStart, className }: { canStart: boolean; className: string }) {
  const { s, f, locale, errorText } = useI18n();
  const trip = useActiveTrip();
  const me = useMe().data;
  const contacts = useContacts().data ?? [];
  const camera = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [plate, setPlate] = useState<Blob | null>(null);
  const [ride, setRide] = useState<Ride | null>(null);
  const [number, setNumber] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [followers, setFollowers] = useState<string[]>([]);
  const now = useNow(30_000);
  const start = useStartTrip(() => setOpen(false));
  const busy = !!trip.data;

  const begin = () => {
    start.reset();
    setPlate(null);
    setRide(null);
    setNumber("");
    setMinutes(30);
    // The people who hear first in an alert follow the ride (she can change it).
    setFollowers(contacts.slice(0, Math.min(me?.settings.initialNotifyCount ?? 3, 3)).map((c) => c.id));
    setOpen(true);
    // Same tap opens the camera, so the photo is one step.
    if (canStart && !busy) camera.current?.click();
  };
  const time = (ms: number) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(ms));

  return (
    <>
      <button type="button" onClick={begin} className={className}>
        <span className="grid h-10 w-10 place-items-center rounded-full bg-leaf-wash text-leaf-ink">
          <CameraIcon size={19} />
        </span>
        {s.ride.tile}
      </button>
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-label={s.trip.platePhoto}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) setPlate(await shrinkPhoto(file));
        }}
      />
      <Sheet open={open} onClose={() => setOpen(false)} title={s.ride.title}>
        {busy ? (
          <div className="flex flex-col gap-3">
            <Notice tone="info">{s.ride.busy}</Notice>
            <Button tone="soft" block onClick={() => setOpen(false)}>
              {s.ride.close}
            </Button>
          </div>
        ) : !canStart ? (
          <div className="flex flex-col gap-3">
            <Notice tone="warn">{s.trip.needPeople}</Notice>
            <Link to="/people" className={buttonClasses("thread", "md", true)}>
              {s.home.addPeople}
            </Link>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const name = ride ? s.ride.kinds[ride] : null;
              start.mutate({
                minutes,
                note: name ? f(s.ride.note, { ride: name }) : s.ride.noteAny,
                vehicle: number,
                followers,
                plate,
              });
            }}
          >
            <p className="text-[15px] text-ink-2">{s.ride.intro}</p>
            <PlatePicker photo={plate} onChange={setPlate} />
            <fieldset>
              <legend className="mb-2 text-[15px] font-medium text-ink-2">{s.ride.which}</legend>
              <div className="flex flex-wrap gap-2">
                {RIDES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={ride === r}
                    onClick={() => setRide(ride === r ? null : r)}
                    className={`h-11 rounded-full border px-4 text-[15px] font-semibold ${
                      ride === r ? "border-brand bg-brand text-white" : "border-line bg-card text-ink"
                    }`}
                  >
                    {s.ride.kinds[r]}
                  </button>
                ))}
              </div>
            </fieldset>
            <Field
              label={s.ride.numberLabel}
              maxLength={40}
              autoComplete="off"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
            <fieldset>
              <legend className="mb-2 text-[15px] font-medium text-ink-2">{s.trip.howLong}</legend>
              <div className="grid grid-cols-4 gap-2">
                {RIDE_MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={minutes === m}
                    onClick={() => setMinutes(m)}
                    className={`h-11 rounded-[var(--radius-soft)] border text-[15px] font-semibold ${
                      minutes === m ? "border-brand bg-brand text-white" : "border-line bg-card text-ink"
                    }`}
                  >
                    {m < 60 ? f(s.trip.min, { n: m }) : f(s.trip.hours, { h: 1 })}
                  </button>
                ))}
              </div>
            </fieldset>
            {contacts.length ? (
              <fieldset>
                <legend className="mb-1 text-[15px] font-medium text-ink-2">{s.ride.followLabel}</legend>
                <p className="mb-2 text-[13.5px] text-muted">{s.trip.followHint}</p>
                <FollowerChips contacts={contacts} value={followers} onChange={setFollowers} />
              </fieldset>
            ) : null}
            <p className="text-[15px] text-ink-2">{f(s.trip.explain, { time: time(now + minutes * 60_000) })}</p>
            {start.error ? <Notice tone="error">{errorText(start.error)}</Notice> : null}
            <Button type="submit" tone="leaf" size="lg" block busy={start.isPending}>
              {s.ride.start}
            </Button>
          </form>
        )}
      </Sheet>
    </>
  );
}

const SHARE_MINUTES = [15, 30, 60, 120, 240, 480];

/**
 * Share live location, from a Home tile: for a while, chosen people see where she is.
 * Nobody is alerted at the end; it just stops.
 */
export function ShareLocationTile({ canStart, className }: { canStart: boolean; className: string }) {
  const { s, f, locale, errorText } = useI18n();
  const qc = useQueryClient();
  const trip = useActiveTrip();
  const me = useMe().data;
  const contacts = useContacts().data ?? [];
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState(60);
  const [followers, setFollowers] = useState<string[]>([]);
  const now = useNow(30_000);
  const busy = !!trip.data;

  const start = useMutation({
    mutationFn: async () => {
      const { location } = await getQuickLocation(3000);
      return (await post<{ trip: Trip }>("/trips/share", { minutes, location, followers })).trip;
    },
    onSuccess: (t) => {
      qc.setQueryData(keys.trip, t);
      setOpen(false);
    },
  });

  const begin = () => {
    start.reset();
    setMinutes(60);
    setFollowers(contacts.slice(0, Math.min(me?.settings.initialNotifyCount ?? 3, 3)).map((c) => c.id));
    setOpen(true);
  };
  const label = (m: number) => (m < 60 ? f(s.trip.min, { n: m }) : f(s.trip.hours, { h: m / 60 }));
  const time = (ms: number) => new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(ms));

  return (
    <>
      <button type="button" onClick={begin} className={className}>
        <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-wash text-brand-deep">
          <ShareIcon size={19} />
        </span>
        {s.live.tile}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={s.live.title}>
        {busy ? (
          <div className="flex flex-col gap-3">
            <Notice tone="info">{s.live.busy}</Notice>
            <Button tone="soft" block onClick={() => setOpen(false)}>
              {s.ride.close}
            </Button>
          </div>
        ) : !canStart ? (
          <div className="flex flex-col gap-3">
            <Notice tone="warn">{s.live.needPeople}</Notice>
            <Link to="/people" className={buttonClasses("thread", "md", true)}>
              {s.home.addPeople}
            </Link>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (followers.length) start.mutate();
            }}
          >
            <p className="text-[15px] text-ink-2">{s.live.intro}</p>
            <fieldset>
              <legend className="mb-2 text-[15px] font-medium text-ink-2">{s.live.howLong}</legend>
              <div className="grid grid-cols-3 gap-2">
                {SHARE_MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={minutes === m}
                    onClick={() => setMinutes(m)}
                    className={`h-11 rounded-[var(--radius-soft)] border text-[15px] font-semibold ${
                      minutes === m ? "border-brand bg-brand text-white" : "border-line bg-card text-ink"
                    }`}
                  >
                    {label(m)}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-[15px] font-medium text-ink-2">{s.live.who}</legend>
              <FollowerChips contacts={contacts} value={followers} onChange={setFollowers} />
            </fieldset>
            <p className="text-[15px] text-ink-2">{f(s.live.explain, { time: time(now + minutes * 60_000) })}</p>
            {start.error ? <Notice tone="error">{errorText(start.error)}</Notice> : null}
            <Button type="submit" size="lg" block busy={start.isPending} disabled={!followers.length}>
              {s.live.start}
            </Button>
          </form>
        )}
      </Sheet>
    </>
  );
}
