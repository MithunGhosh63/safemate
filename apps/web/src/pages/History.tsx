import { formatBdPhone } from "@safemate/shared/phone";
import type { AlertEvent, AlertSummary } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MapView } from "../components/MapView";
import { Button, buttonClasses, Field, Notice, Page, Sheet, Spinner } from "../components/ui";
import { post } from "../lib/api";
import { fieldError, useDateTime, useI18n, useNameList } from "../lib/i18n";
import { keys, useAlert, useAlerts, useMe } from "../lib/queries";

/** One line per timeline event, in her language (History and the report). */
function useEventText() {
  const { s, f, locale } = useI18n();
  const names = useNameList();
  return (e: AlertEvent): string | null => {
    const d = e.data as {
      names?: string[];
      name?: string;
      type?: string;
      pct?: number;
      note?: string;
      vehicle?: string;
      dueAt?: string;
    };
    switch (e.type) {
      case "contacts_notified":
        return f(s.history.events.contacts_notified, { names: names(d.names ?? []) });
      case "sms_sent":
        return f(s.history.events.sms_sent, { names: names(d.names ?? []) });
      case "sms_from_phone":
        return f(s.history.events.sms_from_phone, { names: names(d.names ?? []) });
      case "sms_from_server":
        return f(s.history.events.sms_from_server, { names: names(d.names ?? []) });
      case "trip": {
        const time = d.dueAt
          ? new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: "Asia/Dhaka" }).format(new Date(d.dueAt))
          : "";
        return [
          f(s.history.events.trip, { time }),
          d.note ? f(s.history.events.tripNote, { note: d.note }) : "",
          d.vehicle ? f(s.history.events.tripVehicle, { vehicle: d.vehicle }) : "",
        ]
          .filter(Boolean)
          .join(". ");
      }
      case "battery_low":
        return f(s.history.events.battery_low, { pct: d.pct ?? 0 });
      case "push_sent":
        return f(s.history.events.push_sent, { name: d.name ?? "" });
      case "contact_opened":
        return f(s.history.events.contact_opened, { name: d.name ?? "" });
      case "contact_ack":
        return f(d.type === "coming" ? s.history.events.ack_coming : s.history.events.ack_cant_help, { name: d.name ?? "" });
      default: {
        const t = (s.history.events as Record<string, string>)[e.type];
        return t ?? null;
      }
    }
  };
}

function useStatusText() {
  const { s } = useI18n();
  return (a: AlertSummary) =>
    a.status === "resolved" && a.resolveReason ? s.history.reason[a.resolveReason] : s.history.status[a.status];
}

export function History() {
  const { s } = useI18n();
  const q = useAlerts();
  const dt = useDateTime();
  const statusText = useStatusText();
  const alerts = q.data ?? [];
  return (
    <Page title={s.history.title}>
      {q.isLoading ? (
        <Spinner />
      ) : alerts.length === 0 ? (
        <p className="text-[17px] text-muted">{s.history.empty}</p>
      ) : (
        <ul className="surface flex flex-col divide-y divide-line overflow-hidden">
          {alerts.map((a) => (
            <li key={a.id}>
              <Link to={`/history/${a.id}`} className="flex items-center gap-3 px-4 py-3.5 hover:bg-ink/[0.03]">
                <span
                  aria-hidden="true"
                  className={`h-3 w-3 shrink-0 rounded-full ${
                    a.status !== "resolved" ? "bg-thread" : a.resolveReason === "false_alarm" ? "bg-ink/25" : "bg-leaf"
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{s.history.source[a.source]}</p>
                  <p className="text-sm text-muted">{dt(a.startedAt)}</p>
                </div>
                <span className="shrink-0 text-sm text-ink-2">{statusText(a)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-5 text-sm text-muted">{s.history.retention}</p>
    </Page>
  );
}

export function AlertDetailPage() {
  const { id = "" } = useParams();
  const { s, f } = useI18n();
  const q = useAlert(id);
  const dt = useDateTime();
  const names = useNameList();
  const statusText = useStatusText();

  const eventText = useEventText();

  const a = q.data;
  return (
    <Page title={a ? s.history.source[a.source] : s.history.title} back>
      {!a ? (
        <Spinner />
      ) : (
        <>
          <p className="text-[15px] text-muted">
            {dt(a.startedAt)}, {statusText(a)}
          </p>
          {a.locations.length ? (
            <div className="mt-4">
              <MapView points={a.locations} height={240} label={s.history.title} />
            </div>
          ) : null}
          {a.photos.length ? (
            <section className="mt-6" aria-labelledby="photos-h">
              <h2 id="photos-h" className="mb-3 text-lg font-semibold">
                {s.photos.title}
              </h2>
              <ul className="grid grid-cols-2 gap-2">
                {a.photos.map((p) => (
                  <li key={p.id}>
                    <img
                      src={`/api/alerts/${a.id}/photos/${p.id}`}
                      alt={f(s.photos.alt, { time: dt(p.at) })}
                      loading="lazy"
                      className="aspect-square w-full rounded-[var(--radius-soft)] bg-line object-cover"
                    />
                    <div className="mt-1 flex items-center justify-between text-[13px]">
                      <span className="text-muted">{dt(p.at)}</span>
                      <a href={`/api/alerts/${a.id}/photos/${p.id}?download=1`} className="font-semibold underline underline-offset-4">
                        {s.history.download}
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {a.audio.length ? (
            <section className="mt-6" aria-labelledby="audio-h">
              <h2 id="audio-h" className="mb-3 text-lg font-semibold">
                {s.history.audioTitle}
              </h2>
              <ul className="flex flex-col gap-3">
                {a.audio.map((c) => (
                  <li key={c.id} className="surface px-3 py-3">
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-[14px]">
                      <span className="text-muted">{f(s.history.clip, { n: c.seq + 1, time: dt(c.at) })}</span>
                      <a href={`/api/alerts/${a.id}/audio/${c.id}?download=1`} className="font-semibold underline underline-offset-4">
                        {s.history.download}
                      </a>
                    </div>
                    <audio controls preload="none" src={`/api/alerts/${a.id}/audio/${c.id}`} className="w-full" />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <h2 className="mb-3 mt-6 text-lg font-semibold">{s.history.timeline}</h2>
          <ol className="flex flex-col">
            {a.events.map((e, idx) => {
              const text = eventText(e);
              if (!text) return null;
              return (
                <li key={e.id} className="relative flex gap-4 pb-4">
                  {idx < a.events.length - 1 ? (
                    <span aria-hidden="true" className="stitch-y absolute left-[5px] top-4 h-full text-ink/25" />
                  ) : null}
                  <span aria-hidden="true" className="mt-1.5 h-3 w-3 shrink-0 rounded-full bg-brand" />
                  <div>
                    <p className="font-medium">{text}</p>
                    <p className="text-sm text-muted">{dt(e.at)}</p>
                  </div>
                </li>
              );
            })}
          </ol>
          <Link to={`/history/${a.id}/report`} className={`${buttonClasses("outline", "md", true)} mt-8`}>
            {s.report.open}
          </Link>
          <DeleteAlert alertId={a.id} />
        </>
      )}
    </Page>
  );
}

/**
 * Delete an alert from her history (for example before someone looks at her phone).
 * Needs her alert PIN, or her password if she has no PIN or forgot it.
 */
function DeleteAlert({ alertId }: { alertId: string }) {
  const i = useI18n();
  const { s } = i;
  const me = useMe().data;
  const qc = useQueryClient();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [usePassword, setUsePassword] = useState(!me?.pinSet);
  const [secret, setSecret] = useState("");
  const del = useMutation({
    mutationFn: () => post(`/alerts/${alertId}/delete`, usePassword ? { password: secret } : { pin: secret }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.alerts });
      nav("/history", { replace: true });
    },
  });
  return (
    <div className="mt-8 border-t border-line pt-5">
      <Button tone="quiet" onClick={() => setOpen(true)}>
        {s.history.delete}
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={s.history.deleteTitle}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            del.mutate();
          }}
        >
          <p className="text-[15px] text-ink-2">{s.history.deleteBody}</p>
          <Field
            key={usePassword ? "pw" : "pin"}
            label={usePassword ? s.auth.password : s.active.pinLabel}
            type="password"
            inputMode={usePassword ? "text" : "numeric"}
            autoComplete={usePassword ? "current-password" : "off"}
            maxLength={usePassword ? 128 : 6}
            value={secret}
            onChange={(e) => setSecret(usePassword ? e.target.value : e.target.value.replace(/\D/g, ""))}
            error={fieldError(i, del.error, usePassword ? "password" : "pin")}
            autoFocus
          />
          {me?.pinSet ? (
            <button
              type="button"
              className="self-start text-[15px] font-medium text-ink-2 underline underline-offset-4"
              onClick={() => (setUsePassword(!usePassword), setSecret(""))}
            >
              {usePassword ? s.history.usePin : s.active.usePassword}
            </button>
          ) : null}
          {del.error && !fieldError(i, del.error, usePassword ? "password" : "pin") ? (
            <Notice tone="error">{i.errorText(del.error)}</Notice>
          ) : null}
          <Button type="submit" tone="thread" block busy={del.isPending} disabled={!secret}>
            {s.history.deleteConfirm}
          </Button>
        </form>
      </Sheet>
    </div>
  );
}

/** Times in reports are always Bangladesh time, whatever the phone is set to. */
function useDhakaTime() {
  const { locale } = useI18n();
  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Dhaka" });
  return (iso: string) => fmt.format(new Date(iso));
}

/**
 * A report of one alert to take to the police (a GD or a case) or a lawyer: what happened when,
 * where she was, who was told and who came, and the evidence. The browser prints it or saves it
 * as a PDF, so Bangla text and photos come out right and nothing extra is installed.
 */
export function AlertReportPage() {
  const { id = "" } = useParams();
  const { s, f } = useI18n();
  const q = useAlert(id);
  const me = useMe().data;
  const t = useDhakaTime();
  const eventText = useEventText();
  const statusText = useStatusText();
  if (q.isPending || !me) return <Spinner />;
  const a = q.data;
  if (!a) return <p className="p-6">{s.notFound}</p>;

  const points = a.locations;
  // At most 40 rows: every n-th point, always the first and the last.
  const step = Math.max(1, Math.ceil(points.length / 40));
  const rows = points.filter((_, k) => k % step === 0 || k === points.length - 1);
  const minutes = a.resolvedAt ? Math.round((Date.parse(a.resolvedAt) - Date.parse(a.startedAt)) / 60000) : null;
  const ack = (c: (typeof a.contacts)[number]) =>
    c.ackType === "coming" ? s.report.came : c.ackType === "cant_help" ? s.report.couldNot : c.openedAt ? s.report.opened : "–";

  return (
    <div className="report mx-auto max-w-[48rem] bg-white px-6 py-8 text-[14px] leading-relaxed text-black print:max-w-none print:px-0 print:py-0">
      <div className="mb-6 flex gap-3 print:hidden">
        <button type="button" onClick={() => window.print()} className={buttonClasses("ink", "md")}>
          {s.report.print}
        </button>
        <Link to={`/history/${a.id}`} className={buttonClasses("outline", "md")}>
          {s.back}
        </Link>
      </div>
      <p className="mb-6 text-[14px] text-muted print:hidden">{s.report.howTo}</p>

      <h1 className="text-[24px] font-bold">{s.report.title}</h1>
      <p className="text-[13px] text-neutral-600">{f(s.report.made, { time: t(new Date().toISOString()), id: a.id })}</p>

      <h2 className="mt-6 border-b border-neutral-300 pb-1 text-[17px] font-semibold">{s.report.summary}</h2>
      <table className="mt-2 w-full">
        <tbody>
          <Row k={s.report.person} v={`${me.name}, ${formatBdPhone(me.phone)}`} />
          <Row k={s.report.started} v={`${t(a.startedAt)} (${s.history.source[a.source]})`} />
          <Row k={s.report.ended} v={a.resolvedAt ? `${t(a.resolvedAt)} (${statusText(a)})` : s.history.status[a.status]} />
          {minutes !== null ? <Row k={s.report.length} v={f(s.report.minutes, { n: minutes })} /> : null}
          <Row k={s.report.firstPlace} v={points[0] ? place(points[0]) : "–"} />
          <Row k={s.report.lastPlace} v={points.length ? place(points[points.length - 1]!) : "–"} />
          <Row
            k={s.report.evidence}
            v={f(s.report.evidenceCount, { photos: a.photos.length, clips: a.audio.length, points: points.length })}
          />
        </tbody>
      </table>

      <h2 className="mt-6 border-b border-neutral-300 pb-1 text-[17px] font-semibold">{s.report.people}</h2>
      <table className="mt-2 w-full text-left">
        <thead>
          <tr className="text-[12px] text-neutral-600">
            <th className="py-1 pr-2 font-medium">{s.report.name}</th>
            <th className="py-1 pr-2 font-medium">{s.report.told}</th>
            <th className="py-1 font-medium">{s.report.answer}</th>
          </tr>
        </thead>
        <tbody>
          {a.contacts.map((c) => (
            <tr key={c.contactId} className="border-t border-neutral-200 align-top">
              <td className="py-1 pr-2">
                {c.name}
                <br />
                <span className="text-[12px] text-neutral-600">{formatBdPhone(c.phone)}</span>
              </td>
              <td className="py-1 pr-2">{c.notifiedAt ? t(c.notifiedAt) : s.report.notTold}</td>
              <td className="py-1">
                {ack(c)}
                {c.ackAt ? <span className="block text-[12px] text-neutral-600">{t(c.ackAt)}</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="mt-6 border-b border-neutral-300 pb-1 text-[17px] font-semibold">{s.history.timeline}</h2>
      <table className="mt-2 w-full">
        <tbody>
          {a.events.map((e, k) => {
            const text = eventText(e);
            return text ? (
              <tr key={k} className="border-t border-neutral-200 align-top">
                <td className="w-[12.5rem] py-1 pr-3 text-neutral-700">{t(e.at)}</td>
                <td className="py-1">{text}</td>
              </tr>
            ) : null;
          })}
        </tbody>
      </table>

      {rows.length ? (
        <>
          <h2 className="mt-6 border-b border-neutral-300 pb-1 text-[17px] font-semibold">{s.report.places}</h2>
          {step > 1 ? (
            <p className="mt-1 text-[12px] text-neutral-600">{f(s.report.everyNth, { n: rows.length, total: points.length })}</p>
          ) : null}
          <table className="mt-2 w-full">
            <tbody>
              {rows.map((p, k) => (
                <tr key={k} className="border-t border-neutral-200">
                  <td className="w-[12.5rem] py-1 pr-3 text-neutral-700">{t(p.recordedAt)}</td>
                  <td className="py-1">{place(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {a.photos.length ? (
        <>
          <h2 className="mt-6 border-b border-neutral-300 pb-1 text-[17px] font-semibold">{s.photos.title}</h2>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {a.photos.map((p) => (
              <figure key={p.id} className="break-inside-avoid">
                <img
                  src={`/api/alerts/${a.id}/photos/${p.id}`}
                  alt={f(s.photos.alt, { time: t(p.at) })}
                  className="w-full border border-neutral-300"
                />
                <figcaption className="mt-1 text-[12px] text-neutral-600">{t(p.at)}</figcaption>
              </figure>
            ))}
          </div>
        </>
      ) : null}

      {a.audio.length ? (
        <>
          <h2 className="mt-6 border-b border-neutral-300 pb-1 text-[17px] font-semibold">{s.history.audioTitle}</h2>
          <ul className="mt-2">
            {a.audio.map((c) => (
              <li key={c.id}>{f(s.report.clip, { n: c.seq + 1, time: t(c.at), s: Math.round(c.durationMs / 1000) })}</li>
            ))}
          </ul>
          <p className="mt-1 text-[12px] text-neutral-600">{s.report.clipsWhere}</p>
        </>
      ) : null}

      <p className="mt-8 border-t border-neutral-300 pt-2 text-[12px] text-neutral-600">{s.report.footer}</p>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <tr className="border-t border-neutral-200 align-top">
      <td className="w-[11rem] py-1 pr-3 text-neutral-700">{k}</td>
      <td className="py-1">{v}</td>
    </tr>
  );
}

const place = (p: { lat: number; lng: number; accuracy: number | null }) =>
  `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}${p.accuracy ? ` (±${Math.round(p.accuracy)} m)` : ""}`;
