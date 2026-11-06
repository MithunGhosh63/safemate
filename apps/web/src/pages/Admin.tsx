import type { AdminStats } from "@safemate/shared/types";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { CheckIcon } from "../components/Icons";
import { Notice, Page, Spinner } from "../components/ui";
import { get } from "../lib/api";
import { useDateTime, useI18n } from "../lib/i18n";

/** The operator's page: counts only (see services/admin.ts). Refreshes every minute. */
export function Admin() {
  const i = useI18n();
  const { s, f, locale } = i;
  const dateTime = useDateTime();
  const q = useQuery({
    queryKey: ["admin"],
    queryFn: async () => (await get<{ stats: AdminStats }>("/admin/stats")).stats,
    refetchInterval: 60_000,
  });
  const n = new Intl.NumberFormat(locale);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
  const dur = (sec: number) =>
    sec < 90
      ? f(s.admin.seconds, { n: n.format(sec) })
      : sec < 5400
        ? f(s.admin.minutes, { n: n.format(Math.round(sec / 60)) })
        : f(s.admin.hours, { n: n.format(Math.round(sec / 3600)) });
  const size = (b: number) =>
    b < 1e6
      ? `${n.format(Math.round(b / 1024))} KB`
      : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(b / 1e6)} MB`;

  if (q.isPending)
    return (
      <Page title={s.admin.title}>
        <Spinner />
      </Page>
    );
  if (q.error || !q.data)
    return (
      <Page title={s.admin.title}>
        <Notice tone="error">{i.errorText(q.error)}</Notice>
      </Page>
    );
  const d = q.data;
  const b = d.server.lastBackup;

  return (
    <Page title={s.admin.title} back>
      <p className="-mt-3 mb-5 text-[14px] text-muted">{f(s.admin.note, { time: dateTime(d.at) })}</p>

      <Group title={s.admin.people}>
        <Tile label={s.admin.users} value={n.format(d.users.total)} sub={f(s.admin.newThisWeek, { n: n.format(d.users.new7) })} />
        <Tile label={s.admin.active} value={n.format(d.users.active7)} sub={pct(d.users.active7, d.users.total)} />
        <Tile
          label={s.admin.withPeople}
          value={pct(d.users.withPeople, d.users.total)}
          sub={f(s.admin.ofUsers, { n: n.format(d.users.withPeople) })}
        />
        <Tile
          label={s.admin.withPush}
          value={pct(d.users.withPush, d.users.total)}
          sub={f(s.admin.ofUsers, { n: n.format(d.users.withPush) })}
        />
        <Tile
          label={s.admin.contacts}
          value={n.format(d.contacts.total)}
          sub={f(s.admin.reachable, { p: pct(d.contacts.reachable, d.contacts.total) })}
        />
      </Group>

      <Group title={s.admin.alertsWeek}>
        <Tile
          label={s.admin.realAlerts}
          value={n.format(d.alerts.real7)}
          sub={f(s.admin.fromTripsGuard, { t: n.format(d.alerts.trip7), g: n.format(d.alerts.device7) })}
        />
        <Tile label={s.admin.tests} value={n.format(d.alerts.test7)} />
        <Tile
          label={s.admin.answered}
          value={pct(d.alerts.answered7, d.alerts.real7)}
          sub={f(s.admin.ofAlerts, { n: n.format(d.alerts.answered7) })}
        />
        <Tile
          label={s.admin.firstHelp}
          value={d.alerts.medianAnswerSec === null ? "–" : dur(d.alerts.medianAnswerSec)}
          sub={s.admin.median}
        />
        <Tile label={s.admin.openNow} value={n.format(d.alerts.open)} />
      </Group>

      <Group title={s.admin.useWeek}>
        <Tile label={s.admin.trips} value={n.format(d.use.trips7)} />
        <Tile label={s.admin.asks} value={n.format(d.use.asks7)} />
        <Tile label={s.admin.audio} value={n.format(d.use.audioAlerts7)} />
        <Tile label={s.admin.devices} value={n.format(d.use.devices)} />
      </Group>

      <Group title={s.admin.server}>
        <Tile label={s.admin.up} value={dur(d.server.upSec)} />
        <Tile
          label={s.admin.lateJobs}
          value={n.format(d.server.lateJobs)}
          sub={d.server.lateJobs ? s.admin.lateBad : s.admin.lateOk}
          bad={d.server.lateJobs > 0}
        />
        <Tile label={s.admin.dbSize} value={size(d.server.dbBytes)} />
        <Tile
          label={s.admin.sms}
          value={d.server.smsOn ? `${n.format(d.server.smsToday)} / ${n.format(d.server.smsDailyLimit)}` : s.admin.off}
          sub={d.server.smsOn ? s.admin.smsToday : undefined}
        />
        <Tile label={s.admin.push} value={d.server.pushOn ? s.admin.on : s.admin.off} bad={!d.server.pushOn} />
      </Group>

      <section className="mb-6">
        <h2 className="mb-1 text-[17px] font-semibold">{s.admin.errors}</h2>
        {d.errors.rows.length ? (
          <>
            <p className="mb-2 text-[14px] text-muted">{f(s.admin.errors24h, { n: n.format(d.errors.last24h) })}</p>
            <ul className="flex flex-col gap-2">
              {d.errors.rows.map((e) => (
                <li key={e.kind + e.message + e.lastAt} className="surface px-4 py-3">
                  <p className="break-words text-[15px] font-semibold">{e.message}</p>
                  <p className="mt-0.5 text-[13px] text-muted">
                    {[
                      e.kind,
                      e.path,
                      [e.browser, e.os].filter(Boolean).join(" / "),
                      f(s.admin.errorSeen, { count: n.format(e.count), time: dateTime(e.lastAt) }),
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                  {e.stack ? (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[13px] text-ink-2">Stack</summary>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all text-[12px] text-ink-2">{e.stack}</pre>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-[15px] text-muted">{s.admin.errorsNone}</p>
        )}
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-[17px] font-semibold">{s.admin.backups}</h2>
        {!d.server.backupsOn ? (
          <Notice tone="info">{s.admin.backupsOff}</Notice>
        ) : !b ? (
          <Notice tone="warn">{s.admin.backupNone}</Notice>
        ) : b.ok ? (
          <div className="flex items-center gap-2 text-[15px]">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-leaf-wash text-leaf-ink" aria-hidden="true">
              <CheckIcon size={14} />
            </span>
            {f(s.admin.backupOk, { time: dateTime(b.at), size: size(b.bytes ?? 0) })}
          </div>
        ) : (
          <Notice tone="error">{f(s.admin.backupFailed, { time: dateTime(b.at), error: b.error ?? "" })}</Notice>
        )}
      </section>
    </Page>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-[17px] font-semibold">{title}</h2>
      <div className="grid grid-cols-2 gap-2.5">{children}</div>
    </section>
  );
}

function Tile({ label, value, sub, bad }: { label: string; value: string; sub?: string; bad?: boolean }) {
  return (
    <div className="surface px-4 py-3">
      <p className="text-[13.5px] text-muted">{label}</p>
      <p className={`mt-0.5 text-[24px] font-bold tabular-nums leading-tight ${bad ? "text-thread-deep" : ""}`}>{value}</p>
      {sub ? <p className="mt-0.5 text-[13px] text-muted">{sub}</p> : null}
    </div>
  );
}
