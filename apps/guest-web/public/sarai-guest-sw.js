self.addEventListener("push", (event) => {
  let payload = {
    title: "Hotel Update",
    body: "You have a new update from the front desk.",
    tag: "sarai-guest-alert",
    url: "/",
  };
  try {
    if (event.data) {
      const data = event.data.json();
      payload = {
        title: data.title || payload.title,
        body: data.message || data.body || payload.body,
        tag: data.guest_alert_id || payload.tag,
        url: data.url || payload.url,
      };
    }
  } catch {
    // Use fallback payload text
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/sarai-logo.png",
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
