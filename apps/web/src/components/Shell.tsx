import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { get } from "../lib/api";
import { useLocationSharing } from "../lib/geo";
import { useI18n } from "../lib/i18n";
import { useHasPendingSos } from "../lib/offline";
import { keys, useActiveAlert } from "../lib/queries";
import { setSilentAlert, useSilentAlert } from "../lib/silent";
import { useEventStream } from "../lib/stream";
import { FakeCallScreen } from "./FakeCall";
import { LocateSharing } from "./Locate";
import { SirenScreen } from "./Siren";
import { DeviceIcon, HistoryIcon, HomeIcon, PeopleIcon, SettingsIcon } from "./Icons";

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

/**
 * After the duress PIN: keep sending her location with no sign of it on screen.
 * The id lives in memory only, so the app asks the server on start and whenever it comes back
 * to the screen: a reload or a closed tab no longer stops the sharing (P30).
 */
function SilentSharing() {
  const id = useSilentAlert();
  useEffect(() => {
    let stopped = false;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      get<{ id: string | null }>("/alerts/silent")
        .then((r) => {
          if (!stopped) setSilentAlert(r.id);
        })
        .catch(() => {}); // offline: try again next time
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  useLocationSharing(id, {
    wakeLock: false,
    onClosed: () => setSilentAlert(null),
  });
  return null;
}

/** Logged-in layout: content + bottom navigation. Listens for live alert changes. */
export function Shell() {
  const { s } = useI18n();
  const qc = useQueryClient();
  const loc = useLocation();
  const active = useActiveAlert();
  // During an emergency the home screen becomes a focused screen: no tabs to tap by mistake.
  const pendingSos = useHasPendingSos();
  const focus = loc.pathname === "/" && (!!active.data || pendingSos);
  const online = useOnline();

  useEventStream("/api/stream", () => {
    void qc.invalidateQueries({ queryKey: keys.alerts });
    void qc.invalidateQueries({ queryKey: keys.devices });
    void qc.invalidateQueries({ queryKey: keys.locate });
  });

  const items = [
    { to: "/", label: s.nav.home, Icon: HomeIcon, end: true },
    { to: "/people", label: s.nav.people, Icon: PeopleIcon },
    { to: "/device", label: s.nav.device, Icon: DeviceIcon },
    { to: "/history", label: s.nav.history, Icon: HistoryIcon },
    { to: "/settings", label: s.nav.settings, Icon: SettingsIcon },
  ];

  return (
    <div className="flex min-h-dvh flex-col">
      <SilentSharing />
      <LocateSharing />
      <FakeCallScreen />
      <SirenScreen />
      {!online && !focus ? (
        <p role="status" className="safe-top bg-turmeric-wash px-5 py-2 text-center text-[14px] font-medium text-[#7a5208]">
          {s.home.offlineBanner}
        </p>
      ) : null}
      {/* Home draws its own dark header into the notch area. */}
      <main className={`flex-1 ${focus ? "" : `${online && loc.pathname !== "/" ? "safe-top " : ""}pb-28`}`}>
        <Outlet />
      </main>
      {focus ? null : (
        <nav
          aria-label="Main"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          <ul className="pointer-events-auto mx-auto flex max-w-[30rem] justify-between gap-1 rounded-[26px] border border-white/80 bg-white/85 p-1.5 shadow-[var(--shadow-float)] backdrop-blur-xl">
            {items.map(({ to, label, Icon, end }) => (
              <li key={to} className="flex-1">
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    `flex h-[56px] flex-col items-center justify-center gap-0.5 rounded-[20px] text-[12px] font-medium transition-colors ${
                      isActive ? "bg-ink text-white shadow-[0_6px_14px_-8px_rgb(29_35_80/0.8)]" : "text-muted hover:text-ink"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon size={22} strokeWidth={isActive ? 2.2 : 1.8} />
                      <span>{label}</span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
