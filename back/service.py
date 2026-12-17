import json
import secrets
from datetime import datetime
from .models import TaskPatch
from fastapi import HTTPException
from .db import connection, digest, dump, enqueue, history, notify, now, uid


def fail(status, code, message):
    raise HTTPException(status_code=status, detail={'code': code, 'message': message})


def row(db, table, id):
    # Table names are internal constants, never user input.
    result = db.execute(f'SELECT * FROM {table} WHERE id=?', (id,)).fetchone()
    if not result:
        fail(404, 'NOT_FOUND', '항목을 찾을 수 없습니다.')
    return dict(result)


def task_data(task):
    return {**dict(task), 'extraction': json.loads(task['extraction']),
            'priority_result': json.loads(task['priority_result']), 'needs_review': bool(task['needs_review'])}


def draft_data(draft):
    if not draft:
        return None
    d = dict(draft)
    d['to'] = json.loads(d.pop('recipients'))
    for key in ['cc', 'covered_task_ids', 'task_versions']:
        d[key] = json.loads(d[key])
    return d


def workflow_data(db, wf):
    w = dict(wf)
    for key in ['items', 'questions', 'answers']:
        w[key] = json.loads(w[key])
    w['current_draft'] = draft_data(db.execute('SELECT * FROM drafts WHERE id=?', (w['draft_id'],)).fetchone())
    links = db.execute('SELECT task_ids FROM reply_task_links WHERE workflow_id=?', (wf['id'],)).fetchone()
    w['linked_task_ids'] = json.loads(links['task_ids']) if links else None
    w['delivery'] = None
    delivery = db.execute('SELECT * FROM deliveries WHERE workflow_id=? ORDER BY created_at DESC LIMIT 1', (w['id'],)).fetchone()
    if delivery:
        w['delivery'] = dict(delivery)
        w['delivery']['snapshot'] = json.loads(delivery['snapshot'])
    w['subject'] = json.loads(row(db, 'mails', w['mail_id'])['payload'])['subject']
    return w


def ingest(mail):
    with connection(True) as db:
        return ingest_in_transaction(db, mail)


def ingest_in_transaction(db, mail, seed_labels=None):
    payload = mail.model_dump(mode='json')
    hash_value = digest(payload)
    existing = db.execute('SELECT * FROM mails WHERE source=? AND external_mail_id=?',
                          (payload['source'], payload['external_mail_id'])).fetchone()
    if existing:
        if existing['payload_hash'] != hash_value:
            fail(409, 'MAIL_ID_CONFLICT', '같은 외부 ID의 메일 내용이 다릅니다.')
        job = db.execute("SELECT id FROM jobs WHERE kind='analyze' AND entity_id=? ORDER BY created_at LIMIT 1", (existing['id'],)).fetchone()
        return {'mail_id': existing['id'], 'job_id': job['id'], 'duplicate': True}, 200
    mid = uid()
    db.execute('INSERT INTO mails(id,source,external_mail_id,payload,payload_hash,created_at) VALUES(?,?,?,?,?,?)',
               (mid, payload['source'], payload['external_mail_id'], dump(payload), hash_value, now()))
    job = {'reference_time': now()}
    if seed_labels:
        job['seed_labels'] = seed_labels
    jid = enqueue(db, 'analyze', mid, job)
    notify(db, 'mail.received', mid, f'mail:{mid}', subject=payload['subject'])
    return {'mail_id': mid, 'job_id': jid, 'analysis_status': 'queued', 'duplicate': False}, 202


def check_version(actual, expected):
    if actual != expected:
        fail(409, 'VERSION_CONFLICT', '다른 변경이 있습니다. 최신 내용을 다시 확인해 주세요.')


def idem_get(db, scope, key, payload):
    if not key or len(key) > 200:
        fail(422, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key가 필요합니다.')
    existing = db.execute('SELECT * FROM idempotency WHERE scope=? AND key=?', (scope, key)).fetchone()
    if existing:
        if not secrets.compare_digest(existing['payload_hash'], digest(payload)):
            fail(409, 'IDEMPOTENCY_CONFLICT', '같은 키로 다른 요청을 보낼 수 없습니다.')
        return json.loads(existing['response'])
    return None


def idem_put(db, scope, key, payload, response):
    db.execute('INSERT INTO idempotency VALUES(?,?,?,?)', (scope, key, digest(payload), dump(response)))


def create_workflow(db, mail_id):
    wid = uid()
    db.execute('INSERT INTO workflows(id,mail_id,status,created_at,updated_at) VALUES(?,?,?,?,?)',
               (wid, mail_id, 'planning', now(), now()))
    enqueue(db, 'plan', wid, {'input_version': 1})
    return wid


def task_locked(db, task_id):
    workflows = db.execute("SELECT * FROM workflows WHERE status IN ('queued_send','sending','send_unknown')").fetchall()
    return any(task_id in [item['task_id'] for item in json.loads(w['items'])] for w in workflows)


def progress_times(task, status, timestamp):
    """Apply identical timestamp rules to manual and approved-reply transitions."""
    started_at = None if status == 'todo' else task.get('started_at')
    if status == 'in_progress' and not started_at:
        started_at = timestamp
    completed_at = task.get('completed_at') if status == 'done' else None
    if status == 'done' and task['status'] != 'done':
        completed_at = timestamp
    return {'started_at': started_at, 'completed_at': completed_at}


def notify_deadlines(db, task_id=None):
    # Match the same instant regardless of the timezone in the incoming ISO date.
    stamp = now()
    rows = db.execute("""SELECT id,mail_id,due_at FROM tasks
        WHERE status IN ('todo','in_progress','waiting') AND merged_into IS NULL AND archived_board_id IS NULL
        AND due_at IS NOT NULL AND julianday(due_at)>julianday(?) AND julianday(due_at)<=julianday(?,'+3 hours')
        AND NOT EXISTS (SELECT 1 FROM notifications WHERE event_key='due:'||tasks.id||':'||tasks.due_at)"""
        + (' AND id=?' if task_id else ''), (stamp,stamp,task_id) if task_id else (stamp,stamp)).fetchall()
    for task in rows:
        notify(db, 'task.due_soon', task['mail_id'], f"due:{task['id']}:{task['due_at']}",
               task_id=task['id'], due_at=task['due_at'])


def update_task(task_id, patch):
    with connection(True) as db:
        result = apply_task_change(db, task_id, patch)
        if 'due_at' in patch.model_fields_set or patch.status:
            notify_deadlines(db, task_id)
        return result


def place_task(task_id, placement):
    """Move relative to a card, preserving hidden cards and the scoring result."""
    with connection(True) as db:
        task = row(db, 'tasks', task_id)
        check_version(task['version'], placement.expected_version)
        if task['merged_into'] or task['archived_board_id'] or task['status'] == 'cancelled':
            fail(409, 'INACTIVE_TASK', '현재 보드의 업무만 정렬할 수 있습니다.')
        if task_locked(db, task_id):
            fail(409, 'TASK_LOCKED', '발송 처리 중인 업무는 이동할 수 없습니다.')
        if task['board_position'] != placement.expected_position:
            fail(409, 'ORDER_CHANGED', '업무 순서가 변경되었습니다. 다시 확인해 주세요.')
        lane = ('in_progress', 'waiting') if task['status'] in ('waiting', 'in_progress') else (task['status'],)*2
        peers = db.execute("""SELECT id,board_position,due_at FROM tasks WHERE id != ?
            AND priority=? AND status IN (?,?) AND merged_into IS NULL AND archived_board_id IS NULL""",
            (task_id, placement.priority, *lane)).fetchall()

        def sort_key(t):
            due = datetime.fromisoformat(t['due_at'].replace('Z', '+00:00')).timestamp() if t['due_at'] else float('inf')
            return (t['board_position'] is None, t['board_position'], due, t['id'])

        peers.sort(key=sort_key)
        ids = [t['id'] for t in peers]
        index = len(ids) if placement.side == 'after' else 0
        if placement.anchor_id is not None:
            if placement.anchor_id not in ids:
                fail(409, 'ORDER_CHANGED', '기준 업무의 위치가 변경되었습니다. 다시 확인해 주세요.')
            index = ids.index(placement.anchor_id) + int(placement.side == 'after')
        if task['priority'] != placement.priority:
            apply_task_change(db, task_id, TaskPatch(expected_version=task['version'], priority=placement.priority,
                override_reason=f"보드에서 우선순위 변경 ({task['priority']} → {placement.priority})"))
        ids.insert(index, task_id)
        # Layout alone must not invalidate pending mail drafts or change task versions.
        db.executemany('UPDATE tasks SET board_position=? WHERE id=? AND board_position IS NOT ?',
                       ((pos, tid, pos) for pos, tid in enumerate(ids, 1)))
        return task_data(row(db, 'tasks', task_id))


def apply_task_change(db, task_id, patch):
    changes = patch.model_dump(mode='json', exclude_unset=True)
    task = row(db, 'tasks', task_id)
    if task['merged_into']:
        fail(409, 'MERGED_TASK', '병합된 업무는 대표 업무에서 수정해 주세요.')
    check_version(task['version'], patch.expected_version)
    if task_locked(db, task_id):
        fail(409, 'TASK_LOCKED', '발송 처리 중인 업무는 수정할 수 없습니다.')
    changes.pop('label_changes', None)
    if patch.label_changes:
        from .classification import apply_changes
        apply_changes(db, task_id, patch.label_changes)
        if set(changes) == {'expected_version'}:
            return task_data(task)
    target = changes.pop('target_board_id', None)
    if task['archived_board_id'] and patch.status and patch.status != 'done':
        if not db.execute('SELECT 1 FROM boards WHERE id=? AND closed_at IS NULL', (target,)).fetchone():
            fail(409, 'BOARD_CHANGED', '현재 보드를 다시 확인한 뒤 이동해 주세요.')
    reason = changes.pop('override_reason', None)
    changes.pop('expected_version')
    if not changes or any(v is None for k, v in changes.items() if k != 'due_at'):
        fail(422, 'INVALID_CHANGE', '변경할 값을 입력해 주세요.')
    if 'priority' in changes and not (reason and reason.strip()):
        fail(422, 'REASON_REQUIRED', '우선순위 변경 사유가 필요합니다.')
    if all(task[k] == v for k, v in changes.items()):
        return task_data(task)
    modified = {k for k,v in changes.items() if task[k] != v}
    open_states = ('todo', 'in_progress', 'waiting')
    layout_only = (modified <= {'priority', 'status'} and task['status'] in open_states
                   and changes.get('status', task['status']) in open_states)
    before = task_data(task)
    timestamp = now()
    if 'status' in changes:
        changes.update(progress_times(task, changes['status'], timestamp))
    changes.update(version=task['version'] + 1, updated_at=timestamp)
    db.execute('UPDATE tasks SET ' + ','.join(f'{k}=?' for k in changes) + ' WHERE id=?', (*changes.values(), task_id))
    after = task_data(row(db, 'tasks', task_id))
    db.execute('INSERT INTO task_changes VALUES(?,?,?,?,?,?)', (uid(), task_id, dump(before), dump(after), reason, now()))
    # Invalidate a pending generation/approval. Keep the old draft for history.
    mail_ids = {task['mail_id']} | {r['mail_id'] for r in db.execute('SELECT mail_id FROM tasks WHERE merged_into=?', (task_id,))}
    for wf in db.execute("SELECT * FROM workflows WHERE status NOT IN ('sent','cancelled','send_failed','merge_review')").fetchall():
        if wf['mail_id'] not in mail_ids or wf['status'] in ('queued_send','sending','send_unknown'):
            continue
        # Preserve pending answers; drafts still require fresh task versions.
        if layout_only and wf['status'] == 'waiting_user':
            continue
        if db.execute("SELECT 1 FROM workflow_history WHERE workflow_id=? AND kind='manual_reply'", (wf['id'],)).fetchone():
            continue
        version = wf['version'] + 1
        db.execute("UPDATE workflows SET version=?,status='planning',updated_at=? WHERE id=?", (version, now(), wf['id']))
        enqueue(db, 'plan', wf['id'], {'input_version': version})
    return after


def save_answers(wid, request):
    with connection(True) as db:
        wf = row(db, 'workflows', wid)
        check_version(wf['version'], request.expected_version)
        if wf['status'] not in ('waiting_user', 'draft_ready', 'generation_failed'):
            fail(409, 'WORKFLOW_BUSY', '현재 상태에서는 답변을 수정할 수 없습니다.')
        questions = {q['question_id']: q for q in json.loads(wf['questions'])}
        answers = json.loads(wf['answers'])
        ids = [a.question_id for a in request.answers]
        if len(ids) != len(set(ids)):
            fail(422, 'DUPLICATE_ANSWER', '동일 질문에 답변이 중복되었습니다.')
        for answer in request.answers:
            if answer.question_id not in questions:
                fail(422, 'UNKNOWN_QUESTION', '현재 질문이 아닙니다.')
            question = questions[answer.question_id]
            if question.get('answer_type') == 'choice' and not answer.unknown and answer.value not in question['options']:
                fail(422, 'INVALID_ANSWER', '선택지 중에서 답변해 주세요.')
            if question.get('answer_type') == 'date' and answer.value:
                from datetime import datetime
                try:
                    datetime.fromisoformat(answer.value.replace('Z', '+00:00'))
                except ValueError:
                    fail(422, 'INVALID_ANSWER', '날짜 형식이 올바르지 않습니다.')
            answers[answer.question_id] = answer.model_dump()
        ready = all(not q['required'] or (answers.get(qid, {}).get('value') or '').strip() for qid, q in questions.items())
        version = wf['version'] + 1
        status = 'generating' if ready else 'waiting_user'
        db.execute('UPDATE workflows SET answers=?,version=?,status=?,updated_at=? WHERE id=?', (dump(answers), version, status, now(), wid))
        history(db, wid, 'answers', answers)
        if ready:
            enqueue(db, 'draft', wid, {'input_version': version})
        return workflow_data(db, row(db, 'workflows', wid))


def edit_draft(did, patch):
    changes = patch.model_dump(exclude_unset=True)
    with connection(True) as db:
        draft = row(db, 'drafts', did)
        wf = row(db, 'workflows', draft['workflow_id'])
        check_version(draft['version'], patch.expected_version)
        if wf['status'] != 'draft_ready' or wf['draft_id'] != did:
            fail(409, 'DRAFT_NOT_EDITABLE', '현재 승인 가능한 초안이 아닙니다.')
        changes.pop('expected_version')
        if not changes or any(v is None for v in changes.values()):
            fail(422, 'INVALID_CHANGE', '변경할 값을 입력해 주세요.')
        history(db, wf['id'], 'draft_before_edit', draft_data(draft))
        if 'to' in changes:
            changes['recipients'] = dump(changes.pop('to'))
        if 'cc' in changes:
            changes['cc'] = dump(changes['cc'])
        changes['version'] = draft['version'] + 1
        db.execute('UPDATE drafts SET ' + ','.join(f'{k}=?' for k in changes) + ' WHERE id=?', (*changes.values(), did))
        db.execute('UPDATE workflows SET version=version+1,updated_at=? WHERE id=?', (now(), wf['id']))
        return workflow_data(db, row(db, 'workflows', wf['id']))


def approve(did, request, key):
    payload = request.model_dump()
    scope = f'approve:{did}'
    with connection(True) as db:
        prior = idem_get(db, scope, key, payload)
        if prior:
            return prior
        draft = draft_data(row(db, 'drafts', did))
        wf = row(db, 'workflows', draft['workflow_id'])
        check_version(draft['version'], request.expected_draft_version)
        check_version(wf['version'], request.expected_workflow_version)
        if wf['status'] != 'draft_ready' or wf['draft_id'] != did:
            fail(409, 'NOT_READY', '최신 초안만 승인할 수 있습니다.')
        actions = {a.task_id: a.after_send for a in request.completion_actions}
        covered = set(draft['covered_task_ids'])
        if len(actions) != len(request.completion_actions) or set(actions) != covered or set(request.task_versions) != covered:
            fail(422, 'INVALID_TASKS', '초안에 포함된 업무와 승인 대상이 일치해야 합니다.')
        # New deliveries never change task status in the send worker.
        actions = {tid: 'unchanged' for tid in covered}
        db.execute('INSERT OR IGNORE INTO reply_task_links(workflow_id,task_ids) VALUES(?,?)',
                   (wf['id'], dump(draft['covered_task_ids'])))
        for tid in covered:
            task = row(db, 'tasks', tid)
            if task['merged_into']:
                fail(409, 'MERGED_TASK', '업무가 병합되어 초안을 다시 검토해야 합니다.')
            check_version(task['version'], request.task_versions[tid])
            check_version(task['version'], draft['task_versions'][tid])
        mail = json.loads(row(db, 'mails', wf['mail_id'])['payload'])
        delivery_id = uid()
        snapshot = {'from': 'me@orbit.local', 'to': draft['to'], 'cc': draft['cc'],
                    'subject': draft['subject'], 'body': draft['body'], 'mail_id': wf['mail_id'],
                    'in_reply_to': mail.get('message_id'), 'references': mail.get('references', []) + ([mail['message_id']] if mail.get('message_id') else []),
                    'completion_actions': actions, 'task_versions': request.task_versions,
                    'approved_at': now(), 'approved_by': 'local-user'}
        db.execute('INSERT INTO deliveries(id,workflow_id,draft_id,draft_version,status,snapshot,snapshot_hash,message_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
                   (delivery_id, wf['id'], did, draft['version'], 'queued_send', dump(snapshot), digest(snapshot), f'<{delivery_id}@orbit.local>', now()))
        db.execute("UPDATE workflows SET status='queued_send',version=version+1,updated_at=? WHERE id=?", (now(), wf['id']))
        history(db, wf['id'], 'approved', snapshot)
        enqueue(db, 'send', delivery_id, {})
        response = {'delivery_id': delivery_id, 'status': 'queued_send'}
        idem_put(db, scope, key, payload, response)
        return response
