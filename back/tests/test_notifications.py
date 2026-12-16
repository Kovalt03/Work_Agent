import base64
import json
import pytest
from fastapi.testclient import TestClient
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from pywebpush import WebPushException
from back import config, push
from back.db import connection, notify, initialize
from back.main import app


def b64(value):
    return base64.urlsafe_b64encode(value).rstrip(b'=').decode()


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DB_PATH', tmp_path / 'test.db')
    monkeypatch.setattr(config, 'WORKER_ENABLED', False)
    monkeypatch.setattr(push, 'KEY_FILE', tmp_path / 'keys.json')
    with TestClient(app) as c:
        yield c


@pytest.fixture
def subscription():
    key = ec.generate_private_key(ec.SECP256R1()).public_key()
    return {'endpoint': 'https://fcm.googleapis.com/fcm/send/test', 'keys': {
        'p256dh': b64(key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)),
        'auth': b64(b'0123456789abcdef')}}


def ingest(client):
    samples = client.get('/api/demo/samples').json()
    r = client.post('/api/demo/ingest', json=samples[0])
    assert r.status_code == 202
    return r.json()['mail_id']


def test_bulk_read_delete_preserves_dedup_and_unread(client):
    mid = ingest(client)
    with connection(True) as db:
        for i in range(105):
            notify(db, 'analysis.completed', mid, f'test:{i}')
    assert client.post('/api/notifications/read-all').json()['updated'] == 106
    assert client.post('/api/notifications/read-all').json()['updated'] == 0
    with connection(True) as db:
        notify(db, 'analysis.failed', mid, 'new')
    assert client.delete('/api/notifications/read').json()['deleted'] == 106
    result = client.get('/api/notifications').json()
    assert len(result['items']) == result['unread_count'] == 1
    with connection(True) as db:
        notify(db, 'analysis.completed', mid, 'test:1')
    assert len(client.get('/api/notifications').json()['items']) == 1
    initialize()  # Repeatable schema migration preserves data.
    assert client.get('/api/notifications').json()['unread_count'] == 1


def test_subscription_delivery_and_unsubscribe(client, subscription, monkeypatch):
    # A new subscriber must not receive historical notifications.
    mid = ingest(client)
    assert client.post('/api/push/subscriptions', json=subscription).status_code == 200
    assert not push.deliver_one()
    with connection(True) as db:
        notify(db, 'reply.draft_ready', mid, 'draft')
    sent = []
    monkeypatch.setattr(push, 'webpush', lambda **kw: sent.append(kw))
    assert push.deliver_one()
    assert len(sent) == 1
    assert json.loads(sent[0]['data'])['body'].startswith('새로운 업무')
    assert not push.deliver_one()
    assert client.request('DELETE', '/api/push/subscriptions', json=subscription).status_code == 200
    with connection() as db:
        assert db.execute('SELECT COUNT(*) FROM push_subscriptions').fetchone()[0] == 0


@pytest.mark.parametrize('endpoint', ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com:444/x'])
def test_reject_arbitrary_push_destinations(client, subscription, endpoint):
    subscription['endpoint'] = endpoint
    assert client.post('/api/push/subscriptions', json=subscription).status_code == 422


def test_retry_and_expired_subscription(client, subscription, monkeypatch):
    client.post('/api/push/subscriptions', json=subscription)
    ingest(client)
    def failed(**kw):
        raise WebPushException('unavailable')
    monkeypatch.setattr(push, 'webpush', failed)
    push.deliver_one()
    with connection(True) as db:
        row = db.execute('SELECT * FROM push_subscriptions').fetchone()
        assert row['cursor'] == 0 and row['attempts'] == 1 and row['next_attempt'] > 0
        db.execute('UPDATE push_subscriptions SET next_attempt=0')
    class Gone:
        status_code = 410
    def gone(**kw):
        raise WebPushException('gone', response=Gone())
    monkeypatch.setattr(push, 'webpush', gone)
    push.deliver_one()
    with connection() as db:
        assert db.execute('SELECT COUNT(*) FROM push_subscriptions').fetchone()[0] == 0


def test_real_encryption_and_vapid_without_external_send(client, subscription, monkeypatch):
    sent = []
    class Response:
        status_code = 201
        text = ""
        headers = {}
    def post(url, **kwargs):
        sent.append(kwargs)
        return Response()
    monkeypatch.setattr('requests.post', post)
    client.post('/api/push/subscriptions', json=subscription)
    ingest(client)
    push.deliver_one()
    assert sent and sent[0]['data']
    assert sent[0]['headers']['authorization'].startswith('vapid ')
    with connection() as db:
        assert db.execute('SELECT cursor FROM push_subscriptions').fetchone()[0] > 0


def test_deadlines_are_deduplicated_and_retired(client, monkeypatch):
    from back import service
    monkeypatch.setattr(service, 'now', lambda:'2026-01-01T00:00:00Z')
    def alerts():
        return client.get('/api/notifications').json()
    card=client.post('/api/tasks',json={'content':'검토','due_at':'2026-01-01T13:00:00+09:00'}).json()
    path='/api/tasks/'+card['id']
    assert not alerts()['items']
    monkeypatch.setattr(service, 'now', lambda:'2026-01-01T01:00:00Z')
    with connection(True) as db:
        service.notify_deadlines(db)
        service.notify_deadlines(db)
    assert alerts()['unread_count']==1
    assert alerts()['items'][0]['payload']['task_id']==card['id']
    client.put(path+'/viewed')
    assert alerts()['unread_count']==0
    client.delete('/api/notifications/read')
    with connection(True) as db:
        service.notify_deadlines(db)
    assert not alerts()['items']
    client.patch(path,json={'expected_version':1,'due_at':'2026-01-01T02:00:00Z'})
    assert alerts()['unread_count']==1
    client.patch(path,json={'expected_version':2,'status':'done'})
    assert not alerts()['items']


def test_mail_badge_includes_unread_mail_outside_current_page(client):
    mid=ingest(client)
    with connection(True) as db:
        for i in range(101):
            notify(db,'analysis.review_required',mid,f'review:{i}')
    data=client.get('/api/notifications').json()
    assert len(data['items'])==100 and data['unread_count']==102
    assert client.patch('/api/notifications/'+str(data['unread_mail'][mid])).status_code==200
    assert client.get('/api/notifications').json()['unread_mail']=={}
