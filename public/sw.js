/* Deplo's service worker: browser push, and an offline page for the installed app.
 *
 * Plain JS on purpose: a service worker is served as-is from /sw.js and never
 * goes through the bundler, so there is nothing here to build.
 */

// Only the offline page is cached: Deplo shows live status, a stale copy would mislead.
const OFFLINE_CACHE = "deplo-offline-v2";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) =>
        cache.add(new Request(OFFLINE_URL, { cache: "reload" })),
      ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== OFFLINE_CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(OFFLINE_URL)),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = data.title || "Deplo";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/logomark.svg",
      badge: "/logomark.svg",
      tag: data.tag || undefined,
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        // Focus the dashboard if it is already open rather than piling up tabs.
        for (const client of clients) {
          if ("focus" in client) {
            // A tab this worker does not control cannot be navigated.
            return client
              .focus()
              .then((c) => c.navigate(url))
              .catch(() => self.clients.openWindow(url));
          }
        }
        return self.clients.openWindow(url);
      }),
  );
});
