import type { AlertEvent, AlertSummary } from "@safemate/shared/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MapView } from "../components/MapView";
import { Button, Field, Notice, Page, Sheet, Spinner } from "../components/ui";
import { post } from "../lib/api";
import { fieldError, useDateTime, useI18n, useNameList } from "../lib/i18n";
import { keys, useAlert, useAlerts, useMe } from "../lib/queries";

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

  const eventText = (e: AlertEvent): string | null => {
    const d = e.data as { names?: string[]; name?: string; type?: string; pct?: number };
    switch (e.type) {
      case "contacts_notified":
        return f(s.history.events.contacts_notified, { names: names(d.names ?? []) });
      case "sms_sent":
        return f(s.history.events.sms_sent, { names: names(d.names ?? []) });
      case "sms_from_phone":
        return f(s.history.events.sms_from_phone, { names: names(d.names ?? []) });
      case "sms_from_server":
        return f(s.history.events.sms_from_server, { names: names(d.names ?? []) });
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
                  <span aria-hidden="true" className="mt-1.5 h-3 w-3 shrink-0 rounded-full bg-ink" />
                  <div>
                    <p className="font-medium">{text}</p>
                    <p className="text-sm text-muted">{dt(e.at)}</p>
                  </div>
                </li>
              );
            })}
          </ol>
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
