import asyncio
import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import httpx
import pytest
from fastapi.testclient import TestClient
from back import config, worker
from back.db import connection, initialize
from back.main import app
from server import main as mock


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DB_PATH', tmp_path / 'test.db')
    monkeypatch.setattr(config, 'WORKER_ENABLED', False)
    monkeypatch.setattr(mock, 'MOCK_DB', tmp_path / 'outbox.db')
    async def call(path, payload):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=mock.app), base_url='http://mock') as c:
            r = await c.post(path, json=payload, headers={'Authorization': 'Bearer local-agent-token'})
            r.raise_for_status()
            return r.json()
    monkeypatch.setattr(worker, 'call_agent', call)
    with TestClient(app) as c:
        yield c


@pytest.fixture
def mail():
    return json.loads((Path(__file__).parents[2] / 'server/fixtures/mails.json').read_text())[0]


def drain():
    async def run():
        for _ in range(20):
            if not await worker.process_one():
                return
        raise AssertionError('Queue did not drain')
    asyncio.run(run())


def ingest(client, mail):
    r = client.post('/internal/mail-ingest', json=mail, headers={'Authorization': 'Bearer local-ingest-token'})
    assert r.status_code == 202, r.text
    return r.json()['mail_id']


def ready_draft(client, mail):
    ingest(client, mail)
    drain()
    w = client.get('/api/reply-workflows').json()['items'][0]
    assert w['status'] == 'waiting_user'
    r = client.put(f"/api/reply-workflows/{w['id']}/answers", json={'expected_version': w['version'], 'answers': [
        {'question_id': q['question_id'], 'value': '화요일 오후 2시, 담당자는 김민수입니다.', 'unknown': False} for q in w['questions']]})
    assert r.status_code == 200, r.text
    drain()
    w = client.get(f"/api/reply-workflows/{w['id']}").json()
    assert w['status'] == 'draft_ready', w
    return w


def approval(w):
    d = w['current_draft']
    return {'expected_draft_version': d['version'], 'expected_workflow_version': w['version'],
            'task_versions': d['task_versions'], 'completion_actions': [{'task_id': tid, 'after_send': 'done'} for tid in d['covered_task_ids']]}


def test_complete_flow_requires_approval_and_preserves_edit(client, mail):
    w = ready_draft(client, mail)
    assert client.get('/api/deliveries').json()['items'] == []
    d = w['current_draft']
    edited = client.patch(f"/api/reply-drafts/{d['id']}", json={'expected_version': d['version'], 'body': '사용자가 수정한 최종 답장입니다.'})
    assert edited.status_code == 200
    stale = client.post(f"/api/reply-drafts/{d['id']}/approve-and-send", json=approval(w), headers={'Idempotency-Key':'old'})
    assert stale.status_code == 409
    w = edited.json()
    path = f"/api/reply-drafts/{d['id']}/approve-and-send"
    r = client.post(path, json=approval(w), headers={'Idempotency-Key':'approve-1'})
    assert r.status_code == 202, r.text
    assert client.post(path, json=approval(w), headers={'Idempotency-Key':'approve-1'}).json() == r.json()
    assert client.post(path, json=approval(w), headers={'Idempotency-Key':'approve-2'}).status_code == 409
    t = client.get('/api/tasks').json()['items'][0]
    assert client.patch('/api/tasks/'+t['id'], json={'expected_version':t['version'],'status':'done'}).status_code == 409
    drain()
    deliveries = client.get('/api/deliveries').json()['items']
    assert len(deliveries) == 1 and deliveries[0]['status'] == 'sent'
    assert deliveries[0]['snapshot']['body'] == '사용자가 수정한 최종 답장입니다.'
    assert deliveries[0]['completion_pending']
    assert all(t['status'] != 'done' for t in client.get('/api/tasks').json()['items'])
    path = '/api/deliveries/'+deliveries[0]['id']+'/resolve'
    assert client.post(path, json={'complete':{}}).status_code == 200
    assert not client.get('/api/deliveries').json()['items'][0]['completion_pending']
    assert all(t['status'] != 'done' for t in client.get('/api/tasks').json()['items'])
    assert len(mock.outbox()['items']) == 1


def test_ingest_idempotency_and_conflict(client, mail):
    ingest(client, mail)
    r = client.post('/api/demo/ingest', json=mail)
    assert r.status_code == 200 and r.json()['duplicate']
    assert client.post('/api/demo/ingest', json={**mail, 'body':'다른 내용'}).status_code == 409
    with connection() as db:
        assert db.execute('SELECT COUNT(*) FROM jobs').fetchone()[0] == 1
        assert db.execute('SELECT COUNT(*) FROM notifications').fetchone()[0] == 1


def test_no_tasks_is_success(client, mail):
    mid = ingest(client, {**mail,'subject':'[공지] 안내'})
    drain()
    assert client.get('/api/tasks').json()['items'] == []
    assert client.get('/api/mails/'+mid).json()['analysis_status'] == 'succeeded'
    assert client.get('/api/reply-workflows').json()['items'] == []


def test_manual_action_no_draft(client, mail):
    ingest(client, {**mail, 'body':'결제 장애를 복구해 주세요.'})
    drain()
    w = client.get('/api/reply-workflows').json()['items'][0]
    assert w['status'] == 'cancelled' and w['current_draft'] is None


def test_unknown_answer_does_not_generate(client, mail):
    ingest(client, mail)
    drain()
    w = client.get('/api/reply-workflows').json()['items'][0]
    r = client.put(f"/api/reply-workflows/{w['id']}/answers", json={'expected_version':w['version'], 'answers':[
        {'question_id':q['question_id'],'unknown':True,'value':None} for q in w['questions']]})
    assert r.status_code == 200
    assert r.json()['status'] == 'waiting_user'
    drain()
    assert client.get('/api/deliveries').json()['items'] == []


def test_optimistic_lock_and_reanalysis_preserve_user_changes(client, mail):
    mid = ingest(client, mail)
    drain()
    t = client.get('/api/tasks').json()['items'][0]
    patch = {'expected_version':t['version'],'content':'사용자가 수정한 업무'}
    assert client.patch('/api/tasks/'+t['id'],json=patch).status_code == 200
    assert client.patch('/api/tasks/'+t['id'],json=patch).status_code == 409
    assert client.post(f'/api/mails/{mid}/analyses', json={}, headers={'Idempotency-Key':'reanalysis'}).status_code == 202
    drain()
    tasks = client.get('/api/tasks').json()['items']
    assert len(tasks) == 2
    assert next(x for x in tasks if x['id']==t['id'])['content'] == patch['content']
    assert any(n['type']=='analysis.review_required' for n in client.get('/api/notifications').json()['items'])


def test_contract_mismatch_is_atomic(client, mail, monkeypatch):
    async def bad(path, payload):
        result = mock.analyze(payload)
        result['mail_id'] = 'wrong'
        return result
    monkeypatch.setattr(worker, 'call_agent', bad)
    mid = ingest(client, mail)
    drain()
    assert client.get('/api/mails/'+mid).json()['analysis_status'] == 'failed'
    assert client.get('/api/tasks').json()['items'] == []


def test_service_auth_origin_and_validation(client, mail):
    assert client.post('/internal/mail-ingest',json=mail).status_code == 401
    assert client.post('/api/demo/ingest',json=mail,headers={'Origin':'https://evil.example'}).status_code == 403
    assert client.post('/api/demo/ingest',json={**mail,'received_at':'2026-12-10T00:00:00'}).status_code == 422
    assert client.post('/api/demo/ingest',json={**mail,'subject':'Hi\r\nBcc: x@example.com'}).status_code == 422


def test_send_unknown_never_auto_retries(client, mail, monkeypatch):
    w = ready_draft(client, mail)
    client.post(f"/api/reply-drafts/{w['current_draft']['id']}/approve-and-send", json=approval(w), headers={'Idempotency-Key':'send'})
    calls = []
    async def timeout(path, payload):
        calls.append(path)
        raise httpx.ReadTimeout('lost receipt')
    monkeypatch.setattr(worker,'call_agent',timeout)
    drain(); drain()
    assert calls == ['/mock/send']
    assert client.get('/api/deliveries').json()['items'][0]['status']=='send_unknown'
    assert all(t['status']=='todo' for t in client.get('/api/tasks').json()['items'])


def test_restart_lease_recovery(client, mail):
    ingest(client, mail)
    with connection(True) as db:
        db.execute("UPDATE jobs SET status='running',attempt=1,lease_until=?",(time.time()-1,))
    drain()
    assert len(client.get('/api/tasks').json()['items'])==2
    initialize()
    assert len(client.get('/api/tasks').json()['items'])==2


def test_no_question_draft(client, mail):
    ingest(client, {**mail,'body':'자료 수신 확인 답장 부탁드립니다.'})
    drain()
    assert client.get('/api/reply-workflows').json()['items'][0]['status']=='draft_ready'


def test_concurrent_duplicate_ingest_has_one_job(client, mail):
    def submit(_):
        return client.post('/api/demo/ingest', json=mail)
    with ThreadPoolExecutor(max_workers=5) as pool:
        responses = list(pool.map(submit, range(10)))
    assert sum(r.status_code == 202 for r in responses) == 1
    assert sum(r.status_code == 200 for r in responses) == 9
    assert len({r.json()['mail_id'] for r in responses}) == 1
    with connection() as db:
        assert db.execute('SELECT COUNT(*) FROM jobs').fetchone()[0] == 1


def test_stale_draft_after_task_edit_cannot_be_approved(client, mail):
    w = ready_draft(client, mail)
    task = client.get('/api/tasks').json()['items'][0]
    assert client.patch('/api/tasks/'+task['id'], json={'expected_version':task['version'],'content':'바뀐 업무 내용'}).status_code == 200
    r = client.post(f"/api/reply-drafts/{w['current_draft']['id']}/approve-and-send", json=approval(w),headers={'Idempotency-Key':'stale'})
    assert r.status_code == 409
    assert client.get('/api/deliveries').json()['items'] == []


def test_expired_send_lease_becomes_unknown_without_second_send(client, mail):
    w = ready_draft(client, mail)
    client.post(f"/api/reply-drafts/{w['current_draft']['id']}/approve-and-send",json=approval(w),headers={'Idempotency-Key':'lease'})
    with connection(True) as db:
        db.execute("UPDATE jobs SET status='running',lease_until=? WHERE kind='send'",(time.time()-1,))
    drain()
    assert client.get('/api/deliveries').json()['items'][0]['status'] == 'send_unknown'
    assert mock.outbox()['items'] == []


def test_task_progress_completion_reopen_and_notes(client, mail):
    ingest(client, {**mail, 'body': '결제 장애를 복구해 주세요.'})
    drain()
    task = client.get('/api/tasks').json()['items'][0]
    path = '/api/tasks/' + task['id']
    assert task['started_at'] is None and task['completed_at'] is None
    task = client.patch(path, json={'expected_version': task['version'], 'status': 'in_progress'}).json()
    started = task['started_at']
    assert started and task['completed_at'] is None
    note = client.post(path+'/notes', json={'content': '  원인 확인 완료. 배포 승인을 기다립니다.  '})
    assert note.status_code == 201
    assert note.json()['content'] == '원인 확인 완료. 배포 승인을 기다립니다.'
    assert client.post(path+'/notes',json={'content':'   '}).status_code == 422
    task = client.patch(path,json={'expected_version':task['version'],'status':'waiting'}).json()
    assert task['started_at'] == started
    task = client.patch(path,json={'expected_version':task['version'],'status':'done'}).json()
    finished = task['completed_at']
    assert finished and task['started_at'] == started
    # Repeating the same status cannot move the completion timestamp or create history.
    again = client.patch(path,json={'expected_version':task['version'],'status':'done'}).json()
    assert again['completed_at'] == finished and again['version'] == task['version']
    task = client.patch(path,json={'expected_version':task['version'],'status':'in_progress'}).json()
    assert task['completed_at'] is None and task['started_at'] == started
    history = client.get(path+'/history').json()['items']
    assert len(history) == 5
    assert any(h['kind']=='note' and h['content']==note.json()['content'] for h in history)
    completed = next(h for h in history if h['kind']=='change' and h['after']['status']=='done')
    assert completed['after']['completed_at'] == finished
    initialize()
    assert len(client.get(path+'/history').json()['items']) == 5


def test_note_preserves_approval_and_confirmed_completion_timestamp(client, mail):
    w = ready_draft(client, mail)
    task = client.get('/api/tasks').json()['items'][0]
    assert client.post('/api/tasks/'+task['id']+'/notes',json={'content':'일정 확인하고 승인 예정'}).status_code == 201
    after = client.get('/api/reply-workflows/'+w['id']).json()
    assert after['status'] == 'draft_ready' and after['version'] == w['version']
    assert client.get('/api/tasks').json()['items'][0]['version'] == task['version']
    r=client.post(f"/api/reply-drafts/{w['current_draft']['id']}/approve-and-send",json=approval(w),headers={'Idempotency-Key':'with-note'})
    assert r.status_code == 202
    drain()
    tasks=client.get('/api/tasks').json()['items']
    assert all(t['status']!='done' for t in tasks)
    path='/api/deliveries/'+r.json()['delivery_id']+'/resolve'
    assert client.post(path,json={'complete':{t['id']:t['version'] for t in tasks}}).status_code==200
    tasks=client.get('/api/tasks').json()['items']
    assert all(t['completed_at'] and t['status']=='done' for t in tasks)
    history=client.get('/api/tasks/'+task['id']+'/history').json()['items']
    assert any(h.get('reason')=='답장 발송 후 사용자 완료 확인' and h['after']['completed_at'] for h in history)


def test_v1_database_migration_preserves_existing_tasks(tmp_path,monkeypatch):
    import sqlite3
    from back.db import dump
    db_path=tmp_path/'v1.db'
    monkeypatch.setattr(config,'DB_PATH',db_path)
    with sqlite3.connect(db_path) as db:
        db.executescript((Path(__file__).parents[1]/'schema.sql').read_text())
        db.execute("INSERT INTO mails(id,source,external_mail_id,payload,payload_hash,created_at) VALUES('m','test','m','{}','h','2026-12-01T00:00:00Z')")
        db.execute("INSERT INTO jobs(id,kind,entity_id,payload,available_at,created_at) VALUES('j','analyze','m','{}',0,'2026-12-01T00:00:00Z')")
        db.execute("INSERT INTO analysis_runs(id,job_id,mail_id,status,created_at) VALUES('r','j','m','succeeded','2026-12-01T00:00:00Z')")
        db.execute("""INSERT INTO tasks(id,mail_id,run_id,item_index,content,priority,status,needs_review,extraction,priority_result,created_at,updated_at)
            VALUES('t','m','r',0,'기존 업무','P2','done',0,'{}','{}','2026-12-01T00:00:00Z','2026-12-03T00:00:00Z')""")
        db.execute('INSERT INTO task_changes VALUES(?,?,?,?,?,?)',('c1','t',dump({'status':'todo'}),dump({'status':'in_progress'}),None,'2026-12-01T01:00:00Z'))
        db.execute('INSERT INTO task_changes VALUES(?,?,?,?,?,?)',('c2','t',dump({'status':'in_progress'}),dump({'status':'done'}),None,'2026-12-02T00:00:00Z'))
    initialize(); initialize()
    with connection() as db:
        task=dict(db.execute('SELECT * FROM tasks').fetchone())
        assert task['content']=='기존 업무' and task['status']=='done'
        assert task['started_at']=='2026-12-01T01:00:00Z'
        assert task['completed_at']=='2026-12-02T00:00:00Z'
        assert db.execute('SELECT MAX(version) FROM schema_version').fetchone()[0]==17
        assert not db.execute('PRAGMA foreign_key_check').fetchall()


def test_board_rollover_and_reopening(client, mail):
    ingest(client, {**mail, 'body': '하나\n둘\n셋\n넷'})
    drain()
    def load():
        return client.get('/api/tasks').json()
    initial = load()
    first = initial['boards'][0]['id']
    done, progress, waiting, todo = initial['items']
    for task, status in [(done,'done'), (progress,'in_progress'), (waiting,'waiting')]:
        assert client.patch('/api/tasks/'+task['id'], json={
            'expected_version':task['version'], 'status':status}).status_code == 200
    payload = {'name':'두 번째', 'current_id':first}
    second = client.post('/api/boards', json=payload).json()['id']
    assert client.post('/api/boards', json=payload).status_code == 409
    assert client.post('/api/boards', json={'name':'세 번째','current_id':second}).status_code == 201
    result = load()
    assert len(result['boards']) == 3
    assert {t['status'] for t in result['items'] if not t['archived_board_id']} == {'todo','in_progress','waiting'}
    archived, = [t for t in result['items'] if t['archived_board_id']]
    assert archived['archived_board_id'] == first
    path = '/api/tasks/'+archived['id']
    change = {'expected_version':archived['version'], 'status':'todo'}
    assert client.patch(path, json=change).status_code == 409
    assert client.patch(path, json={**change,'target_board_id':second}).status_code == 409
    reopened = client.patch(path, json={**change,'target_board_id':result['boards'][0]['id']}).json()
    assert reopened['status'] == 'todo'
    assert reopened['archived_board_id'] is None


def test_board_schedule_and_single_active_board(client):
    first = client.get('/api/tasks').json()['boards'][0]['id']
    path = f'/api/boards/{first}/schedule'
    dates = {'start_date':'2027-01-01','end_date':'2027-01-07'}
    assert client.patch(path, json=dates).json()['end_date'] == dates['end_date']
    payload = {'current_id': first, 'name':'다음 주', **dates}
    for end in [None, '2026-12-31']:
        assert client.post('/api/boards', json={**payload,'end_date':end}).status_code == 422
    with ThreadPoolExecutor(max_workers=3) as pool:
        codes = list(pool.map(lambda _: client.post('/api/boards', json=payload).status_code, range(3)))
    assert sorted(codes) == [201,409,409]
    initialize()
    new, old = client.get('/api/tasks').json()['boards']
    assert new['closed_at'] is None and old['closed_at'] == new['created_at']
    assert new['start_date'] == dates['start_date']
    assert client.patch(path, json=dates).status_code == 409


def test_board_details(client):
    first = client.get('/api/tasks').json()['boards'][0]['id']
    path = f'/api/boards/{first}'
    details = {'name':' 새 이름 ', 'description':'이번 주 목표'}
    assert client.patch(path, json={**details,'name':' '}).status_code == 422
    assert client.patch(path, json={**details,'description':'a'*301}).status_code == 422
    assert client.patch(path, json=details).json()['name'] == '새 이름'
    assert client.post('/api/boards', json={**details,'current_id':first}).status_code == 201
    assert client.patch(path, json=details).status_code == 409
    assert all(b['description']=='이번 주 목표' for b in client.get('/api/tasks').json()['boards'])


def test_view_task_marks_only_that_card_without_editing_it(client, mail):
    ingest(client, {**mail, 'body':'일정 확인\n회의 준비'})
    drain()
    first, other = client.get('/api/tasks').json()['items']
    assert first['viewed_at'] is None
    path = '/api/tasks/' + first['id'] + '/viewed'
    stamp = client.put(path).json()['viewed_at']
    assert stamp and client.put(path).json()['viewed_at'] == stamp
    initialize()
    saved = {t['id']:t for t in client.get('/api/tasks').json()['items']}
    assert saved[first['id']] == {**first, 'viewed_at':stamp}
    assert saved[other['id']] == other


def test_manual_reply_without_tasks_is_idempotent_and_needs_approval(client, mail):
    mid = ingest(client, {**mail, 'subject':'[공지] 안내'})
    drain()
    path = f'/api/mails/{mid}/reply'
    w = client.post(path).json()
    assert client.post(path).json()['id'] == w['id']
    base = '/api/reply-workflows/' + w['id']
    answer = {'question_id':w['questions'][0]['question_id'], 'value':'참석 가능합니다.'}
    assert client.put(base+'/answers',json={'answers':[answer],'expected_version':w['version']}).status_code == 200
    drain()
    w = client.get(base).json()
    assert '참석 가능합니다.' in w['current_draft']['body']
    assert client.post(base+'/generate',json={'expected_version':w['version']}).status_code == 202
    drain()
    next_w = client.get(base).json()
    assert next_w['current_draft']['id'] != w['current_draft']['id']
    assert next_w['questions'] == w['questions']
    assert not client.get('/api/deliveries').json()['items']
    did = next_w['current_draft']['id']
    assert client.post(f'/api/reply-drafts/{did}/approve-and-send',json=approval(next_w),
                       headers={'Idempotency-Key':'manual'}).status_code == 202
    drain()
    assert client.get(base).json()['status'] == 'sent'


def test_manual_registration_opens_existing_automatic_reply(client, mail):
    w = ready_draft(client,mail)
    assert client.post('/api/mails/'+w['mail_id']+'/reply').json()['id'] == w['id']


def test_link_other_card_and_resolve_only_after_send(client,mail):
    w = ready_draft(client, mail)
    other = ingest(client,{**mail,'external_mail_id':'other-link','body':'배포 작업'})
    drain()
    task = next(t for t in client.get('/api/tasks').json()['items'] if t['mail_id']==other)
    tid = task['id']
    path = '/api/reply-workflows/'+w['id']+'/tasks'
    res = client.put(path,json={'task_ids':[tid],'expected_version':w['version']})
    assert res.status_code == 200
    w = res.json()
    assert w['linked_task_ids']==[tid]
    send = client.post('/api/reply-drafts/'+w['current_draft']['id']+'/approve-and-send',
                       json=approval(w),headers={'Idempotency-Key':'linked'})
    path = '/api/deliveries/'+send.json()['delivery_id']+'/resolve'
    decision = {'complete':{tid:task['version']}}
    assert client.post(path,json=decision).status_code==409
    drain()
    assert client.post(path,json={'complete':{'other':1}}).status_code==422
    assert client.post(path,json={'complete':{tid:0}}).status_code==409
    assert client.post(path,json=decision).status_code==200
    assert client.post(path,json=decision).status_code==409
    tasks=client.get('/api/tasks').json()['items']
    assert [t['id'] for t in tasks if t['status']=='done']==[tid]


def test_manual_card_and_comments(client):
    card=client.post('/api/tasks',json={'content':'카드 제목','description':'본문','status':'in_progress'}).json()
    assert card['started_at'] and not card['mail_id']
    path='/api/tasks/'+card['id']
    for author in ['김민수','이서연']:
        assert client.post(path+'/comments',json={'author':author,'content':'내용 확인'}).status_code==201
    assert client.post(path+'/comments',json={'author':'김민수','content':' '}).status_code==422
    assert client.patch(path,json={'expected_version':1,'content':'수정','description':'변경'}).status_code==200
    initialize()
    data=client.get('/api/tasks').json()
    assert data['items'][0]['description']=='변경'
    assert [c['author'] for c in data['comments']]==['김민수','이서연']
    assert client.get('/api/mails').json()['items']==[]


def test_card_classifications_are_saved_together(client):
    existing = client.post('/api/classifications', json={'kind':'project','name':'Launch'}).json()
    fields = [{'kind':'project','name':'#launch'}, {'kind':'tag','name':'검토'}]
    response = client.post('/api/tasks', json={'content':'자료 검토','classifications':fields + fields})
    assert response.status_code == 201
    catalog = client.get('/api/classifications').json()
    assert len(catalog['labels']) == len(catalog['assignments']) == 2
    assert existing['id'] in {row['label_id'] for row in catalog['assignments']}
    assert all(row['task_id'] == response.json()['id'] for row in catalog['assignments'])
    assert not catalog['suggestions']
    invalid = [{'kind':'tag','name':'취소 대상'}, {'kind':'project','name':' # '}]
    assert client.post('/api/tasks', json={'content':'실패','classifications':invalid}).status_code == 422
    assert client.get('/api/classifications').json() == catalog
    assert len(client.get('/api/tasks').json()['items']) == 1


def test_board_position_move_across_levels_and_persistence(client):
    def add(title, priority='P2', status='todo'):
        return client.post('/api/tasks',json=dict(content=title, priority=priority,status=status)).json()
    a,b,c=add('A'),add('B'),add('C','P1')
    other=add('D','P2','done')
    def place(t, anchor, side, priority='P2'):
        return client.put('/api/tasks/'+t['id']+'/position',json=dict(expected_version=t['version'],
            expected_position=t['board_position'],priority=priority,anchor_id=anchor['id'] if anchor else None,side=side))
    assert place(c,other,'after').status_code==409
    assert place(b,a,'before').json()['version']==b['version']
    assert place(b,a,'after').status_code==409
    moved=place(c,b,'after').json()
    assert moved['priority']=='P2' and moved['priority_result']==c['priority_result']
    assert moved['version']==c['version']+1
    initialize()
    tasks=client.get('/api/tasks').json()['items']
    assert [t['content'] for t in sorted((t for t in tasks if t['status']=='todo'),key=lambda t:t['board_position'])]==['B','C','A']
    assert place(moved,None,'after','P0').json()['board_position']==1
    changed=client.patch('/api/tasks/'+b['id'],json=dict(expected_version=b['version'],status='in_progress')).json()
    assert changed['board_position'] is None
    client.post('/api/boards',json=dict(current_id=1,name='다음'))
    assert place(other,None,'after').status_code==409


def test_board_delta_archive_search_and_lazy_comments(client):
    def snapshot(since=None):
        return client.get('/api/board-feed', params={} if since is None else {'since': since}).json()
    initial = snapshot()
    first = client.post('/api/tasks', json={'content':'정기 점검','status':'done',
        'classifications':[{'kind':'project','name':'Beta'}]}).json()
    client.post('/api/tasks', json={'content':'다음 회의'})
    both = snapshot(initial['revision'])
    assert both['delta'] and len(both['items']) == 2
    assert snapshot(both['revision'])['items'] == []
    path = '/api/tasks/'+first['id']+'/comments'
    before = client.get('/api/versions').json()
    client.post(path,json={'author':'담당자','content':'검토 중'})
    after = client.get('/api/versions').json()
    assert [k for k in before if before[k]!=after[k]] == ['board']
    update = snapshot(both['revision'])
    assert len(update['items']) == 1 and update['items'][0]['comment_count'] == 1
    assert '검토 중' not in str(update)
    assert client.get(path).json()['items'][0]['content']=='검토 중'
    client.post('/api/boards',json={'name':'다음 보드','current_id':1})
    delta = snapshot(update['revision'])
    assert delta['removed']==[first['id']] and delta['archive_count']==1
    assert len(snapshot()['items'])==1
    archived = client.get('/api/backlog?q=beta&board_id=1').json()
    assert archived['counts']=={'1':1} and archived['items'][0]['comment_count']==1
    assert client.get('/api/backlog?q=missing').json()['items']==[]
    client.patch('/api/tasks/'+first['id'],json={'status':'todo','expected_version':first['version'],'target_board_id':2})
    assert snapshot(delta['revision'])['items'][0]['id']==first['id']


def test_demo_batches_are_repeatable_and_label_only_seeded_cards(client):
    assert len(client.get('/api/demo/samples').json()) == 25
    def batch(count, key):
        return client.post('/api/demo/seed', params={'count':count},headers={'Idempotency-Key':key})
    assert batch(501,'invalid').status_code==422
    assert batch(0,'invalid').status_code==422
    result=batch(3,'one')
    assert result.status_code==202 and result.json()=={'first':1,'last':3,'queued':3}
    assert batch(3,'one').json()==result.json()
    assert batch(4,'one').status_code==409
    assert batch(1,'two').json()['first']==4
    assert len(client.get('/api/mails').json()['items'])==4
    drain()
    cards=client.get('/api/board-feed').json()['items']
    assert len(cards)==5 and {c['priority'] for c in cards}=={'P0','P1','P2','P3'}
    catalog=client.get('/api/classifications').json()
    assert len(catalog['assignments'])==10
    assert {l['kind'] for l in catalog['labels']}=={'project','tag'}


def test_progress_time_and_filtered_archive_stats(client, monkeypatch):
    from back import main, service
    def stamp(hour):
        return f'2026-04-20T{hour:02d}:00:00Z'

    monkeypatch.setattr(main, 'now', lambda: stamp(8))
    task = client.post('/api/tasks', json={'content': '시간 확인', 'due_at': stamp(16)}).json()
    path = '/api/tasks/' + task['id']
    for hour, status in [(9, 'waiting'), (10, 'in_progress'), (11, 'waiting'), (12, 'in_progress'),
                         (14, 'done'), (15, 'in_progress'), (17, 'done')]:
        monkeypatch.setattr(service, 'now', lambda: stamp(hour))
        task = client.patch(path, json={'expected_version': task['version'], 'status': status}).json()
        assert task['started_at'] == (None if hour == 9 else stamp(10))
        if hour == 15:
            info = client.get(path + '/history').json()['timing']
            assert info['progress_since'] == stamp(15) and info['work_seconds'] == 10800
            assert info['elapsed_seconds'] is None
    assert client.get(path + '/history').json()['timing'] == {
        'first_progress_at': stamp(10), 'progress_since': None,
        'work_seconds': 18000, 'elapsed_seconds': 32400}
    client.post('/api/tasks', json={'content': '즉시 완료', 'status': 'done', 'due_at': stamp(18)})
    for title, due, steps in [('기한 미정', None, ['done']), ('시작 초기화', stamp(18), ['todo', 'done'])]:
        other = client.post('/api/tasks', json={'content': title, 'status': 'in_progress', 'due_at': due}).json()
        for status in steps:
            other = client.patch('/api/tasks/' + other['id'], json={
                'expected_version': other['version'], 'status': status}).json()
        assert other['status'] == 'done'
    client.post('/api/boards', json={'name': '다음', 'current_id': 1})
    stats = client.get('/api/backlog?stats=true&limit=1&board_id=1').json()['stats']
    assert stats.pop('priorities') == {'P0': 0, 'P1': 0, 'P2': 4, 'P3': 0}
    assert stats.pop('missing') == {'started_at': 2, 'completed_at': 0, 'due_at': 1, 'history': 0}
    assert stats == {'tracked': 1, 'total_seconds': 18000, 'avg_work': 18000,
                     'avg_elapsed': 32400, 'deadlines': 1, 'on_time': 0}
    assert client.get('/api/backlog?stats=true&q=시간').json()['stats']['avg_elapsed'] == 32400
    for query in ['즉시', '기한 미정', '시작 초기화']:
        result = client.get('/api/backlog', params={'stats': True, 'q': query}).json()
        assert len(result['items']) == 1
        assert result['stats'].pop('priorities')['P2'] == 1
        missing = result['stats'].pop('missing')
        assert missing['due_at' if query == '기한 미정' else 'started_at'] == 1
        assert result['stats'] == {'tracked': 0, 'total_seconds': None, 'avg_work': None,
                                   'avg_elapsed': None, 'deadlines': 0, 'on_time': 0}


def test_waiting_migration_and_direct_completion(client):
    cards = []
    for steps in [('waiting',), ('waiting', 'in_progress'), ('done',)]:
        card = client.post('/api/tasks', json={'content': '시각 확인'}).json()
        for status in steps:
            card = client.patch('/api/tasks/' + card['id'], json={
                'expected_version': card['version'], 'status': status}).json()
        cards.append(card)
    with connection(True) as db:
        db.execute('DELETE FROM schema_version WHERE version=15')
        db.execute("UPDATE tasks SET started_at=created_at WHERE status IN ('waiting','in_progress')")
    initialize()
    restored = {t['id']: t for t in client.get('/api/tasks').json()['items']}
    for card in cards:
        saved = restored[card['id']]
        for field in ('created_at', 'started_at', 'completed_at'):
            assert saved[field] == card[field]
    assert cards[2]['completed_at'] and cards[2]['started_at'] is None


def test_todo_resets_start_but_keeps_prior_work(client, monkeypatch):
    from back import main, service
    def stamp(hour):
        return f'2026-05-01T{hour:02d}:00:00Z'

    monkeypatch.setattr(main, 'now', lambda: stamp(8))
    card = client.post('/api/tasks', json={'content': '재시작', 'status': 'in_progress'}).json()
    path = '/api/tasks/' + card['id']
    for hour, status in [(9, 'todo'), (10, 'waiting'), (11, 'in_progress'), (12, 'done'), (13, 'todo')]:
        monkeypatch.setattr(service, 'now', lambda: stamp(hour))
        card = client.patch(path, json={'expected_version': card['version'], 'status': status}).json()
        assert card['created_at'] == stamp(8)
        assert card['started_at'] == (stamp(11) if hour in (11, 12) else None)
        assert card['completed_at'] == (stamp(12) if hour == 12 else None)
    info = client.get(path + '/history').json()['timing']
    assert info['work_seconds'] == 7200 and info['progress_since'] is None
    with connection(True) as db:
        db.execute('DELETE FROM schema_version WHERE version=15')
        db.execute('UPDATE tasks SET started_at=created_at')
    initialize()
    assert client.get('/api/tasks').json()['items'][0]['started_at'] is None


def test_comment_edit_delete_and_card_scope(client):
    def create():
        return client.post('/api/tasks', json={'content': '댓글 테스트'}).json()
    card, other = create(), create()
    path = '/api/tasks/' + card['id'] + '/comments'
    comment = client.post(path, json={'content': ' 처음 '}).json()
    assert comment['author'] == '나'
    url = path + '/' + comment['id']
    wrong = '/api/tasks/' + other['id'] + '/comments/' + comment['id']
    assert client.patch(wrong, json={'content': '변경'}).status_code == 404
    assert client.delete(wrong).status_code == 404
    assert client.patch(url, json={'content': ' '}).status_code == 422
    assert client.patch(url, json={'author': '다른 이름', 'content': '변경'}).status_code == 422
    feed = client.get('/api/board-feed').json()
    saved = client.patch(url, json={'content': '변경\n확인'}).json()
    assert saved['content'] == '변경\n확인' and saved['edited_at']
    assert saved['author'] == comment['author'] and saved['created_at'] == comment['created_at']
    assert client.get(path).json()['items'] == [saved]
    delta = client.get('/api/board-feed', params={'since': feed['revision']}).json()
    assert delta['items'][0]['comment_count'] == 1
    assert client.delete(url).status_code == 200
    assert client.get(path).json()['items'] == []
    delta = client.get('/api/board-feed', params={'since': delta['revision']}).json()
    assert delta['items'][0]['comment_count'] == 0
    assert delta['items'][0]['version'] == card['version']


def test_task_edit_saves_labels_and_fields_atomically(client):
    card = client.post('/api/tasks', json={'content': '기존', 'classifications': [
        {'kind': 'project', 'name': '이전'}]}).json()
    path = '/api/tasks/' + card['id']
    old = client.get('/api/classifications').json()['assignments'][0]['label_id']
    body = {'expected_version': card['version'], 'content': '수정',
            'label_changes': {'remove': [old], 'add': [{'kind': 'tag', 'name': '회의'}]}}
    assert client.patch(path,json={**body,'priority':'P0'}).status_code == 422
    assert client.get('/api/classifications').json()['assignments'][0]['label_id'] == old
    assert client.patch(path,json=body).json()['content'] == '수정'
    catalog = client.get('/api/classifications').json()
    assert len(catalog['assignments']) == 1
    assert catalog['assignments'][0]['label_id'] != old
    assert {l['name'] for l in catalog['labels']} == {'이전','회의'}


def input_notices(client):
    return [n for n in client.get('/api/notifications').json()['items']
            if n['type'] == 'reply.input_required']


def test_pending_questions_survive_board_moves_and_restart(client, mail):
    ingest(client, mail)
    drain()
    wf = client.get('/api/reply-workflows').json()['items'][0]
    notice, = input_notices(client)
    card = client.get('/api/tasks').json()['items'][0]
    changes = [{'status': s} for s in ('in_progress', 'waiting', 'todo')]
    changes.append({'priority': 'P0', 'override_reason': '긴급'})
    for change in changes:
        card = client.patch('/api/tasks/' + card['id'], json={
            'expected_version': card['version'], **change}).json()
        drain()
        assert input_notices(client) == [notice]
    with TestClient(app) as restarted:
        drain()
        assert input_notices(restarted) == [notice]
        assert restarted.get('/api/reply-workflows').json()['items'][0]['version'] == wf['version']
        with connection() as db:
            assert db.execute("SELECT COUNT(*) FROM jobs WHERE kind='plan'").fetchone()[0] == 1


def test_question_notice_preserves_read_state_replaces_changes_and_retires_on_answer(client, mail):
    ingest(client, mail)
    drain()
    initial, = input_notices(client)
    client.patch('/api/notifications/' + str(initial['id']))
    card = client.get('/api/tasks').json()['items'][0]
    path = '/api/tasks/' + card['id']
    card = client.patch(path, json={'expected_version': card['version'], 'description': '내부 메모'}).json()
    drain()
    same, = input_notices(client)
    assert same['id'] == initial['id'] and same['read_at']
    client.delete('/api/notifications/read')
    card = client.patch(path, json={'expected_version': card['version'], 'description': '메모 추가'}).json()
    drain()
    assert input_notices(client) == []
    card = client.patch(path, json={'expected_version': card['version'], 'content': '회의실 정보를 알려주세요.'}).json()
    drain()
    changed, = input_notices(client)
    assert changed['id'] > initial['id'] and not changed['read_at']
    client.patch(path, json={'expected_version':card['version'], 'content':'다른 일정을 알려주세요.'})
    drain()
    replacement, = input_notices(client)
    assert replacement['id'] > changed['id'] and not replacement['read_at']
    wf = client.get('/api/reply-workflows').json()['items'][0]
    url = '/api/reply-workflows/' + wf['id'] + '/answers'
    for index, q in enumerate(wf['questions']):
        wf = client.put(url, json={'expected_version': wf['version'], 'answers': [
            {'question_id': q['question_id'], 'value': '확인 완료'}]}).json()
        if index == 0:
            assert input_notices(client) == [replacement]
    assert wf['status'] == 'generating'
    assert input_notices(client) == []
    drain()
    assert input_notices(client) == []


def test_legacy_input_notices_keep_latest_per_workflow_and_cancel(client, mail):
    from back.db import notify
    mid = ingest(client, mail)
    ingest(client, {**mail, 'external_mail_id': 'same-subject'})
    drain()
    wf = next(w for w in client.get('/api/reply-workflows').json()['items'] if w['mail_id'] == mid)
    wid = wf['id']
    with connection(True) as db:
        db.execute('DROP TRIGGER retire_reply_input')
        db.execute('DELETE FROM schema_version WHERE version=17')
        db.execute("UPDATE notifications SET event_key='old:'||id WHERE type='reply.input_required'")
        notify(db, 'reply.input_required', mid, f'reply:{wid}:2:input', workflow_id=wid)
        db.execute("UPDATE notifications SET read_at='seen' WHERE event_key=?", (f'reply:{wid}:2:input',))
        notify(db, 'reply.input_required', mid, 'old:gone', workflow_id='gone')
    initialize()
    initialize()
    notices = input_notices(client)
    assert len(notices) == 2
    assert next(n for n in notices if n['mail_id'] == mid)['read_at'] == 'seen'
    assert client.post('/api/reply-workflows/'+wid+'/cancel', json={'expected_version':wf['version']}).status_code == 200
    remaining, = input_notices(client)
    assert remaining['mail_id'] != mid
