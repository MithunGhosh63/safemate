import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider, useRouteError } from "react-router";
import { Shell } from "./components/Shell";
import { buttonClasses, Notice, Spinner } from "./components/ui";
import { patch } from "./lib/api";
import { useI18n } from "./lib/i18n";
import { afterAuth, keys, queryClient, useMe } from "./lib/queries";
import { reportError } from "./lib/report";
import { Home } from "./pages/Home";

// Everything except Home loads on demand, so the first screen opens fast on slow networks.
const Watch = lazy(() => import("./pages/Watch").then((m) => ({ default: m.Watch })));
const Invite = lazy(() => import("./pages/Invite").then((m) => ({ default: m.Invite })));
const TripFollow = lazy(() => import("./pages/TripFollow").then((m) => ({ default: m.TripFollow })));
const Legal = lazy(() => import("./pages/Legal").then((m) => ({ default: m.Legal })));
const Guides = lazy(() => import("./pages/Guides").then((m) => ({ default: m.Guides })));
const Welcome = lazy(() => import("./pages/Auth").then((m) => ({ default: m.Welcome })));
const Register = lazy(() => import("./pages/Auth").then((m) => ({ default: m.Register })));
const Login = lazy(() => import("./pages/Auth").then((m) => ({ default: m.Login })));
const Reset = lazy(() => import("./pages/Auth").then((m) => ({ default: m.Reset })));
const People = lazy(() => import("./pages/People").then((m) => ({ default: m.People })));
const Places = lazy(() => import("./pages/Places").then((m) => ({ default: m.Places })));
const DevicePage = lazy(() => import("./pages/DevicePage").then((m) => ({ default: m.DevicePage })));
const History = lazy(() => import("./pages/History").then((m) => ({ default: m.History })));
const AlertDetailPage = lazy(() => import("./pages/History").then((m) => ({ default: m.AlertDetailPage })));
const Settings = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Settings })));
const Setup = lazy(() => import("./pages/Setup").then((m) => ({ default: m.Setup })));
const Admin = lazy(() => import("./pages/Admin").then((m) => ({ default: m.Admin })));
const AdminFeed = lazy(() => import("./pages/AdminFeed").then((m) => ({ default: m.AdminFeed })));
const Feed = lazy(() => import("./pages/Feed").then((m) => ({ default: m.Feed })));
const FeedPost = lazy(() => import("./pages/FeedPost").then((m) => ({ default: m.FeedPost })));
const MyPosts = lazy(() => import("./pages/MyPosts").then((m) => ({ default: m.MyPosts })));
const AlertReportPage = lazy(() => import("./pages/History").then((m) => ({ default: m.AlertReportPage })));

const L = (node: ReactNode) => <Suspense fallback={<FullScreenSpinner />}>{node}</Suspense>;

function FullScreenSpinner() {
  return (
    <div className="grid min-h-dvh place-items-center text-muted">
      <Spinner />
    </div>
  );
}

/** Keeps the interface language and the account language the same. */
function useLanguageSync(meLang: string | undefined) {
  const { lang, setLang } = useI18n();
  const synced = useRef(false);
  useEffect(() => {
    if (!meLang) {
      synced.current = false;
      return;
    }
    if (!synced.current) {
      synced.current = true;
      if (meLang === "bn" || meLang === "en") setLang(meLang); // account wins on first load
      return;
    }
    if (lang !== meLang) {
      void patch<{ me: unknown }>("/me", { language: lang }).then((d) => queryClient.setQueryData(keys.me, d.me));
    }
  }, [lang, meLang, setLang]);
}

function RequireUser() {
  const me = useMe();
  useLanguageSync(me.data?.language);
  if (me.isLoading) return <FullScreenSpinner />;
  if (me.error) {
    return (
      <div className="mx-auto max-w-[30rem] px-6 py-16">
        <ErrorNotice error={me.error} />
      </div>
    );
  }
  if (!me.data) return <Navigate to="/welcome" replace />;
  return <Outlet />;
}

function GuestOnly() {
  const me = useMe();
  if (me.isLoading) return <FullScreenSpinner />;
  if (me.data) {
    const to = afterAuth.path;
    afterAuth.path = "/";
    return <Navigate to={to} replace />;
  }
  return <Outlet />;
}

function ErrorNotice({ error }: { error: unknown }) {
  const i = useI18n();
  return <Notice tone="error">{i.errorText(error)}</Notice>;
}

function NotFound() {
  const { s } = useI18n();
  return (
    <div className="mx-auto flex max-w-[30rem] flex-col items-start gap-4 px-6 py-16">
      <p className="text-xl font-semibold">{s.notFound}</p>
      <Link to="/" className={buttonClasses("ink")}>
        {s.goHome}
      </Link>
    </div>
  );
}

/**
 * Any screen that crashes lands here instead of a blank page. In a safety app the way out
 * must still work: 999 and the helplines are one tap away, and Reload usually fixes it
 * (for example a page from an older version after an update).
 */
function Crash() {
  const error = useRouteError();
  const { s } = useI18n();
  useEffect(() => reportError(error, "crash"), [error]);
  return (
    <div className="safe-top mx-auto flex min-h-dvh max-w-[30rem] flex-col gap-4 px-6 py-12">
      <h1 className="text-[26px] font-bold leading-tight">{s.crash.title}</h1>
      <p className="text-[16px] text-ink-2">{s.crash.body}</p>
      <button type="button" onClick={() => location.reload()} className={buttonClasses("ink")}>
        {s.crash.reload}
      </button>
      <a href="tel:999" className={buttonClasses("thread")}>
        {s.crash.call999}
      </a>
      <a href="tel:109" className={buttonClasses("outline")}>
        {s.crash.call109}
      </a>
    </div>
  );
}

const router = createBrowserRouter([
  {
    errorElement: <Crash />,
    children: [
      // Trusted contacts: no account needed.
      { path: "/a/:token", element: L(<Watch />) },
      { path: "/c/:token", element: L(<Invite />) },
      { path: "/f/:token", element: L(<TripFollow />) },
      { path: "/privacy", element: L(<Legal doc="privacy" />) },
      { path: "/terms", element: L(<Legal doc="terms" />) },
      // "What to do" guides: open to anyone, and work offline.
      { path: "/guides", element: L(<Guides />) },
      {
        element: <GuestOnly />,
        children: [
          { path: "/welcome", element: L(<Welcome />) },
          { path: "/register", element: L(<Register />) },
          { path: "/login", element: L(<Login />) },
          { path: "/reset", element: L(<Reset />) },
        ],
      },
      {
        element: <RequireUser />,
        children: [
          // First-run setup: full screen, no tabs.
          { path: "/setup", element: L(<Setup />) },
          // The report for the police: full page, no tabs, made for printing.
          { path: "/history/:id/report", element: L(<AlertReportPage />) },
          {
            element: <Shell />,
            children: [
              { path: "/", element: <Home /> },
              { path: "/people", element: L(<People />) },
              { path: "/places", element: L(<Places />) },
              { path: "/device", element: L(<DevicePage />) },
              { path: "/history", element: L(<History />) },
              { path: "/feed", element: L(<Feed />) },
              { path: "/feed/mine", element: L(<MyPosts />) },
              { path: "/feed/:id", element: L(<FeedPost />) },
              { path: "/history/:id", element: L(<AlertDetailPage />) },
              { path: "/settings", element: L(<Settings />) },
              { path: "/admin", element: L(<Admin />) },
              { path: "/admin/feed", element: L(<AdminFeed />) },
            ],
          },
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
