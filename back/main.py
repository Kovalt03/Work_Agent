import asyncio
import json
import secrets
import sqlite3
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from fastapi import Query, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from . import config, service, push, classification, board_feed, demo
from .db import connection, dump, enqueue, history, initialize, now, uid
from .models import BoardPosition, NewCard, CardComment, CommentText, ReplyLinks, ReplyResolution, BoardDetails, BoardSchedule, BoardCreate, ClassificationAssignment, ClassificationReview, ClassificationBatch, Mail, TaskPatch, TaskNote, AnswerRequest, DraftPatch, Approval, Version
from .worker import run_worker


@asynccontextmanager
async def lifespan(app):
    initialize()
    worker = asyncio.create_task(run_worker()) if config.WORKER_ENABLED else None
    push_worker = asyncio.create_task(push.run()) if config.WORKER_ENABLED else None
    yield
    if push_worker:
        push_worker.cancel()
        with suppress(asyncio.CancelledError):
            await push_worker
    if worker:
        worker.cancel()
        with suppress(asyncio.CancelledError):
            await worker


app = FastAPI(title="O'Navi Backend", version='0.2.0', lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['127.0.0.1', 'localhost', 'testserver'])


@app.middleware('http')
async def local_security(request: Request, call_next):
    origin = request.headers.get('origin')
    if origin and origin not in ('http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:8000', 'http://localhost:8000'):
        return JSONResponse({'error': {'code': 'ORIGIN_REJECTED', 'message': '허용되지 않은 출처입니다.'}}, 403)
    if request.method in ('POST', 'PUT', 'PATCH', 'DELETE'):
        # Consume at most 2 MiB even for chunked requests.
        total = bytearray()
        async for chunk in request.stream():
            total.extend(chunk)
            if len(total) > 2 * 1024 * 1024:
                return JSONResponse({'error': {'code': 'TOO_LARGE', 'message': '입력 크기를 초과했습니다.'}}, 413)
        request._body = bytes(total)
    return await call_next(request)


@app.exception_handler(HTTPException)
async def http_error(request, exc):
    detail = exc.detail if isinstance(exc.detail, dict) else {'code': 'ERROR', 'message': str(exc.detail)}
    return JSONResponse({'error': detail}, status_code=exc.status_code)


@app.exception_handler(sqlite3.OperationalError)
async def db_error(request, exc):
    return JSONResponse({'error': {'code': 'DB_UNAVAILABLE', 'message': '저장소가 사용 중입니다. 다시 시도해 주세요.'}}, 503)


@app.get('/health/ready')
def health():
    with connection() as db:
        db.execute('SELECT 1 FROM schema_version').fetchone()
    return {'status': 'ok', 'mode': 'local', 'delivery': 'mock'}


@app.post('/internal/mail-ingest')
def mail_ingest(mail: Mail, authorization: str = Header(default='')):
    if not secrets.compare_digest(authorization, f'Bearer {config.INGEST_TOKEN}'):
        service.fail(401, 'UNAUTHORIZED', '내부 서비스 토큰이 필요합니다.')
    data, status = service.ingest(mail)
    return JSONResponse(data, status_code=status)


@app.post('/api/demo/ingest')
def demo_ingest(mail: Mail):
    data, status = service.ingest(mail)
    return JSONResponse(data, status_code=status)


@app.get('/api/demo/samples')
def samples():
    return demo.samples()


@app.post('/api/demo/seed', status_code=202)
def seed_mails(count: int = Query(ge=1, le=500), idempotency_key: str = Header()):
    return demo.seed(count, idempotency_key)


@app.get('/api/mails')
def mails():
    with connection() as db:
        result = []
        for m in db.execute('SELECT * FROM mails ORDER BY created_at DESC').fetchall():
            result.append({**json.loads(m['payload']), 'id': m['id'], 'analysis_status': m['status'], 'created_at': m['created_at']})
        return {'items': result}


@app.get('/api/mails/{mid}')
def mail_detail(mid: str):
    with connection() as db:
        m = service.row(db, 'mails', mid)
        runs = [dict(r) for r in db.execute('SELECT * FROM analysis_runs WHERE mail_id=? ORDER BY created_at DESC', (mid,)).fetchall()]
        for r in runs:
            r['result'] = json.loads(r['result']) if r['result'] else None
        return {**json.loads(m['payload']), 'id': mid, 'analysis_status': m['status'], 'analyses': runs}


@app.post('/api/mails/{mid}/analyses', status_code=202)
def reanalyze(mid: str, idempotency_key: str = Header(default='')):
    with connection(True) as db:
        prior = service.idem_get(db, f'analyze:{mid}', idempotency_key, {})
        if prior:
            return prior
        service.row(db, 'mails', mid)
        if db.execute("SELECT 1 FROM jobs WHERE kind='analyze' AND entity_id=? AND status IN ('queued','running')", (mid,)).fetchone():
            service.fail(409, 'ANALYSIS_ALREADY_RUNNING', '이미 분석 중입니다.')
        jid = enqueue(db, 'analyze', mid, {'reference_time': now()})
        db.execute("UPDATE mails SET status='queued' WHERE id=?", (mid,))
        response = {'job_id': jid, 'status': 'queued'}
        service.idem_put(db, f'analyze:{mid}', idempotency_key, {}, response)
        return response


@app.post('/api/tasks', status_code=201)
def add_card(body: NewCard):
    title = body.content.strip()
    if not title:
        service.fail(422, 'EMPTY_TITLE', '업무 제목을 입력하세요.')
    with connection(True) as db:
        tid, stamp = uid(), now()
        extraction = {'content':title, 'evidence':[]}
        db.execute("""INSERT INTO tasks(id,item_index,content,description,priority,status,due_at,needs_review,
            extraction,priority_result,created_at,updated_at,viewed_at,started_at,completed_at)
            VALUES(?,0,?,?,?,?,?,0,?,?,?,?,?,?,?)""",
            (tid,title,body.description.strip(),body.priority,body.status,body.model_dump(mode='json')['due_at'],
             dump(extraction),dump({'quick_win':False}),stamp,stamp,stamp,
             stamp if body.status=='in_progress' else None,stamp if body.status=='done' else None))
        for label in body.classifications:
            classification.assign(db, tid, label.kind, label.name)
        classification.propose(db,tid,extraction,{})
        if body.due_at:
            service.notify_deadlines(db, tid)
        return service.task_data(service.row(db,'tasks',tid))


@app.post('/api/tasks/{tid}/comments', status_code=201)
def add_comment(tid: str, body: CardComment):
    if not body.content.strip() or not body.author.strip():
        service.fail(422, 'EMPTY_COMMENT', '표시 이름과 댓글을 입력하세요.')
    with connection(True) as db:
        task = service.row(db, 'tasks', tid)
        if task['merged_into']:
            service.fail(409, 'MERGED_TASK', '대표 업무에 댓글을 작성하세요.')
        comment = dict(id=uid(),task_id=tid,author=body.author.strip(),content=body.content.strip(),created_at=now())
        db.execute('INSERT INTO task_comments(id,task_id,author,content,created_at) VALUES(:id,:task_id,:author,:content,:created_at)',comment)
        return comment


@app.patch('/api/tasks/{tid}/comments/{cid}')
def edit_comment(tid: str, cid: str, body: CommentText):
    with connection(True) as db:
        comment = db.execute('SELECT * FROM task_comments WHERE task_id=? AND id=?', (tid, cid)).fetchone()
        if not comment:
            service.fail(404, 'COMMENT_NOT_FOUND', '댓글을 찾을 수 없습니다.')
        if comment['content'] != body.content:
            db.execute('UPDATE task_comments SET content=?,edited_at=? WHERE id=?',
                       (body.content, now(), cid))
        return service.row(db, 'task_comments', cid)


@app.delete('/api/tasks/{tid}/comments/{cid}')
def delete_comment(tid: str, cid: str):
    with connection(True) as db:
        if not db.execute('DELETE FROM task_comments WHERE task_id=? AND id=?', (tid, cid)).rowcount:
            service.fail(404, 'COMMENT_NOT_FOUND', '댓글을 찾을 수 없습니다.')
        return {'removed': True}


@app.get('/api/versions')
def versions():
    return board_feed.versions()


@app.get('/api/board-feed')
def current_cards(since: int | None = None):
    return board_feed.active(since)


@app.get('/api/backlog')
def archive_cards(q: str = '', board_id: int | None = None, order: str = 'recent', stats: bool = False,
                  limit: int = Query(50, ge=1), offset: int = Query(0, ge=0)):
    return board_feed.archive(q, board_id, order, limit, offset, stats)


@app.get('/api/tasks/{tid}/comments')
def comments(tid: str):
    with connection() as db:
        service.row(db, 'tasks', tid)
        return {'items': [dict(c) for c in db.execute(
            'SELECT * FROM task_comments WHERE task_id=? ORDER BY created_at', (tid,))]}


@app.get('/api/tasks')
def tasks():
    with connection() as db:
        db.execute('BEGIN')
        return {
            'comments': [dict(c) for c in db.execute('SELECT * FROM task_comments ORDER BY created_at')],
            'boards': [dict(b) for b in db.execute('SELECT * FROM boards ORDER BY id DESC')],
            'items': [service.task_data(t) for t in db.execute('SELECT * FROM tasks ORDER BY priority,created_at')],
        }


@app.post('/api/boards', status_code=201)
def create_board(body: BoardCreate):
    dates = body.model_dump(mode='json')
    with connection(True) as db:
        current = db.execute('SELECT id FROM boards WHERE closed_at IS NULL').fetchone()[0]
        if current != body.current_id:
            service.fail(409, 'BOARD_CHANGED', '다른 보드가 생성되었습니다. 새로고침 후 다시 시도하세요.')
        db.execute("""UPDATE tasks SET archived_board_id=?
            WHERE status='done' AND archived_board_id IS NULL AND merged_into IS NULL""", (current,))
        timestamp = now()
        db.execute('UPDATE boards SET closed_at=? WHERE id=?', (timestamp, current))
        board = db.execute('INSERT INTO boards(name,description,created_at,start_date,end_date) VALUES(?,?,?,?,?)',
                           (body.name, body.description.strip(), timestamp, dates['start_date'], dates['end_date']))
        return dict(db.execute('SELECT * FROM boards WHERE id=?', (board.lastrowid,)).fetchone())


@app.patch('/api/boards/{board_id}')
def edit_board(board_id: int, body: BoardDetails):
    fields = body.model_dump(mode='json')
    with connection(True) as db:
        updated = db.execute('''UPDATE boards SET name=?, description=?, start_date=?, end_date=?
                                WHERE id=? AND closed_at IS NULL''',
                             (body.name, body.description.strip(), fields['start_date'], fields['end_date'], board_id))
        if not updated.rowcount:
            service.fail(409, 'BOARD_CLOSED', '종료된 보드는 수정할 수 없습니다.')
        return dict(db.execute('SELECT * FROM boards WHERE id=?', (board_id,)).fetchone())


@app.patch('/api/boards/{board_id}/schedule')
def update_schedule(board_id: int, body: BoardSchedule):
    dates = body.model_dump(mode='json')
    with connection(True) as db:
        updated = db.execute('UPDATE boards SET start_date=?,end_date=? WHERE id=? AND closed_at IS NULL',
                             (dates['start_date'], dates['end_date'], board_id))
        if not updated.rowcount:
            service.fail(409, 'BOARD_CLOSED', '종료된 보드의 일정은 수정할 수 없습니다.')
        return dict(db.execute('SELECT * FROM boards WHERE id=?', (board_id,)).fetchone())



@app.get('/api/classifications')
def classifications():
    return classification.catalog()


@app.post('/api/classifications')
def create_classification(request: ClassificationAssignment):
    with connection(True) as db:
        label = classification.create_label(db, request.kind, request.name)
        if request.kind == 'tag':
            classification.migrate_suggestions(db)
        return label


@app.post('/api/tasks/{tid}/classifications/batch')
def assign_classifications(tid: str, request: ClassificationBatch):
    with connection(True) as db:
        labels = [service.row(db, 'classification_labels', lid) for lid in request.label_ids]
        for label in labels:
            classification.assign(db, tid, label['kind'], label['name'])
        return {'assigned': len(labels)}


@app.post('/api/tasks/{tid}/classifications')
def assign_classification(tid: str, request: ClassificationAssignment):
    with connection(True) as db:
        return classification.assign(db,tid,request.kind,request.name)


@app.delete('/api/tasks/{tid}/classifications/{label_id}')
def remove_classification(tid: str, label_id: str):
    with connection(True) as db:
        task = service.row(db, 'tasks', tid)
        if task['merged_into']: service.fail(409, 'MERGED_TASK', '대표 업무에서 변경해 주세요.')
        db.execute('DELETE FROM task_classifications WHERE task_id=? AND label_id=?',(tid,label_id))
    return {'removed':True}


@app.post('/api/classification-suggestions/{sid}/review')
def review_classification(sid: str, request: ClassificationReview):
    return classification.review(sid,request)


@app.put('/api/tasks/{tid}/viewed')
def mark_task_viewed(tid: str):
    with connection(True) as db:
        db.execute('UPDATE tasks SET viewed_at=? WHERE id=? AND viewed_at IS NULL', (now(), tid))
        task = service.row(db, 'tasks', tid)
        db.execute("""UPDATE notifications SET read_at=? WHERE read_at IS NULL AND deleted_at IS NULL AND
            (event_key=? OR (type='analysis.completed' AND mail_id=? AND NOT EXISTS
              (SELECT 1 FROM tasks WHERE mail_id=? AND viewed_at IS NULL AND merged_into IS NULL
                AND archived_board_id IS NULL AND status NOT IN ('done','cancelled'))))""",
            (now(),f"due:{tid}:{task['due_at']}",task['mail_id'],task['mail_id']))
        return {'viewed_at': task['viewed_at']}


@app.put('/api/tasks/{tid}/position')
def position_task(tid: str, placement: BoardPosition):
    return service.place_task(tid, placement)


@app.patch('/api/tasks/{tid}')
def task_update(tid: str, patch: TaskPatch):
    return service.update_task(tid, patch)


@app.get('/api/tasks/{tid}/history')
def task_history(tid: str):
    with connection() as db:
        task = service.row(db, 'tasks', tid)
        primary = task['merged_into'] or tid
        members = [r['id'] for r in db.execute('SELECT id FROM tasks WHERE id=? OR merged_into=?', (primary,primary))]
        placeholders = ','.join('?' for _ in members)

        changes = [{**dict(r), 'kind': 'change', 'before': json.loads(r['before_json']),
                    'after': json.loads(r['after_json'])}
                   for r in db.execute(f'SELECT * FROM task_changes WHERE task_id IN ({placeholders})', members)]
        notes = [{**dict(r), 'kind': 'note'} for r in
                 db.execute(f'SELECT * FROM task_notes WHERE task_id IN ({placeholders})', members)]
        from .work_time import timing
        events = [{'previous': c['before']['status'], 'following': c['after']['status'],
                   'stamp': c['after'].get('updated_at') or c['created_at']}
                  for c in sorted(changes, key=lambda c: (c['created_at'], c['after'].get('version', 0)))
                  if c['task_id'] == tid and c['before']['status'] != c['after']['status']]
        return {'timing': timing(task, events), 'items': sorted(changes + notes, key=lambda r: (r['created_at'], r['id']), reverse=True)}


@app.post('/api/tasks/{tid}/notes', status_code=201)
def task_note(tid: str, request: TaskNote):
    with connection(True) as db:
        task = service.row(db, 'tasks', tid)
        if task['merged_into']: service.fail(409, 'MERGED_TASK', '대표 업무에서 변경해 주세요.')
        note = {'id': uid(), 'task_id': tid, 'content': request.content, 'created_at': now()}
        db.execute('INSERT INTO task_notes VALUES(?,?,?,?)', tuple(note.values()))
        return {**note, 'kind': 'note'}


@app.post('/api/mails/{mid}/reply')
def start_reply(mid: str):
    with connection(True) as db:
        mail = service.row(db, 'mails', mid)
        active = db.execute("""SELECT * FROM workflows WHERE mail_id=?
            AND status NOT IN ('sent','cancelled')""", (mid,)).fetchone()
        if active:
            return service.workflow_data(db, active)
        if mail['status'] in ('queued', 'running'):
            service.fail(409, 'ANALYSIS_PENDING', '메일 분석이 끝난 후 다시 시도하세요.')
        wid = uid()
        question = {'question_id':'manual-reply', 'task_ids':[], 'required':True,
                    'prompt':'어떤 내용을 답장할까요?', 'answer_type':'text', 'options':[],
                    'reason':'직접 등록한 답장은 관련 업무 상태를 변경하지 않습니다.'}
        db.execute("""INSERT INTO workflows(id,mail_id,status,questions,created_at,updated_at)
            VALUES(?,?,'waiting_user',?,?,?)""", (wid, mid, dump([question]), now(), now()))
        history(db, wid, 'manual_reply', {'mail_id':mid})
        return service.workflow_data(db, service.row(db, 'workflows', wid))


@app.get('/api/reply-workflows')
def workflows():
    with connection() as db:
        return {'items': [service.workflow_data(db, w) for w in db.execute('SELECT * FROM workflows ORDER BY created_at DESC').fetchall()],
                'archived_cards': board_feed.reply_references(db)}


@app.get('/api/reply-workflows/{wid}')
def workflow(wid: str):
    with connection() as db:
        return service.workflow_data(db, service.row(db, 'workflows', wid))


@app.put('/api/reply-workflows/{wid}/answers')
def answers(wid: str, request: AnswerRequest):
    return service.save_answers(wid, request)


@app.post('/api/reply-workflows/{wid}/generate', status_code=202)
def generate(wid: str, request: Version):
    with connection(True) as db:
        wf = service.row(db, 'workflows', wid)
        service.check_version(wf['version'], request.expected_version)
        if wf['status'] == 'merge_review':
            version = wf['version'] + 1
            db.execute("UPDATE workflows SET status='planning',version=?,updated_at=? WHERE id=?", (version,now(),wid))
            enqueue(db, 'plan', wid, {'input_version': version})
            return service.workflow_data(db, service.row(db, 'workflows', wid))
        if wf['status'] not in ('draft_ready', 'generation_failed'):
            service.fail(409, 'NOT_READY', '현재 상태에서는 재생성할 수 없습니다.')
        version = wf['version'] + 1
        if wf['status'] == 'draft_ready' or db.execute(
                "SELECT 1 FROM workflow_history WHERE workflow_id=? AND kind='manual_reply'", (wid,)).fetchone():
            db.execute("UPDATE workflows SET status='generating',version=?,error=NULL WHERE id=?", (version,wid))
            enqueue(db, 'draft', wid, {'input_version': version})
            return {'status':'generating'}
        db.execute("UPDATE workflows SET status='planning',version=?,error=NULL WHERE id=?", (version, wid))
        enqueue(db, 'plan', wid, {'input_version': version})
        return {'status': 'planning'}


@app.post('/api/reply-workflows/{wid}/cancel')
def cancel(wid: str, request: Version):
    with connection(True) as db:
        wf = service.row(db, 'workflows', wid)
        service.check_version(wf['version'], request.expected_version)
        if wf['status'] in ('queued_send', 'sending', 'sent', 'send_unknown'):
            service.fail(409, 'NOT_CANCELLABLE', '발송 요청된 초안은 취소할 수 없습니다.')
        db.execute("UPDATE workflows SET status='cancelled',version=version+1 WHERE id=?", (wid,))
        history(db, wid, 'cancelled', {'actor': 'local-user'})
        return {'status': 'cancelled'}


@app.patch('/api/reply-drafts/{did}')
def draft_edit(did: str, patch: DraftPatch):
    return service.edit_draft(did, patch)


@app.post('/api/reply-drafts/{did}/approve-and-send', status_code=202)
def approve(did: str, request: Approval, idempotency_key: str = Header(default='')):
    return service.approve(did, request, idempotency_key)


@app.put('/api/reply-workflows/{wid}/tasks')
def link_tasks(wid: str, body: ReplyLinks):
    with connection(True) as db:
        wf = service.row(db, 'workflows', wid)
        service.check_version(wf['version'], body.expected_version)
        if wf['status'] != 'draft_ready':
            service.fail(409, 'NOT_READY', '초안 준비가 완료된 후 연결할 수 있습니다.')
        ids = list(dict.fromkeys(body.task_ids))
        for tid in ids:
            task = service.row(db, 'tasks', tid)
            if task['merged_into'] or task['status'] in ('done','cancelled'):
                service.fail(409, 'TASK_CHANGED', '진행 가능한 업무만 연결할 수 있습니다.')
        db.execute("""INSERT INTO reply_task_links(workflow_id,task_ids) VALUES(?,?)
                      ON CONFLICT(workflow_id) DO UPDATE SET task_ids=excluded.task_ids""", (wid,dump(ids)))
        db.execute('UPDATE workflows SET version=version+1,updated_at=? WHERE id=?', (now(),wid))
        history(db, wid, 'linked_tasks', ids)
        return service.workflow_data(db, service.row(db, 'workflows', wid))


@app.get('/api/deliveries')
def deliveries():
    with connection() as db:
        items = []
        for d in db.execute("""SELECT d.*, l.task_ids, l.resolved_at FROM deliveries d
                               LEFT JOIN reply_task_links l ON l.workflow_id=d.workflow_id
                               ORDER BY d.created_at DESC"""):
            item = dict(d)
            item['snapshot'] = json.loads(d['snapshot'])
            ids = item.pop('task_ids')
            item['linked_task_ids'] = json.loads(ids) if ids else list(item['snapshot'].get('completion_actions', {}))
            item['completion_pending'] = bool(ids and d['status']=='sent' and item['linked_task_ids'] and not d['resolved_at'])
            items.append(item)
        return {'items': items}


@app.post('/api/deliveries/{did}/resolve')
def resolve_delivery(did: str, body: ReplyResolution):
    with connection(True) as db:
        delivery = service.row(db, 'deliveries', did)
        wid = delivery['workflow_id']
        links = db.execute('SELECT * FROM reply_task_links WHERE workflow_id=?', (wid,)).fetchone()
        if delivery['status'] != 'sent' or not links or links['resolved_at']:
            service.fail(409, 'NOT_PENDING', '발송 완료 후 한 번만 처리할 수 있습니다.')
        if not set(body.complete).issubset(json.loads(links['task_ids'])):
            service.fail(422, 'NOT_LINKED', '이 답장과 연결된 업무만 완료할 수 있습니다.')
        for tid, version in body.complete.items():
            task = service.row(db, 'tasks', tid)
            if task['status'] in ('done','cancelled') or task['archived_board_id']:
                service.fail(409, 'TASK_CHANGED', '업무 상태가 변경되었습니다. 다시 확인해 주세요.')
            service.apply_task_change(db, tid, TaskPatch(expected_version=version, status='done',
                                      override_reason='답장 발송 후 사용자 완료 확인'))
        db.execute('UPDATE reply_task_links SET resolved_at=? WHERE workflow_id=?', (now(),wid))
        history(db, wid, 'reply_completion', body.complete)
        return {'completed':list(body.complete)}


@app.get('/api/notifications')
def notifications():
    with connection() as db:
        db.execute('BEGIN')
        rows = db.execute("""SELECT * FROM notifications WHERE deleted_at IS NULL
            ORDER BY read_at IS NOT NULL, id DESC LIMIT 100""").fetchall()
        unread_mail = {r['mail_id']:r['id'] for r in db.execute("""SELECT id,mail_id FROM notifications
            WHERE type='mail.received' AND deleted_at IS NULL AND read_at IS NULL""")}
        return {'items': [{**dict(n), 'payload': json.loads(n['payload'])} for n in rows],
                'unread_mail': unread_mail,
                'unread_count': db.execute('SELECT COUNT(*) FROM notifications WHERE read_at IS NULL AND deleted_at IS NULL').fetchone()[0]}


@app.post('/api/notifications/read-all')
def read_all_notifications():
    with connection(True) as db:
        count = db.execute('UPDATE notifications SET read_at=? WHERE read_at IS NULL AND deleted_at IS NULL', (now(),)).rowcount
    return {'updated': count}


@app.delete('/api/notifications/read')
def delete_read_notifications():
    with connection(True) as db:
        count = db.execute('UPDATE notifications SET deleted_at=? WHERE read_at IS NOT NULL AND deleted_at IS NULL', (now(),)).rowcount
    return {'deleted': count}


@app.get('/api/push/key')
def push_key():
    return {'public_key': push.keys()['public']}


@app.post('/api/push/subscriptions')
def subscribe(subscription: dict):
    try:
        value = push.validate_subscription(subscription)
    except (ValueError, TypeError, AttributeError):
        service.fail(422, 'INVALID_SUBSCRIPTION', '올바른 브라우저 푸시 구독이 필요합니다.')
    push.keys()
    with connection(True) as db:
        cursor = db.execute('SELECT COALESCE(MAX(id),0) FROM notifications').fetchone()[0]
        db.execute('INSERT INTO push_subscriptions(endpoint,subscription,cursor) VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET subscription=excluded.subscription',
                   (value['endpoint'], dump(value), cursor))
    return {'subscribed': True}


@app.delete('/api/push/subscriptions')
def unsubscribe(subscription: dict):
    with connection(True) as db:
        db.execute('DELETE FROM push_subscriptions WHERE endpoint=?', (subscription.get('endpoint', ''),))
    return {'subscribed': False}


@app.patch('/api/notifications/{nid}')
def read_notification(nid: int):
    with connection(True) as db:
        service.row(db, 'notifications', nid)
        db.execute('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=?', (now(), nid))
    return {'read': True}


@app.get('/api/events')
async def events(request: Request, after: int = 0):
    try:
        cursor = int(request.headers.get('last-event-id', after))
    except ValueError:
        service.fail(400, 'INVALID_CURSOR', '올바른 커서가 필요합니다.')

    async def stream():
        nonlocal cursor
        while not await request.is_disconnected():
            with connection() as db:
                rows = db.execute('SELECT * FROM notifications WHERE id>? AND deleted_at IS NULL ORDER BY id LIMIT 100', (cursor,)).fetchall()
            for r in rows:
                cursor = r['id']
                payload = {**json.loads(r['payload']), 'notification_id': str(cursor), 'type': r['type']}
                yield f'id: {cursor}\nevent: {r["type"]}\ndata: {dump(payload)}\n\n'
            if not rows:
                yield ': heartbeat\n\n'
            await asyncio.sleep(1)
    return StreamingResponse(stream(), media_type='text/event-stream', headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})
