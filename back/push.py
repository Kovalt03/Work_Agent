"""Durable, local single-user Web Push subscriptions and delivery worker."""
import asyncio
import base64
import json
import os
import time
from pathlib import Path
from urllib.parse import urlsplit
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from pywebpush import webpush, WebPushException
from py_vapid import Vapid
from . import config
from .db import connection, dump

KEY_FILE = config.ROOT / 'data' / 'webpush-keys.json'


def keys():
    KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
    if not KEY_FILE.exists():
        private = ec.generate_private_key(ec.SECP256R1())
        public = private.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        value = {'private': private.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode(),
                 'public': base64.urlsafe_b64encode(public).rstrip(b'=').decode()}
        try:
            fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(fd, 'w') as f:
                json.dump(value, f)
    return json.loads(KEY_FILE.read_text())


def validate_subscription(value):
    endpoint = value.get('endpoint', '')
    url = urlsplit(endpoint)
    # Do not turn user-provided subscription URLs into arbitrary outbound requests.
    allowed = {'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'}
    if (url.scheme != 'https' or url.hostname not in allowed or url.port not in (None, 443)
            or url.username or url.password or url.fragment or not url.path.startswith('/') or len(endpoint) > 2048):
        raise ValueError('지원하지 않는 브라우저 푸시 주소입니다.')
    for name, size in [('p256dh', 65), ('auth', 16)]:
        raw = value.get('keys', {}).get(name, '')
        try:
            decoded = base64.b64decode(raw + '=' * (-len(raw) % 4), altchars=b'-_', validate=True)
            if len(decoded) != size:
                raise ValueError()
            if name == 'p256dh':
                ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), decoded)
        except (ValueError, TypeError):
            raise ValueError('올바르지 않은 푸시 구독 키입니다.') from None
    return {'endpoint': endpoint, 'keys': {k: value['keys'][k] for k in ('p256dh', 'auth')}}


def deliver_one():
    with connection() as db:
        sub = db.execute('SELECT * FROM push_subscriptions WHERE next_attempt<=? AND cursor<(SELECT COALESCE(MAX(id),0) FROM notifications) ORDER BY next_attempt LIMIT 1', (time.time(),)).fetchone()
        if not sub:
            return False
        event = db.execute('SELECT * FROM notifications WHERE id>? ORDER BY id LIMIT 1', (sub['cursor'],)).fetchone()
    if not event:
        return False
    failed = False
    if not event['read_at'] and not event['deleted_at']:
        try:
            webpush(subscription_info=json.loads(sub['subscription']),
                    data=dump({'title': "O'Navi 알림", 'body': '새로운 업무 알림이 있습니다. 앱에서 확인해 주세요.', 'id': event['id']}),
                    vapid_private_key=Vapid.from_pem(keys()['private'].encode()),
                    vapid_claims={'sub': os.getenv('WEB_PUSH_CONTACT', 'mailto:orbit@example.com')},
                    ttl=3600, timeout=10)
        except WebPushException as exc:
            if exc.response is not None and exc.response.status_code in (404, 410):
                with connection(True) as db:
                    db.execute('DELETE FROM push_subscriptions WHERE endpoint=?', (sub['endpoint'],))
                return True
            failed = True
        except Exception:
            # Never log endpoint/key material or provider responses.
            failed = True
    with connection(True) as db:
        if failed:
            attempts = sub['attempts'] + 1
            db.execute('UPDATE push_subscriptions SET attempts=?,next_attempt=?,last_error=? WHERE endpoint=?',
                       (attempts, time.time() + min(3600, 5 * 2 ** min(attempts, 10)), '푸시 전송 실패: 재시도 대기', sub['endpoint']))
        else:
            db.execute('UPDATE push_subscriptions SET cursor=?,attempts=0,next_attempt=0,last_error=NULL WHERE endpoint=?', (event['id'], sub['endpoint']))
    return True


async def run():
    while True:
        try:
            worked = await asyncio.to_thread(deliver_one)
        except Exception:
            worked = False
        await asyncio.sleep(.1 if worked else 2)
