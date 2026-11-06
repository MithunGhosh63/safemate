import { smsNameFor } from "@safemate/shared/text";
import type { Contact } from "@safemate/shared/types";
import type { PendingSos } from "../lib/offline";
import { useI18n } from "../lib/i18n";
import { useMe, useContacts } from "../lib/queries";
import { canSmsMany, offlineSms, smsHref } from "../lib/sms";
import { HoldBar } from "./Hold";
import { MessageIcon, PhoneIcon } from "./Icons";
import { Initials, Spinner } from "./ui";

/**
 * SOS without internet: the phone's own SMS app does the work.
 * The first people (as set in Settings) come first, as big buttons; the alert itself goes
 * to the server automatically once the connection is back.
 */
export function OfflineSos({
  pending,
  sending,
  onSms,
  onCancel,
}: {
  pending: PendingSos;
  sending: boolean;
  onSms: (contactIds: string[]) => void;
  onCancel: () => void;
}) {
  const { s, f } = useI18n();
  const me = useMe().data;
  const people = [...(useContacts().data ?? [])].sort((a, b) => a.priority - b.priority);
  const body = offlineSms(me ? smsNameFor(me.name, me.smsName) || me.name : "", pending.location);
  const firstCount = Math.max(1, me?.settings.initialNotifyCount ?? 2);
  const first = people.slice(0, firstCount);
  const more = people.slice(firstCount);
  const texted = new Set(pending.smsContactIds);

  const row = (c: Contact, big: boolean) => (
    <li key={c.id}>
      <a
        href={smsHref([c.phone], body)}
        onClick={() => onSms([c.id])}
        className={`flex items-center gap-3 rounded-[var(--radius-soft)] border px-4 ${
          big ? "h-16 border-thread bg-card" : "h-14 border-line bg-card"
        }`}
      >
        <Initials name={c.name} className={big ? "bg-thread" : ""} />
        <span className="min-w-0 flex-1 truncate text-[17px] font-semibold">{f(s.home.offlineSmsOne, { name: c.name })}</span>
        {texted.has(c.id) ? (
          <span className="shrink-0 text-sm font-medium text-leaf-ink">{s.active.smsDone}</span>
        ) : (
          <MessageIcon size={22} className="shrink-0 text-thread" />
        )}
      </a>
    </li>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <section className="safe-top bg-thread px-5 pb-6 pt-6 text-white" aria-live="assertive">
        <div className="mx-auto max-w-[34rem]">
          <h1 className="text-[26px] font-bold leading-tight">{s.home.offlineTitle}</h1>
          <p className="mt-2 text-[16px] opacity-95">{s.home.offlineBody}</p>
          <p className="mt-3 flex items-center gap-2 text-[15px] opacity-90">
            {sending ? <Spinner /> : <span className="inline-block h-2.5 w-2.5 rounded-full bg-white/50" />}
            {s.home.offlineRetrying}
          </p>
        </div>
      </section>

      <div className="mx-auto w-full max-w-[34rem] flex-1 px-5 pt-5">
        <p className={`text-[15px] ${pending.location ? "text-ink-2" : "font-medium text-turmeric"}`}>
          {pending.location ? s.home.offlineLocation : s.home.offlineNoLocation}
        </p>

        {people.length === 0 ? (
          <p className="mt-4 text-[17px] font-semibold text-thread">{s.home.offlineNoContacts}</p>
        ) : (
          <>
            <ul className="mt-4 flex flex-col gap-2">{first.map((c) => row(c, true))}</ul>
            {canSmsMany && people.length > 1 ? (
              <a
                href={smsHref(
                  people.map((c) => c.phone),
                  body,
                )}
                onClick={() => onSms(people.map((c) => c.id))}
                className="mt-3 flex h-12 items-center justify-center gap-2 rounded-[var(--radius-soft)] bg-brand text-[17px] font-semibold text-white"
              >
                <MessageIcon size={20} />
                {s.home.offlineSmsAll}
              </a>
            ) : null}
            {more.length ? (
              <>
                <h2 className="mt-6 text-[15px] font-semibold text-muted">{s.home.offlineMore}</h2>
                <ul className="mt-2 flex flex-col gap-2">{more.map((c) => row(c, false))}</ul>
              </>
            ) : null}
          </>
        )}

        <div className="safe-bottom mt-6 flex flex-col gap-3 pb-8">
          <a
            href="tel:999"
            className="flex h-14 items-center justify-center gap-2 rounded-[var(--radius-soft)] border border-thread text-[17px] font-semibold text-thread"
          >
            <PhoneIcon size={20} />
            {s.active.call999}
          </a>
          <HoldBar label={s.home.offlineCancel} tone="quiet" onComplete={onCancel} />
        </div>
      </div>
    </div>
  );
}
