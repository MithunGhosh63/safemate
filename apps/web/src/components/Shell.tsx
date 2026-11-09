import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { get } from "../lib/api";
import { useLocationSharing } from "../lib/geo";
import { useI18n } from "../lib/i18n";
import { useHasPendingSos } from "../lib/offline";
import { quickExit, useQuickExit } from "../lib/quickExit";
import { useShakeDetector, useShakeSos } from "../lib/shake";
import { keys, useActiveAlert } from "../lib/queries";
import { setSilentAlert, useSilentAlert } from "../lib/silent";
import { useEventStream } from "../lib/stream";
import { FakeCallScreen } from "./FakeCall";
import { LocateSharing } from "./Locate";
import { SirenScreen } from "./Siren";
import { DeviceIcon, ExitIcon, FeedIcon, HomeIcon, PeopleIcon, SettingsIcon } from "./Icons";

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
  const exitOn = useQuickExit();
  const navigate = useNavigate();
  // Shake to send SOS: the same 5-second countdown as the SOS shortcut, on Home.
  useShakeDetector(useShakeSos() && !active.data && !pendingSos, () => navigate("/?do=sos"));

  useEventStream("/api/stream", () => {
    void qc.invalidateQueries({ queryKey: keys.alerts });
    void qc.invalidateQueries({ queryKey: keys.devices });
    void qc.invalidateQueries({ queryKey: keys.locate });
    void qc.invalidateQueries({ queryKey: ["messages"] });
  });

  const items = [
    { to: "/", label: s.nav.home, Icon: HomeIcon, end: true },
    { to: "/people", label: s.nav.people, Icon: PeopleIcon },
    { to: "/device", label: s.nav.device, Icon: DeviceIcon },
    { to: "/feed", label: s.nav.feed, Icon: FeedIcon },
    { to: "/settings", label: s.nav.settings, Icon: SettingsIcon },
  ];

  return (
    <div className="flex min-h-dvh flex-col">
      <SilentSharing />
      <LocateSharing />
      <FakeCallScreen />
      <SirenScreen />
      {!online && !focus ? (
        <p role="status" className="safe-top bg-turmeric-wash px-5 py-2 text-center text-[14px] font-medium text-turmeric">
          {s.home.offlineBanner}
        </p>
      ) : null}
      {/* Home and every page draw their own deep purple top into the notch area. */}
      <main className={`flex-1 ${focus ? "" : `${exitOn ? "pb-44" : "pb-28"}`}`}>
        <Outlet />
      </main>
      {exitOn ? (
        // Quick exit: on every screen, also during an alert (the alert goes on; only the screen leaves).
        <button
          type="button"
          onClick={quickExit}
          className={`fixed right-3 z-50 flex h-12 items-center gap-1.5 rounded-full bg-ink px-4 text-[15px] font-semibold text-white shadow-[var(--shadow-float)] active:scale-[0.97] ${
            focus
              ? "bottom-[max(0.75rem,env(safe-area-inset-bottom))]"
              : "bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+80px)]"
          }`}
        >
          <ExitIcon size={18} />
          {s.quickExit.button}
        </button>
      ) : null}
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
                      isActive ? "bg-brand-tint font-semibold text-brand" : "text-muted hover:text-ink"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon size={22} strokeWidth={isActive ? 2.2 : 1.8} className={isActive ? undefined : "text-faint"} />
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
