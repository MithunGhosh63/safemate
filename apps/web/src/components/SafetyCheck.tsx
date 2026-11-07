import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useInstallPrompt } from "../lib/hooks";
import { useI18n, useNameList } from "../lib/i18n";
import { askLocation, enablePush, isIos, usePhoneState } from "../lib/phoneSetup";
import { keys, useContacts, useMe } from "../lib/queries";
import { CheckIcon } from "./Icons";

const TEST_FRESH_DAYS = 30;

interface Item {
  key: string;
  /** share of the score (they add up to 100 when every item applies) */
  weight: number;
  ok: boolean;
  title: string;
  detail?: string;
  action?: ReactNode;
}

/**
 * "Safety score": is everything in place for an alert to really reach someone? Out of 100,
 * weighted by how much each piece matters; each missing piece has a button that fixes it.
 * It measures her setup, never how safe a place is. She can hide it in Settings.
 */
export function SafetyCheck({ onTest, testing }: { onTest: () => void; testing: boolean }) {
  const { s, f } = useI18n();
  const names = useNameList();
  const qc = useQueryClient();
  const me = useMe().data;
  const contacts = useContacts().data ?? [];
  const install = useInstallPrompt();
  const phone = usePhoneState();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (!me) return null;

  const turnOnPush = async () => {
    setBusy("push");
    await enablePush();
    setBusy(null);
    phone.recheck();
    void qc.invalidateQueries({ queryKey: keys.me });
  };
  const allowLocation = async () => {
    setBusy("geo");
    await askLocation();
    setBusy(null);
    phone.recheck();
  };

  const btn = (label: string, onClick: () => void, key: string) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busy !== null || (key === "test" && testing)}
      className="shrink-0 rounded-full bg-brand px-3.5 py-1.5 text-[14px] font-semibold text-white disabled:bg-ink/40"
    >
      {label}
    </button>
  );
  const link = (label: string, to: string) => (
    <Link to={to} className="shrink-0 rounded-full bg-brand px-3.5 py-1.5 text-[14px] font-semibold text-white">
      {label}
    </Link>
  );

  // Full names: a first word is often "Md." or "Mst.", which says nothing.
  const notReached = contacts.filter((c) => !c.pushEnabled).map((c) => c.name);
  const testFresh = !!me.lastTestAt && Date.now() - Date.parse(me.lastTestAt) < TEST_FRESH_DAYS * 86400_000;

  const items: Item[] = [
    {
      key: "people",
      weight: 20,
      ok: contacts.length >= 2,
      title: contacts.length >= 2 ? f(s.check.peopleOk, { n: contacts.length }) : s.check.people,
      detail: contacts.length >= 2 ? undefined : s.check.peopleWhy,
      action: contacts.length >= 2 ? undefined : link(s.check.add, "/people"),
    },
  ];
  if (contacts.length) {
    items.push({
      key: "reach",
      weight: 20,
      ok: notReached.length === 0,
      title: notReached.length === 0 ? s.check.reachOk : f(s.check.reach, { names: names(notReached) }),
      detail: notReached.length === 0 ? undefined : s.check.reachWhy,
      action: notReached.length === 0 ? undefined : link(s.check.sendInvite, "/people"),
    });
  }
  items.push({
    key: "geo",
    weight: 15,
    ok: phone.geo === "granted",
    title: phone.geo === "granted" ? s.check.locationOk : s.check.location,
    detail: phone.geo === "denied" ? s.check.locationBlocked : phone.geo === "granted" ? undefined : s.check.locationWhy,
    action: phone.geo === "granted" || phone.geo === "denied" ? undefined : btn(s.check.allow, () => void allowLocation(), "geo"),
  });
  if (phone.push !== "unsupported" || isIos()) {
    const on = phone.push === "on" && me.pushEnabled;
    items.push({
      key: "push",
      weight: 15,
      ok: on,
      title: on ? s.check.pushOk : s.check.push,
      detail: on
        ? undefined
        : phone.push === "blocked"
          ? s.check.pushBlocked
          : phone.push === "unsupported"
            ? s.check.pushIos
            : s.check.pushWhy,
      action: on || phone.push !== "off" ? undefined : btn(s.check.turnOn, () => void turnOnPush(), "push"),
    });
  }
  items.push({
    key: "pin",
    weight: 10,
    ok: me.pinSet,
    title: me.pinSet ? s.check.pinOk : s.check.pin,
    detail: me.pinSet ? undefined : s.check.pinWhy,
    action: me.pinSet ? undefined : link(s.check.setUp, "/settings"),
  });
  items.push({
    key: "install",
    weight: 5,
    ok: phone.installed,
    title: phone.installed ? s.check.installOk : s.check.install,
    detail: phone.installed || install.canInstall ? undefined : isIos() ? s.check.installIos : s.check.installHow,
    action: phone.installed || !install.canInstall ? undefined : btn(s.home.install, () => void install.install(), "install"),
  });
  items.push({
    key: "test",
    weight: 15,
    ok: testFresh,
    title: testFresh ? s.check.testOk : s.check.test,
    detail: testFresh ? undefined : s.check.testWhy,
    action: testFresh ? undefined : btn(s.check.sendTest, onTest, "test"),
  });

  const done = items.filter((i) => i.ok).length;
  const allSet = done === items.length;
  const left = items.length - done;
  // Without contacts the "reach" item doesn't exist yet: it still counts as missing.
  const total = items.reduce((n, i) => n + i.weight, 0) + (contacts.length ? 0 : 20);
  const score = Math.round((items.reduce((n, i) => n + (i.ok ? i.weight : 0), 0) / total) * 100);
  const shown = open ? items : items.filter((i) => !i.ok);

  return (
    <section className="surface px-4 py-4" aria-labelledby="check-h">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 text-left">
        <ScoreRing score={score} />
        <span className="min-w-0 flex-1">
          <span id="check-h" className="block text-[17px] font-semibold">
            {s.check.title}
          </span>
          <span className={`block text-[14px] ${allSet ? "text-leaf-ink" : "text-muted"}`}>
            {allSet ? s.check.allSet : left === 1 ? s.check.progressOne : f(s.check.progress, { left })}
          </span>
        </span>
        <span className="text-[14px] font-medium text-muted underline underline-offset-4">
          {open ? s.check.hide : s.check.showAll}
        </span>
      </button>

      {shown.length ? (
        <ul className="mt-3 flex flex-col divide-y divide-line">
          {shown.map((i) => (
            <li key={i.key} className="flex items-center gap-3 py-3">
              <span
                aria-hidden="true"
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${i.ok ? "bg-leaf-wash text-leaf-ink" : "border-2 border-ink/20"}`}
              >
                {i.ok ? <CheckIcon size={14} /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-[15px] ${i.ok ? "text-muted" : "font-semibold"}`}>{i.title}</span>
                {i.detail ? <span className="block text-[13.5px] text-muted">{i.detail}</span> : null}
              </span>
              {i.action}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The score in a ring: amber while things are missing, green from 80. */
function ScoreRing({ score }: { score: number }) {
  const r = 22;
  const len = 2 * Math.PI * r;
  const good = score >= 80;
  return (
    <span className="relative grid h-14 w-14 shrink-0 place-items-center">
      <svg width="56" height="56" viewBox="0 0 56 56" className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--color-line)" strokeWidth="5" />
        <circle
          cx="28"
          cy="28"
          r={r}
          fill="none"
          stroke={good ? "var(--color-leaf)" : "var(--color-turmeric-bright)"}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={`${(len * score) / 100} ${len}`}
        />
      </svg>
      <span className={`text-[17px] font-bold ${good ? "text-leaf-ink" : "text-turmeric"}`}>{score}</span>
    </span>
  );
}
