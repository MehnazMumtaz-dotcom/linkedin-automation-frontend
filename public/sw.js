// Service Worker — handles push/showNotification so alerts fire even when
// the user is in VS Code, Slack, or any other app (as long as the browser
// process is alive).

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// Message from the page: { type: "SHOW_NOTIFICATION", title, body, tag, icon }
self.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "SHOW_NOTIFICATION") return;
  const { title, body, tag, icon } = event.data;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: icon || "/favicon.ico",
      requireInteraction: false,
    })
  );
});

// Clicking a notification focuses the app tab (or opens it)
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ("focus" in client) return client.focus();
        }
        if (self.clients.openWindow) return self.clients.openWindow("/");
      })
  );
});
