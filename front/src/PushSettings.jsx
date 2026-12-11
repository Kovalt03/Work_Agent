import React, { useEffect, useState } from 'react';
import { api } from './api';

const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const decodeKey = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));

export default function PushSettings() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (!supported()) { setBusy(false); return; }
    navigator.serviceWorker.register('/sw.js').then(async () => {
      const registration = await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.getSubscription();
      if (sub) await api('/push/subscriptions', { method: 'POST', body: sub.toJSON() });
      if (active) setEnabled(Boolean(sub));
    }).catch(() => { if (active) setError('푸시 구독 상태를 확인하지 못했습니다. 다시 열어 주세요.'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);
  async function toggle() {
    setBusy(true); setError('');
    try {
      // Request permission directly from a user click, before network awaits.
      if (!enabled && await Notification.requestPermission() !== 'granted') {
        throw new Error('알림 권한이 허용되지 않았습니다. 브라우저의 사이트 설정에서 허용해 주세요.');
      }
      const registration = await navigator.serviceWorker.ready;
      let sub = await registration.pushManager.getSubscription();
      if (enabled) {
        if (sub) {
          await api('/push/subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint } });
          await sub.unsubscribe();
        }
        setEnabled(false);
      } else {
        const { public_key } = await api('/push/key');
        let created = false;
        if (!sub) { sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(public_key) }); created = true; }
        try { await api('/push/subscriptions', { method: 'POST', body: sub.toJSON() }); }
        catch (e) { if (created) await sub.unsubscribe(); throw e; }
        setEnabled(true);
      }
    } catch (e) { setError(e.message || '푸시 알림 설정에 실패했습니다.'); }
    finally { setBusy(false); }
  }
  return <section className="push-settings">
    <button className="secondary" disabled={busy || !supported()} onClick={toggle}>{enabled ? '이 브라우저 푸시 끄기' : '이 브라우저 푸시 켜기'}</button>
    <p className="hint">{supported() ? '앱 탭을 닫아도 알림을 받을 수 있어요. 서버 실행과 브라우저 알림 허용이 필요합니다.' : '이 환경은 웹 푸시를 지원하지 않습니다. 지원 브라우저에서 HTTPS 또는 localhost로 접속해 주세요.'}</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
