/* SafeMate service worker: offline app shell + alert notifications. */
const CACHE = "safemate-v4";

/**
 * Install: keep everything the SOS screen needs on the phone, so SOS (and SMS from the phone)
 * still opens with no internet, even right after the first visit. The build writes the list
 * of hashed files to /precache.json.
 */
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache
        .addAll(["/", "/manifest.webmanifest", "/icons/icon-192.png", "/brand/shield.webp", "/brand/shield-white.webp"])
        .catch(() => {});
      const list = await fetch("/precache.json", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []);
      // One by one: a single failed file must not undo the rest.
      await Promise.all(list.map((u) => cache.add(u).catch(() => {})));
    })(),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // map tiles etc. go straight to the network
  if (url.pathname.startsWith("/api/")) return; // live data is never cached

  // Pages: network first so updates arrive. Offline, or no answer within 3 s on a weak
  // connection, the cached app opens instead: in an emergency, waiting is the worst outcome.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cached = await caches.match("/");
        const network = fetch(req).then((res) => {
          if (res.ok && (res.headers.get("content-type") || "").includes("text/html")) {
            const copy = res.clone();
            caches
              .open(CACHE)
              .then((c) => c.put("/", copy))
              .catch(() => {});
          }
          return res;
        });
        if (!cached) return network.catch(() => Response.error());
        const slow = new Promise((resolve) => setTimeout(() => resolve(cached), 3000));
        return Promise.race([network.catch(() => cached), slow]);
      })(),
    );
    return;
  }

  // Built files have a content hash in the name, so a cached copy is always correct.
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches
                .open(CACHE)
                .then((c) => c.put(req, copy))
                .catch(() => {});
            }
            return res;
          }),
      ),
    );
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "SafeMate", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "SafeMate";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag || "safemate",
      renotify: true,
      requireInteraction: !!data.requireInteraction,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      vibrate: [300, 100, 300, 100, 600],
      // Daily check-in: "I'm home" / "30 min later" right on the notification (Android, desktop).
      actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : [],
      data: { url: data.url || "/", answerUrl: data.answerUrl || null, lang: data.lang || "en" },
    }),
  );
});

/** Sends a check-in answer from a notification button, then says so briefly (or how to answer instead). */
async function answerCheckin(answerUrl, answer, tag, lang) {
  let ok = false;
  try {
    const res = await fetch(answerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SafeMate": "1" },
      body: JSON.stringify({ answer }),
    });
    ok = res.ok;
  } catch {
    ok = false;
  }
  const bn = lang === "bn";
  const title = ok
    ? answer === "home"
      ? bn
        ? "ধন্যবাদ। শুভ রাত্রি।"
        : "Thanks. Good night."
      : bn
        ? "ঠিক আছে, ৩০ মিনিট পরে আবার জিজ্ঞেস করব।"
        : "OK, I'll ask again in 30 minutes."
    : bn
      ? "উত্তর পাঠানো যায়নি"
      : "Your answer didn't go through";
  await self.registration.showNotification(title, {
    body: ok ? "" : bn ? "SafeMate খুলে উত্তর দিন।" : "Open SafeMate and answer there.",
    tag,
    silent: ok,
    requireInteraction: !ok,
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    data: { url: "/?checkin=1" },
  });
  if (ok) {
    // A short "thanks", not one more thing to clear.
    await new Promise((r) => setTimeout(r, 4000));
    for (const n of await self.registration.getNotifications({ tag })) n.close();
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const answerUrl = event.notification.data && event.notification.data.answerUrl;
  if (answerUrl && (event.action === "home" || event.action === "later")) {
    event.waitUntil(answerCheckin(answerUrl, event.action, event.notification.tag, event.notification.data.lang));
    return;
  }
  const target = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (w.url === target && "focus" in w) return w.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
