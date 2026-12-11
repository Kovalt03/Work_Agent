import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { expect, test, vi } from 'vitest';
test('push displays a notification without an open app and click opens the inbox', async () => {
  const handlers = {};
  const showNotification = vi.fn().mockResolvedValue();
  const openWindow = vi.fn().mockResolvedValue();
  vm.runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { self: {
    addEventListener: (name, cb) => {handlers[name] = cb;},
    registration: {showNotification},
    clients: {matchAll: async () => [], openWindow},
  }, URL });
  let completion;
  handlers.push({data:{json:()=>({id:7, title:'Orbit',body:'알림'})},waitUntil:p=>{completion=p;}});
  await completion;
  expect(showNotification).toHaveBeenCalledWith('Orbit', expect.objectContaining({tag:'orbit-7'}));
  handlers.notificationclick({notification:{close:vi.fn()},waitUntil:p=>{completion=p;}});
  await completion;
  expect(openWindow).toHaveBeenCalledWith('/?notifications=1');
});
