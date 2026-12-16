from back.tests.test_flow import client, mail, ingest, drain
from back.tests.test_relations import merge_body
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


def test_labels_reuse_merge_and_remove_without_task_version_change(client, mail):
    ingest(client, mail)
    drain()
    tasks = client.get('/api/tasks').json()['items'][:2]
    for task, name in zip(tasks, [' Release ', 'release']):
        assert client.post('/api/tasks/' + task['id'] + '/classifications', json={'kind': 'tag', 'name': name}).status_code == 200
    catalog = client.get('/api/classifications').json()
    assert len(catalog['labels']) == 1
    assert len(catalog['assignments']) == 2
    assert {t['id']: t['version'] for t in tasks} == {t['id']: t['version'] for t in client.get('/api/tasks').json()['items']}
    assert client.post('/api/task-merges', json=merge_body(tasks)).status_code == 200
    catalog = client.get('/api/classifications').json()
    assert all(s['task_id'] == tasks[0]['id'] for s in catalog['suggestions'])
    label = catalog['labels'][0]
    assert client.delete('/api/tasks/' + tasks[1]['id'] + '/classifications/' + label['id']).status_code == 409
    assert client.delete('/api/tasks/' + tasks[0]['id'] + '/classifications/' + label['id']).status_code == 200
    assert not any(a['task_id'] == tasks[0]['id'] for a in client.get('/api/classifications').json()['assignments'])
