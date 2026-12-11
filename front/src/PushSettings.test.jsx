// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import PushSettings from './PushSettings';
import { api } from './api';
vi.mock('./api', () => ({ api: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function setup(permission = 'granted') {
  const subscription = { endpoint: 'https://fcm.googleapis.com/test', toJSON: () => ({endpoint:'https://fcm.googleapis.com/test'}), unsubscribe: vi.fn().mockResolvedValue(true) };
  const manager = { getSubscription: vi.fn().mockResolvedValue(null), subscribe: vi.fn().mockResolvedValue(subscription) };
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', function() {});
  vi.stubGlobal('Notification', { requestPermission: vi.fn().mockResolvedValue(permission) });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {register: vi.fn().mockResolvedValue({}), ready: Promise.resolve({pushManager:manager})} });
  api.mockReset(); api.mockImplementation(async path => path === '/push/key' ? { public_key:'AQID' } : {});
  return { subscription, manager };
}
test('permission is requested only on click and subscription is saved', async () => {
  setup(); render(<PushSettings/>);
  await waitFor(() => expect(screen.getByRole('button').disabled).toBe(false));
  expect(Notification.requestPermission).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button'));
  await screen.findByText('이 브라우저 푸시 끄기');
  expect(api).toHaveBeenCalledWith('/push/subscriptions', expect.objectContaining({method:'POST'}));
});
test('denied permission does not create a subscription', async () => {
  const {manager} = setup('denied'); render(<PushSettings/>);
  await waitFor(() => expect(screen.getByRole('button').disabled).toBe(false));
  await userEvent.click(screen.getByRole('button'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(manager.subscribe).not.toHaveBeenCalled();
});
test('failed backend registration rolls back new browser subscription', async () => {
  const {subscription} = setup();
  api.mockImplementation(async path => { if(path === '/push/key') return {public_key:'AQID'}; throw new Error('서버 오류'); });
  render(<PushSettings/>);
  await waitFor(() => expect(screen.getByRole('button').disabled).toBe(false));
  await userEvent.click(screen.getByRole('button'));
  await screen.findByRole('alert');
  expect(subscription.unsubscribe).toHaveBeenCalled();
});
