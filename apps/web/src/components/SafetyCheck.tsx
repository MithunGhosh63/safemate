import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { get, post } from "../lib/api";
import { getQuickLocation } from "../lib/geo";
import { useInstallPrompt } from "../lib/hooks";
import { useI18n, useNameList } from "../lib/i18n";
import { currentPushEndpoint, pushSupport, subscribeToPush } from "../lib/push";
import { keys, useContacts, useMe } from "../lib/queries";
import { CheckIcon } from "./Icons";

const TEST_FRESH_DAYS = 30;

interface Item {
  key: string;
  ok: boolean;
  title: string;
  detail?: string;
  action?: ReactNode;
}

/** What this browser can tell us: location permission, notifications, installed. */
function usePhoneState() {
  const [geo, setGeo] = useState<PermissionState | "unknown">("unknown");
  const [push, setPush] = useState<"on" | "off" | "blocked" | "unsupported">("off");
  const [tick, setTick] = useState(0);
  const recheck = () => setTick((t) => t + 1);

  useEffect(() => {
    let alive = true;
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((p) => {
        if (!alive) return;
        setGeo(p.state);
        p.onchange = () => setGeo(p.state);
      })
      .catch(() => setGeo("unknown"));
    const support = pushSupport();
    if (support !== "supported") setPush(support === "denied" ? "blocked" : "unsupported");
    else
      void currentPushEndpoint().then((ep) => {
        if (alive) setPush(ep && Notification.permission === "granted" ? "on" : "off");
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  const installed =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return { geo, push, installed, recheck };
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

/**
 * "Safety check": is everything in place for an alert to really reach someone?
 * Each missing piece has a button that fixes it. Shrinks to one line when all is set.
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
    try {
      const { publicKey } = await get<{ publicKey: string | null }>("/push/public-key");
      const sub = publicKey ? await subscribeToPush(publicKey) : null;
      if (sub) await post("/me/push", sub);
    } catch {
      /* the row stays "not done" and the button stays */
    } finally {
      setBusy(null);
      phone.recheck();
      void qc.invalidateQueries({ queryKey: keys.me });
    }
  };
  const allowLocation = async () => {
    setBusy("geo");
    await getQuickLocation(8000);
    setBusy(null);
    phone.recheck();
  };

  const btn = (label: string, onClick: () => void, key: string) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busy !== null || (key === "test" && testing)}
      className="shrink-0 rounded-full bg-ink px-3.5 py-1.5 text-[14px] font-semibold text-white disabled:bg-ink/40"
    >
      {label}
    </button>
  );
  const link = (label: string, to: string) => (
    <Link to={to} className="shrink-0 rounded-full bg-ink px-3.5 py-1.5 text-[14px] font-semibold text-white">
      {label}
    </Link>
  );

  // Full names: a first word is often "Md." or "Mst.", which says nothing.
  const notReached = contacts.filter((c) => !c.pushEnabled).map((c) => c.name);
  const testFresh = !!me.lastTestAt && Date.now() - Date.parse(me.lastTestAt) < TEST_FRESH_DAYS * 86400_000;

  const items: Item[] = [
    {
      key: "people",
      ok: contacts.length >= 2,
      title: contacts.length >= 2 ? f(s.check.peopleOk, { n: contacts.length }) : s.check.people,
      detail: contacts.length >= 2 ? undefined : s.check.peopleWhy,
      action: contacts.length >= 2 ? undefined : link(s.check.add, "/people"),
    },
  ];
  if (contacts.length) {
    items.push({
      key: "reach",
      ok: notReached.length === 0,
      title: notReached.length === 0 ? s.check.reachOk : f(s.check.reach, { names: names(notReached) }),
      detail: notReached.length === 0 ? undefined : s.check.reachWhy,
      action: notReached.length === 0 ? undefined : link(s.check.sendInvite, "/people"),
    });
  }
  items.push({
    key: "geo",
    ok: phone.geo === "granted",
    title: phone.geo === "granted" ? s.check.locationOk : s.check.location,
    detail: phone.geo === "denied" ? s.check.locationBlocked : phone.geo === "granted" ? undefined : s.check.locationWhy,
    action: phone.geo === "granted" || phone.geo === "denied" ? undefined : btn(s.check.allow, () => void allowLocation(), "geo"),
  });
  if (phone.push !== "unsupported" || isIos()) {
    const on = phone.push === "on" && me.pushEnabled;
    items.push({
      key: "push",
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
    ok: me.pinSet,
    title: me.pinSet ? s.check.pinOk : s.check.pin,
    detail: me.pinSet ? undefined : s.check.pinWhy,
    action: me.pinSet ? undefined : link(s.check.setUp, "/settings"),
  });
  items.push({
    key: "install",
    ok: phone.installed,
    title: phone.installed ? s.check.installOk : s.check.install,
    detail: phone.installed || install.canInstall ? undefined : isIos() ? s.check.installIos : s.check.installHow,
    action: phone.installed || !install.canInstall ? undefined : btn(s.home.install, () => void install.install(), "install"),
  });
  items.push({
    key: "test",
    ok: testFresh,
    title: testFresh ? s.check.testOk : s.check.test,
    detail: testFresh ? undefined : s.check.testWhy,
    action: testFresh ? undefined : btn(s.check.sendTest, onTest, "test"),
  });

  const done = items.filter((i) => i.ok).length;
  const allSet = done === items.length;
  const shown = open ? items : items.filter((i) => !i.ok);

  return (
    <section className="surface px-4 py-4" aria-labelledby="check-h">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 text-left">
        <span
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${allSet ? "bg-leaf text-white" : "bg-turmeric-wash text-[#7a5208]"}`}
        >
          {allSet ? <CheckIcon size={20} /> : <span className="text-[15px] font-bold">{items.length - done}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span id="check-h" className="block text-[17px] font-semibold">
            {s.check.title}
          </span>
          <span className={`block text-[14px] ${allSet ? "text-leaf" : "text-muted"}`}>
            {allSet ? s.check.allSet : f(s.check.progress, { done, total: items.length })}
          </span>
        </span>
        <span className="text-[14px] font-medium text-muted underline underline-offset-4">
          {open ? s.check.hide : s.check.showAll}
        </span>
      </button>

      <div className="mt-3 flex gap-1" aria-hidden="true">
        {items.map((i) => (
          <span key={i.key} className={`h-1.5 flex-1 rounded-full ${i.ok ? "bg-leaf" : "bg-ink/10"}`} />
        ))}
      </div>

      {shown.length ? (
        <ul className="mt-3 flex flex-col divide-y divide-line">
          {shown.map((i) => (
            <li key={i.key} className="flex items-center gap-3 py-3">
              <span
                aria-hidden="true"
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${i.ok ? "bg-leaf-wash text-leaf" : "border-2 border-ink/20"}`}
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
