import { formatBdPhone } from "@safemate/shared/phone";
import type { TripFollowView } from "@safemate/shared/types";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";
import { Chat } from "../components/Chat";
import { PhoneIcon, PinIcon, TripIcon } from "../components/Icons";
import { MapView } from "../components/MapView";
import { LanguageSwitch, Notice, Spinner } from "../components/ui";
import { get } from "../lib/api";
import { mapsLink } from "../lib/geo";
import { useNow } from "../lib/hooks";
import { useI18n, useRelativeTime } from "../lib/i18n";

/** A follower's page: her safe trip, live while it is on. No account needed. */
export function TripFollow() {
  const i = useI18n();
  const { s, f, locale } = i;
  const { token = "" } = useParams();
  const now = useNow(15_000);
  const rel = useRelativeTime();
  const q = useQuery({
    queryKey: ["follow", token],
    queryFn: async () => (await get<{ view: TripFollowView }>(`/follow/${token}`)).view,
    refetchInterval: (qq) => (qq.state.data && !qq.state.data.endedAt ? 20_000 : false),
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
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(v.dueAt));
  const last = v.lastLocation;
  const tone =
    v.status === "arrived"
      ? "bg-leaf"
      : v.status === "alerted"
        ? "hero-danger"
        : v.status === "overdue"
          ? "bg-[linear-gradient(165deg,#c9861c_0%,#9c6410_100%)]"
          : "hero-ink";
  const share = v.kind === "share";
  const title = {
    on_the_way: share ? s.follow.sharing : s.follow.onTheWay,
    overdue: s.follow.overdue,
    arrived: s.follow.arrived,
    cancelled: share ? s.follow.shareStopped : s.follow.cancelled,
    alerted: s.follow.alerted,
    expired: s.follow.shareStopped,
  }[v.status];

  return (
    <div className="flex min-h-dvh flex-col pb-10">
      <header className={`${tone} safe-top px-5 pb-7 pt-5 text-white`} aria-live="polite">
        <div className="mx-auto max-w-[34rem]">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[15px] opacity-90">
              {share ? <PinIcon size={18} /> : <TripIcon size={18} />}
              {share ? s.follow.shareBadge : s.follow.badge}
            </span>
            <LanguageSwitch />
          </div>
          <h1 className="mt-4 text-[28px] font-bold leading-tight">{f(title, { name: first })}</h1>
          {v.note ? <p className="mt-1 text-[16px] opacity-90">{v.note}</p> : null}
          {v.vehicle ? <p className="mt-1 text-[16px] font-semibold">{f(s.follow.vehicle, { vehicle: v.vehicle })}</p> : null}
          {v.status === "on_the_way" || v.status === "overdue" ? (
            <p className="mt-1 text-[15px] opacity-90">{f(share ? s.follow.shareUntil : s.follow.due, { time })}</p>
          ) : null}
        </div>
      </header>

      <main className="mx-auto w-full max-w-[34rem] px-5 pt-5">
        {v.status === "alerted" ? (
          <div className="mb-4 flex flex-col gap-3">
            <Notice tone="error">{f(s.follow.alertedBody, { name: first })}</Notice>
            {v.alertUrl ? (
              <a
                href={v.alertUrl}
                className="flex h-14 items-center justify-center rounded-[var(--radius-soft)] bg-thread text-lg font-semibold text-white"
              >
                {s.follow.openAlert}
              </a>
            ) : null}
          </div>
        ) : v.status === "overdue" ? (
          <div className="mb-4">
            <Notice tone="warn">{f(s.follow.overdueBody, { name: first, time })}</Notice>
          </div>
        ) : v.status === "arrived" || v.status === "cancelled" || v.status === "expired" ? (
          <p className="mb-4 text-[16px] text-ink-2">{s.follow.endedBody}</p>
        ) : null}

        {v.vehiclePhoto ? (
          <a href={`/api/follow/${token}/photo`} target="_blank" rel="noreferrer noopener" className="mb-4 block">
            <img
              src={`/api/follow/${token}/photo`}
              alt={s.follow.platePhoto}
              className="max-h-56 w-full rounded-[var(--radius-soft)] border border-line object-cover"
            />
            <span className="mt-1 block text-[14px] text-muted">{s.follow.platePhoto}</span>
          </a>
        ) : null}

        {last ? (
          <>
            <MapView points={[last]} height={280} label={f(title, { name: first })} />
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
            <p className="mt-2 text-[14px] text-muted">{s.follow.whenOpen}</p>
          </>
        ) : !v.endedAt ? (
          <Notice tone="info">{s.follow.noLocation}</Notice>
        ) : null}

        {v.endedAt ? null : <Chat url={`/follow/${token}/messages`} quick={s.chat.peopleTrip} />}

        <div className="mt-6 flex flex-col gap-3">
          <a
            href={`tel:${v.ownerPhone}`}
            className="flex h-12 items-center justify-center gap-2 rounded-[var(--radius-soft)] bg-brand text-[17px] font-semibold text-white"
          >
            <PhoneIcon size={20} />
            {f(s.watch.callHer, { name: first })} <span className="font-normal opacity-80">{formatBdPhone(v.ownerPhone)}</span>
          </a>
          {v.status === "overdue" || v.status === "alerted" ? (
            <a
              href="tel:999"
              className="flex h-12 items-center justify-center gap-2 rounded-[var(--radius-soft)] border border-thread text-[17px] font-semibold text-thread"
            >
              <PhoneIcon size={20} />
              {s.watch.call999}
            </a>
          ) : null}
        </div>
      </main>
    </div>
  );
}
