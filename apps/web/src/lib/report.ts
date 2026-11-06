/**
 * Tells the server when the app hits a problem on this phone, so it can be fixed without anyone
 * having to report it. Nothing personal: long digit runs (phone numbers), the secret part of
 * contact links and query strings are removed here, and again on the server. At most 5 per page
 * load, each problem once.
 */
const seen = new Set<string>();
let sent = 0;

export const scrub = (s: string) =>
  s
    .replace(/\/(a|c|f)\/[A-Za-z0-9._~-]+/g, "/$1/:token")
    .replace(/[?#][^\s)]*/g, "")
    .replace(/\+?\d[\d\s-]{6,}\d/g, "#");

function build(): string | undefined {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return s?.src.split("/").pop();
}

export function reportError(err: unknown, kind: "crash" | "error" | "promise") {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : (JSON.stringify(err) ?? "unknown"));
    const message = scrub(e.message || e.name).slice(0, 300);
    if (!message || seen.has(kind + message) || sent >= 5) return;
    seen.add(kind + message);
    sent++;
    void fetch("/api/client-errors", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SafeMate": "1" },
      body: JSON.stringify({
        kind,
        message,
        stack: e.stack ? scrub(e.stack).split("\n").slice(0, 8).join("\n").slice(0, 1500) : undefined,
        path: scrub(location.pathname),
        build: build(),
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // reporting must never cause a problem of its own
  }
}

export function watchForErrors() {
  window.addEventListener("error", (e) => {
    // Resource errors (a blocked map tile) have no error object: not app problems.
    if (e.error) reportError(e.error, "error");
  });
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as { status?: number } | undefined;
    if (r && typeof r.status === "number") return; // API answers (offline, 4xx) are handled where they happen
    reportError(e.reason, "promise");
  });
}
