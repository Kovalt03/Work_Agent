import json
import pytest
from back.db import connection, now
from back.tests.test_flow import client, mail, ingest, drain, ready_draft, approval


def two_tasks(client, mail):
    ingest(client, mail); drain()
    return client.get('/api/tasks').json()['items'][:2]


def merge_body(tasks):
    return dict(primary_id=tasks[0]['id'],versions={t['id']:t['version'] for t in tasks},content='통합 일정 회신',priority='P1',status='in_progress',due_at=None)


def link_body(a,b,kind='sequence'):
    return dict(source_id=a['id'],target_id=b['id'],kind=kind,versions={a['id']:a['version'],b['id']:b['version']})


def test_link_idempotency_cycles_and_unlink(client,mail):
    a,b=two_tasks(client,mail)
    for _ in range(2):
        assert client.post('/api/task-links',json=link_body(a,b)).status_code==200
    assert len(client.get('/api/task-links').json()['items'])==1
    assert client.post('/api/task-links',json=link_body(b,a)).status_code==409
    assert client.post('/api/task-links',json=link_body(a,a)).status_code==422
    edge=client.get('/api/task-links').json()['items'][0]
    assert client.delete('/api/task-links/'+edge['id']).status_code==200
    assert client.get('/api/task-links').json()['items']==[]


def test_merge_preview_preserves_sources_and_requires_fresh_versions(client,mail):
    tasks=two_tasks(client,mail);a,b=tasks
    client.post('/api/tasks/'+b['id']+'/notes',json={'content':'원본의 진행 메모'})
    req=merge_body(tasks)
    result=client.post('/api/task-merges/preview',json=req)
    assert result.status_code==200 and result.json()['note_count']==1
    assert all(not t['merged_into'] for t in client.get('/api/tasks').json()['items'])
    assert client.post('/api/task-merges',json=req).status_code==200
    records=client.get('/api/tasks').json()['items']
    primary=next(t for t in records if t['id']==a['id'])
    source=next(t for t in records if t['id']==b['id'])
    assert primary['content']=='통합 일정 회신' and primary['priority']=='P1'
    assert source['merged_into']==a['id'] and source['content']==b['content']
    history=client.get('/api/tasks/'+a['id']+'/history').json()['items']
    assert any(i.get('content')=='원본의 진행 메모' and i['task_id']==b['id'] for i in history)
    assert client.post('/api/task-merges',json=req).status_code==409
    assert client.patch('/api/tasks/'+b['id'],json={'expected_version':source['version'],'status':'done'}).status_code==409
    assert client.get('/api/reply-workflows').json()['items'][0]['status']=='merge_review'


def test_merge_blocks_old_approval_and_can_replan(client,mail):
    wf=ready_draft(client,mail)
    tasks=client.get('/api/tasks').json()['items'][:2]
    assert client.post('/api/task-merges',json=merge_body(tasks)).status_code==200
    assert client.post('/api/reply-drafts/'+wf['current_draft']['id']+'/approve-and-send',headers={'Idempotency-Key':'stale-merge'},json=approval(wf)).status_code==409
    updated=client.get('/api/reply-workflows/'+wf['id']).json()
    assert client.post('/api/reply-workflows/'+wf['id']+'/generate',json={'expected_version':updated['version']}).status_code==202
    drain()
    latest=client.get('/api/reply-workflows/'+wf['id']).json()
    assert latest['status'] in ('waiting_user','draft_ready')
    assert all(i['task_id']==tasks[0]['id'] for i in latest['items'])


def test_merge_rejects_inflight_delivery(client,mail):
    wf=ready_draft(client,mail)
    tasks=client.get('/api/tasks').json()['items'][:2]
    assert client.post('/api/reply-drafts/'+wf['current_draft']['id']+'/approve-and-send',headers={'Idempotency-Key':'sending'},json=approval(wf)).status_code==202
    assert client.post('/api/task-merges',json=merge_body(tasks)).status_code==409
    assert all(not t['merged_into'] for t in client.get('/api/tasks').json()['items'])


def test_merge_preserves_sent_snapshot(client,mail):
    wf=ready_draft(client,mail)
    client.post('/api/reply-drafts/'+wf['current_draft']['id']+'/approve-and-send',headers={'Idempotency-Key':'sent'},json=approval(wf));drain()
    before=client.get('/api/deliveries').json()
    tasks=client.get('/api/tasks').json()['items'][:2]
    assert client.post('/api/task-merges',json=merge_body(tasks)).status_code==200
    assert client.get('/api/deliveries').json()==before


def test_merge_rejects_indirect_cycle_and_child_with_two_parents(client,mail):
    a,b=two_tasks(client,mail)
    ingest(client,{**mail,'external_mail_id':'another-mail'});drain()
    c=next(t for t in client.get('/api/tasks').json()['items'] if t['id'] not in (a['id'],b['id']))
    assert client.post('/api/task-links',json=link_body(a,c,'child')).status_code==200
    assert client.post('/api/task-links',json=link_body(b,c,'child')).status_code==409
    assert client.post('/api/task-links',json=link_body(a,c)).status_code==200
    assert client.post('/api/task-links',json=link_body(c,b)).status_code==200
    assert client.post('/api/task-merges',json=merge_body([a,b])).status_code==409
    assert all(not t['merged_into'] for t in client.get('/api/tasks').json()['items'])
