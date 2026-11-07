import { smsNameFor } from "@safemate/shared/text";
import { useAudioEvidence } from "../lib/audioEvidence";
import { PhotoEvidence } from "./PhotoEvidence";
import type { AlertContactState, AlertDetail } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { post } from "../lib/api";
import { distanceM, useLocationSharing } from "../lib/geo";
import { useNow } from "../lib/hooks";
import { useI18n, useNameList, useRelativeTime } from "../lib/i18n";
import { keys, useMe } from "../lib/queries";
import { setSilentAlert } from "../lib/silent";
import { onlineSms, smsHref } from "../lib/sms";
import { HoldBar } from "./Hold";
import { MessageIcon, PhoneIcon } from "./Icons";
import { MapView } from "./MapView";
import { Button, Field, Initials, Notice, Sheet } from "./ui";
import { Chat } from "./Chat";

type State = keyof ReturnType<typeof useI18n>["s"]["active"]["state"];

function contactState(c: AlertContactState): State {
  if (c.ackType === "coming") return "coming";
  if (c.ackType === "cant_help") return "cant_help";
  if (c.openedAt) return "opened";
  if (c.smsAt) return "sms";
  if (c.notifiedAt) return "notified";
  return "waiting";
}

const stateStyle: Record<State, string> = {
  coming: "bg-leaf text-white",
  cant_help: "bg-ink/10 text-muted",
  opened: "bg-turmeric-wash text-turmeric",
  notified: "bg-turmeric-wash text-turmeric",
  sms: "bg-turmeric-wash text-turmeric",
  waiting: "bg-ink/5 text-muted",
};

/** The owner's screen while her alert is open. */
export function ActiveAlert({ alert }: { alert: AlertDetail }) {
  const i = useI18n();
  const { s, f } = i;
  const qc = useQueryClient();
  const me = useMe().data;
  const now = useNow(15_000);
  const rel = useRelativeTime();
  const names = useNameList();
  const num = new Intl.NumberFormat(i.locale, { maximumFractionDigits: 1 });
  const geo = useLocationSharing(alert.id);
  const audio = useAudioEvidence(alert.id, !!me?.settings.recordAudio);

  type Reason = "safe" | "false_alarm";
  const resolve = useMutation({
    mutationFn: (body: { reason: Reason; pin?: string; password?: string }) =>
      post<{ alert: AlertDetail; silent?: boolean }>(`/alerts/${alert.id}/resolve`, body),
    onSuccess: (d) => {
      // Duress PIN: the screen ends exactly like "I'm safe"; location keeps going quietly.
      if (d.silent) setSilentAlert(alert.id);
      setEnding(null);
      qc.setQueryData(keys.active, null);
      void qc.invalidateQueries({ queryKey: keys.alerts });
    },
    onError: () => setSecret(""),
  });

  // With an alert PIN, the hold opens the PIN prompt instead of ending at once.
  const [ending, setEnding] = useState<Reason | null>(null);
  const [usePassword, setUsePassword] = useState(false);
  const [secret, setSecret] = useState("");
  const end = (reason: Reason) => {
    if (me?.pinSet) {
      resolve.reset();
      setSecret("");
      setUsePassword(false);
      setEnding(reason);
    } else {
      resolve.mutate({ reason });
    }
  };

  const smsOpened = useMutation({
    mutationFn: (contactIds: string[]) => post(`/alerts/${alert.id}/sms-opened`, { contactIds }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.active }),
  });

  const isTest = alert.source === "app_test" || alert.source === "device_test";
  const coming = alert.contacts.filter((c) => c.ackType === "coming").map((c) => c.name);
  // App alerts reach people by notification only; an SMS from her phone covers everyone else.
  // (Device alerts already send SMS from the device.)
  const unreached = !alert.source.startsWith("device_")
    ? alert.contacts
        .filter((c) => c.notifiedAt && !c.openedAt && !c.ackType && c.watchUrl)
        .sort((a, b) => Number(a.pushEnabled) - Number(b.pushEnabled))
    : [];
  const noPush = unreached.filter((c) => !c.pushEnabled).map((c) => c.name);
  const serverTexted = unreached.filter((c) => c.smsBy === "server").map((c) => c.name);
  const minutes = Math.round((me?.settings.escalateAfterSec ?? 120) / 60);

  return (
    <div className="flex min-h-dvh flex-col">
      <section className={`${isTest ? "hero-ink" : "hero-danger"} safe-top px-5 pb-7 pt-6 text-white`} aria-live="polite">
        <div className="mx-auto max-w-[34rem]">
          <p className="text-[15px] opacity-90">{f(s.active.started, { time: rel(alert.startedAt, now) })}</p>
          <h1 className="mt-1 text-[28px] font-bold leading-tight">{isTest ? s.active.testOn : s.active.alertOn}</h1>
          {alert.source === "trip_timer" ? <p className="mt-1 text-[16px]">{s.active.tripMissed}</p> : null}
          {alert.source === "daily_checkin" ? <p className="mt-1 text-[16px]">{s.active.checkinMissed}</p> : null}
          <p className="mt-3 flex items-center gap-2 text-[15px]">
            <span className={`inline-block h-2.5 w-2.5 rounded-full ${geo === "ok" ? "bg-white" : "bg-white/40"}`} />
            {geo === "ok" || alert.lastLocation ? s.active.sharing : s.active.notSharing}
          </p>
          {audio.state === "recording" || audio.state === "starting" ? (
            <p className="mt-1 flex items-center gap-2 text-[15px]">
              <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-white" />
              {audio.sent === 0
                ? s.active.recording
                : audio.sent === 1
                  ? s.active.recordingSentOne
                  : f(s.active.recordingSent, { n: audio.sent })}
            </p>
          ) : audio.state === "denied" ? (
            <p className="mt-1 text-[15px] opacity-90">{s.active.micBlocked}</p>
          ) : null}
        </div>
      </section>

      <div className="mx-auto w-full max-w-[34rem] flex-1 px-5 pt-5">
        {isTest ? null : <PhotoEvidence alertId={alert.id} count={alert.photos.length} />}
        {coming.length ? (
          <div className="rounded-[var(--radius-soft)] bg-leaf px-5 py-4 text-white">
            <p className="text-[22px] font-bold">
              {f(coming.length > 1 ? s.active.comingMany : s.active.coming, { names: names(coming) })}
            </p>
            {alert.contacts
              .filter((c) => c.ackType === "coming" && c.helperLocation)
              .map((c) => {
                const h = c.helperLocation!;
                const her = alert.lastLocation;
                const m = her ? distanceM(her.lat, her.lng, h.lat, h.lng) : null;
                const dist =
                  m === null
                    ? null
                    : m < 1000
                      ? f(s.watch.distM, { n: num.format(Math.round(m / 10) * 10) })
                      : f(s.watch.distKm, { n: num.format(m / 1000) });
                return (
                  <p key={c.contactId} className="mt-1 text-[16px]">
                    {m !== null && m < 150
                      ? f(s.active.helperClose, { name: c.name })
                      : dist
                        ? f(s.active.helperAway, { name: c.name, dist, time: rel(h.recordedAt, now) })
                        : f(s.active.helperShares, { name: c.name })}
                  </p>
                );
              })}
          </div>
        ) : (
          <div className="rounded-[var(--radius-soft)] bg-turmeric-wash px-5 py-4">
            <p className="text-[20px] font-bold text-turmeric">{s.active.waiting}</p>
            {!isTest ? <p className="mt-1 text-[15px] text-ink-2">{f(s.active.nextRound, { min: minutes })}</p> : null}
          </div>
        )}

        {unreached.length && !coming.length ? (
          <section className="surface mt-4 px-4 py-4" aria-labelledby="sms-h">
            <h2 id="sms-h" className="text-[17px] font-semibold">
              {s.active.smsTitle}
            </h2>
            <p className="mt-1 text-[15px] text-ink-2">
              {serverTexted.length
                ? f(s.active.smsServerSent, { names: names(serverTexted) })
                : noPush.length
                  ? f(s.active.smsNoPush, { names: names(noPush) })
                  : s.active.smsBody}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {unreached.map((c) => (
                <a
                  key={c.contactId}
                  href={smsHref([c.phone], onlineSms(me ? smsNameFor(me.name, me.smsName) || me.name : "", c.watchUrl!))}
                  onClick={() => smsOpened.mutate([c.contactId])}
                  className={`inline-flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold ${
                    c.smsBy === "phone" ? "border border-line text-muted" : "bg-brand text-white"
                  }`}
                >
                  <MessageIcon size={18} />
                  {c.smsBy === "phone" ? `${c.name}: ${s.active.smsDone}` : f(s.active.smsButton, { name: c.name })}
                </a>
              ))}
            </div>
          </section>
        ) : null}

        <Chat url={`/alerts/${alert.id}/messages`} quick={s.chat.herAlert} title={s.chat.titleHer} />

        <ol className="mt-5 flex flex-col">
          {alert.contacts.map((c, idx) => {
            const st = contactState(c);
            return (
              <li key={c.contactId} className="relative flex items-center gap-3 py-2.5">
                {idx < alert.contacts.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className={`stitch-y absolute left-[21px] top-[52px] h-[calc(100%-30px)] ${c.notifiedAt ? "text-thread" : "text-ink/25"}`}
                  />
                ) : null}
                <Initials name={c.name} className={c.notifiedAt ? "" : "bg-ink/40"} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{c.name}</p>
                  <p className="text-sm text-muted">
                    {s.people.relations[c.relation as keyof typeof s.people.relations] ?? c.relation}
                  </p>
                </div>
                <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ${stateStyle[st]}`}>{s.active.state[st]}</span>
              </li>
            );
          })}
        </ol>

        {alert.locations.length ? (
          <div className="mt-4">
            <MapView points={alert.locations} height={200} label={s.active.sharing} />
          </div>
        ) : null}

        {resolve.error && !ending ? (
          <div className="mt-4">
            <Notice tone="error">{i.errorText(resolve.error)}</Notice>
          </div>
        ) : null}

        <div className="safe-bottom mt-6 flex flex-col gap-3 pb-8">
          <HoldBar label={s.active.holdSafe} onComplete={() => end("safe")} disabled={resolve.isPending} />
          <HoldBar label={s.active.holdMistake} tone="quiet" onComplete={() => end("false_alarm")} disabled={resolve.isPending} />
          <a
            href="tel:999"
            className="mt-1 flex h-12 items-center justify-center gap-2 rounded-[var(--radius-soft)] text-[17px] font-semibold text-thread"
          >
            <PhoneIcon size={20} />
            {s.active.call999}
          </a>
        </div>
      </div>

      <Sheet open={ending !== null} onClose={() => setEnding(null)} title={s.active.pinTitle}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ending || !secret) return;
            resolve.mutate(usePassword ? { reason: ending, password: secret } : { reason: ending, pin: secret });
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
          {resolve.error ? <Notice tone="error">{i.errorText(resolve.error)}</Notice> : null}
          <Button type="submit" tone="leaf" size="lg" block busy={resolve.isPending} disabled={!secret}>
            {s.active.pinSubmit}
          </Button>
          <button
            type="button"
            onClick={() => {
              setUsePassword(!usePassword);
              setSecret("");
              resolve.reset();
            }}
            className="h-11 text-[15px] font-medium text-muted underline underline-offset-4"
          >
            {usePassword ? s.active.usePin : s.active.usePassword}
          </button>
        </form>
      </Sheet>
    </div>
  );
}
