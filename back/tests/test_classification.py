from back.tests.test_flow import client, mail, ingest, drain
from back.db import initialize


def test_suggestions_require_confirmation_and_rejection_persists(client, mail):
    ingest(client, {**mail, 'subject': '프로젝트: 고객 도입'})
    drain()
    catalog = client.get('/api/classifications').json()
    assert not catalog['assignments']
    suggestion = next(s for s in catalog['suggestions'] if s['kind'] == 'project')
    url = '/api/classification-suggestions/' + suggestion['id'] + '/review'
    assert client.post(url, json={'action': 'approve', 'name': '고객 도입 확정'}).status_code == 200
    assert client.post(url, json={'action': 'approve'}).status_code == 409
    catalog = client.get('/api/classifications').json()
    assert any(l['name'] == '고객 도입 확정' for l in catalog['labels'])
    rejected = catalog['suggestions'][0]
    assert client.post('/api/classification-suggestions/' + rejected['id'] + '/review', json={'action': 'reject'}).status_code == 200
    initialize()
    assert rejected['id'] not in [s['id'] for s in client.get('/api/classifications').json()['suggestions']]


def test_labels_reuse_and_remove_without_task_version_change(client, mail):
    ingest(client, mail)
    drain()
    tasks = client.get('/api/tasks').json()['items'][:2]
    for task, name in zip(tasks, [' Release ', 'release']):
        assert client.post('/api/tasks/' + task['id'] + '/classifications', json={'kind': 'tag', 'name': name}).status_code == 200
    catalog = client.get('/api/classifications').json()
    assert len(catalog['labels']) == 1
    assert len(catalog['assignments']) == 2
    assert {t['id']: t['version'] for t in tasks} == {t['id']: t['version'] for t in client.get('/api/tasks').json()['items']}
    label = catalog['labels'][0]
    assert client.delete('/api/tasks/' + tasks[0]['id'] + '/classifications/' + label['id']).status_code == 200
    assert not any(a['task_id'] == tasks[0]['id'] for a in client.get('/api/classifications').json()['assignments'])


def test_user_vocabulary_recommendation_and_atomic_batch(client, mail):
    from back import worker
    from back.db import connection
    ingest(client, {**mail, 'subject': '플젝1 회의'})
    drain()
    tasks = client.get('/api/tasks').json()['items']
    labels = [client.post('/api/classifications', json={'kind': 'tag', 'name': name}).json() for name in ['플젝1', '회의', '무관한태그']]
    catalog = client.get('/api/classifications').json()
    assert not catalog['assignments']
    tags = {s['name'] for s in catalog['suggestions'] if s['kind'] == 'tag'}
    assert tags == {'플젝1', '회의'}
    tid = tasks[0]['id']
    url = '/api/tasks/' + tid + '/classifications/batch'
    assert client.post(url, json={'label_ids': [labels[0]['id'], 'missing']}).status_code == 404
    assert not client.get('/api/classifications').json()['assignments']
    assert client.post(url, json={'label_ids': [l['id'] for l in labels[:2]]}).status_code == 200
    assert len(client.get('/api/classifications').json()['assignments']) == 2
    # The outbound analysis request includes the registered vocabulary.
    ingest(client, {**mail, 'external_mail_id': 'tag-context'})
    with connection(True) as db:
        job = dict(db.execute("SELECT * FROM jobs WHERE kind='analyze' AND status='queued'").fetchone())
        _, payload = worker.prepare(db, job)
        assert {t['name'] for t in payload['available_tags']} == {'플젝1', '회의', '무관한태그'}


def test_removed_relation_endpoints(client):
    for path in ['/api/task-links', '/api/task-merges', '/api/task-merges/preview']:
        assert client.post(path, json={}).status_code == 404
