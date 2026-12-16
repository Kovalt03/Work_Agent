self.addEventListener('push', event => {
  let data;
  try { data = event.data.json(); } catch { data = {}; }
  event.waitUntil(self.registration.showNotification(data.title || "O'Navi 알림", {
    body: data.body || '새로운 업무 알림이 있습니다.',
    tag: `orbit-${data.id || 'notification'}`,
    data: { url: '/?notifications=1' },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      existing.postMessage({ type: 'open-notifications' });
      await existing.focus();
    } else {
      await self.clients.openWindow('/?notifications=1');
    }
  })());
});
