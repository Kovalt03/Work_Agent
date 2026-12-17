import asyncio
import json
import logging
import time
import httpx
from . import config
from .contracts import validate_analysis
from .db import connection, dump, enqueue, history, notify, now, uid
from .service import create_workflow, notify_deadlines, row, task_data, progress_times

log = logging.getLogger(__name__)


async def call_agent(path, payload):
    async with httpx.AsyncClient(timeout=config.TIMEOUT) as client:
        base = config.MAIL_SEND_URL if path == '/mock/send' else config.AGENT_URL
        token = config.MAIL_SEND_TOKEN if path == '/mock/send' else config.AGENT_TOKEN
        response = await client.post(base + path, json=payload,
                                     headers={'Authorization': f'Bearer {token}'})
        response.raise_for_status()
        return response.json()


def recover(db):
    for job in db.execute("SELECT * FROM jobs WHERE status='running' AND lease_until<?", (time.time(),)).fetchall():
        if job['kind'] == 'send':
            delivery = row(db, 'deliveries', job['entity_id'])
            wf = row(db, 'workflows', delivery['workflow_id'])
            db.execute("UPDATE deliveries SET status='send_unknown',error='결과 확인이 필요합니다.' WHERE id=?", (delivery['id'],))
            db.execute("UPDATE workflows SET status='send_unknown' WHERE id=?", (wf['id'],))
            db.execute("UPDATE jobs SET status='failed',error='SEND_UNKNOWN' WHERE id=?", (job['id'],))
            notify(db, 'reply.send_unknown', wf['mail_id'], f"delivery:{delivery['id']}:unknown", workflow_id=wf['id'])
        else:
            db.execute("UPDATE analysis_runs SET status='abandoned' WHERE id=? AND status='running'", (job['run_id'],))
            if job['attempt'] >= 3:
                terminal_error(db, dict(job), '시도 횟수를 초과했습니다.')
            else:
                db.execute("UPDATE jobs SET status='queued',available_at=?,lease_until=NULL WHERE id=?", (time.time(), job['id']))


def terminal_error(db, job, message):
    db.execute("UPDATE jobs SET status='failed',error=?,finished_at=? WHERE id=?", (message, now(), job['id']))
    if job['kind'] == 'analyze':
        db.execute("UPDATE mails SET status='failed' WHERE id=?", (job['entity_id'],))
        notify(db, 'analysis.failed', job['entity_id'], f"job:{job['id']}:terminal", error=message)
    elif job['kind'] in ('plan', 'draft'):
        wf = row(db, 'workflows', job['entity_id'])
        if wf['version'] == json.loads(job['payload'])['input_version']:
            db.execute("UPDATE workflows SET status='generation_failed',error=? WHERE id=?", (message, wf['id']))
            notify(db, 'reply.generation_failed', wf['mail_id'], f"job:{job['id']}:terminal", workflow_id=wf['id'])
    else:
        delivery = row(db, 'deliveries', job['entity_id'])
        wf = row(db, 'workflows', delivery['workflow_id'])
        db.execute("UPDATE deliveries SET status='send_unknown',error=? WHERE id=?", (message, delivery['id']))
        db.execute("UPDATE workflows SET status='send_unknown' WHERE id=?", (wf['id'],))
        notify(db, 'reply.send_unknown', wf['mail_id'], f"delivery:{delivery['id']}:unknown", workflow_id=wf['id'])


def prepare(db, job):
    data = json.loads(job['payload'])
    if job['kind'] == 'analyze':
        mail = row(db, 'mails', job['entity_id'])
        payload = {'job_id': job['id'], 'analysis_run_id': job['run_id'],
                   'reference_time': data['reference_time'], 'mail': {'id': mail['id'], **json.loads(mail['payload'])}}
        payload['available_tags'] = [dict(r) for r in db.execute("SELECT id,name FROM classification_labels WHERE kind='tag' ORDER BY name")]
        db.execute('INSERT INTO analysis_runs VALUES(?,?,?,?,?,?,?)',
                   (job['run_id'], job['id'], mail['id'], 'running', None, None, now()))
        db.execute("UPDATE mails SET status='running' WHERE id=?", (mail['id'],))
        return '/internal/analyze', payload
    if job['kind'] in ('plan', 'draft'):
        wf = row(db, 'workflows', job['entity_id'])
        if wf['version'] != data['input_version'] or wf['status'] not in ('planning', 'generating'):
            return None, None
        mail = row(db, 'mails', wf['mail_id'])
        tasks = [task_data(t) for t in db.execute("SELECT * FROM tasks WHERE merged_into IS NULL AND (mail_id=? OR id IN (SELECT merged_into FROM tasks WHERE mail_id=?)) AND status NOT IN ('done','cancelled')", (wf['mail_id'],wf['mail_id'])).fetchall()]
        payload = {'operation_id': job['run_id'], 'workflow_id': wf['id'], 'input_version': wf['version'],
                   'mail': {'id': mail['id'], **json.loads(mail['payload'])}, 'tasks': tasks,
                   'questions': json.loads(wf['questions']), 'answers': list(json.loads(wf['answers']).values())}
        if job['kind'] == 'draft':
            ids = {i['task_id'] for i in json.loads(wf['items']) if i['reply_mode'] != 'manual_action'}
            if not ids and db.execute(
                    "SELECT 1 FROM workflow_history WHERE workflow_id=? AND kind='manual_reply'", (wf['id'],)).fetchone():
                payload['manual_reply'] = True
            payload['included_tasks'] = [t for t in tasks if t['id'] in ids]
        return ('/internal/reply-plan' if job['kind'] == 'plan' else '/internal/reply-draft'), payload
    delivery = row(db, 'deliveries', job['entity_id'])
    db.execute("UPDATE deliveries SET status='sending' WHERE id=?", (delivery['id'],))
    db.execute("UPDATE workflows SET status='sending' WHERE id=?", (delivery['workflow_id'],))
    return '/mock/send', {'delivery_id': delivery['id'], 'message_id': delivery['message_id'], 'snapshot': json.loads(delivery['snapshot'])}


def validate_reply(result, payload, kind):
    for key in ['operation_id', 'workflow_id', 'input_version']:
        if result.get(key) != payload[key]:
            raise ValueError('Reply identifier mismatch')
    if not result.get('model') or not result.get('prompt_version'):
        raise ValueError('Missing model metadata')
    task_ids = {t['id'] for t in payload['tasks']}
    if kind == 'plan':
        items = result['items']
        if {i['task_id'] for i in items} != task_ids or len(items) != len(task_ids):
            raise ValueError('Reply plan task mismatch')
        if any(i['reply_mode'] not in ('reply_only', 'reply_then_wait', 'manual_action') for i in items):
            raise ValueError('Invalid reply mode')
    questions = result.get('questions', [])
    if len({q['question_id'] for q in questions}) != len(questions):
        raise ValueError('Duplicate questions')
    for q in questions:
        if not q['prompt'] or not set(q['task_ids']).issubset(task_ids) or not isinstance(q['required'], bool):
            raise ValueError('Invalid question')
        if q['answer_type'] not in ('text', 'date', 'choice') or (q['answer_type'] == 'choice' and not q['options']):
            raise ValueError('Invalid question type')
    if kind == 'draft':
        if result['outcome'] == 'needs_input':
            if not questions:
                raise ValueError('Missing questions')
        elif result['outcome'] == 'draft':
            ids = result['covered_task_ids']
            if (not ids and not payload.get('manual_reply')) or len(set(ids)) != len(ids) or not set(ids).issubset({t['id'] for t in payload['included_tasks']}):
                raise ValueError('Invalid covered tasks')
            if not result['body'].strip() or any(c in result['subject'] for c in '\r\n'):
                raise ValueError('Invalid draft content')
        else:
            raise ValueError('Invalid draft outcome')


def question_signature(questions):
    # Agent IDs, ordering and explanatory text can vary across identical plans.
    return sorted(dump({
        'tasks': sorted(q.get('task_ids', [])), 'prompt': q['prompt'].strip(),
        'type': q['answer_type'], 'required': q['required'],
        'options': q.get('options') or [],
    }) for q in questions)


def notify_input(db, wf, questions):
    key = f"reply:{wf['id']}:input"
    answers = json.loads(wf['answers'])
    previous = [q for q in json.loads(wf['questions'])
                if not (answers.get(q['question_id'], {}).get('value') or '').strip()]
    if question_signature(previous) != question_signature(questions):
        # A new ID is needed for SSE and Web Push, which advance by notification ID.
        db.execute("""UPDATE notifications SET deleted_at=COALESCE(deleted_at,?),
                      event_key='retired:'||id WHERE event_key=?""", (now(), key))
    notify(db, 'reply.input_required', wf['mail_id'], key, workflow_id=wf['id'])


def apply(db, job, payload, result):
    if job['kind'] == 'analyze':
        mail = row(db, 'mails', job['entity_id'])
        db.execute("UPDATE analysis_runs SET status='succeeded',result=? WHERE id=?", (dump(result), job['run_id']))
        db.execute("UPDATE mails SET status='succeeded' WHERE id=?", (mail['id'],))
        first = mail['applied_run_id'] is None
        if first:
            from .classification import assign, propose
            seed_labels = json.loads(job['payload']).get('seed_labels', {})
            for item in result['requests']:
                e, p = item['extraction'], item['priority_result']
                tid = uid()
                db.execute('INSERT INTO tasks(id,mail_id,run_id,item_index,content,priority,due_at,needs_review,extraction,priority_result,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                           (tid, mail['id'], job['run_id'], item['item_index'], e['content'], p['priority'], e['due_at'], int(p['needs_review']), dump(e), dump(p), now(), now()))
                for kind, name in seed_labels.items():
                    assign(db, tid, kind, name)
                propose(db, tid, e, json.loads(mail['payload']))
                if e['due_at']:
                    notify_deadlines(db, tid)
            db.execute('UPDATE mails SET applied_run_id=? WHERE id=?', (job['run_id'], mail['id']))
            if result['requests'] and not db.execute(
                    "SELECT 1 FROM workflows WHERE mail_id=? AND status NOT IN ('sent','cancelled')",
                    (mail['id'],)).fetchone():
                create_workflow(db, mail['id'])
        notify(db, 'analysis.completed' if first else 'analysis.review_required', mail['id'], f"job:{job['id']}:terminal", task_count=len(result['requests']))
    elif job['kind'] in ('plan', 'draft'):
        wf = row(db, 'workflows', job['entity_id'])
        if wf['version'] != payload['input_version']:
            return
        if job['kind'] == 'plan':
            items = result['items']
            questions = result['questions']
            eligible = any(i['reply_mode'] != 'manual_action' for i in items)
            status = ('waiting_user' if questions else 'generating') if eligible else 'cancelled'
            db.execute('UPDATE workflows SET items=?,questions=?,status=?,error=NULL,updated_at=? WHERE id=?',
                       (dump(items), dump(questions), status, now(), wf['id']))
            if status == 'generating':
                enqueue(db, 'draft', wf['id'], {'input_version': wf['version']})
            if status == 'waiting_user':
                notify_input(db, wf, questions)
        elif result['outcome'] == 'needs_input':
            merged = {q['question_id']: q for q in json.loads(wf['questions'])}
            merged.update({q['question_id']: q for q in result['questions']})
            db.execute("UPDATE workflows SET questions=?,status='waiting_user',version=version+1,updated_at=? WHERE id=?", (dump(list(merged.values())), now(), wf['id']))
            notify_input(db, wf, result['questions'])
        else:
            did = uid()
            mail = payload['mail']
            to = mail.get('reply_to') or [mail['sender']['email']]
            versions = {t['id']: t['version'] for t in payload['tasks'] if t['id'] in result['covered_task_ids']}
            db.execute('INSERT INTO drafts(id,workflow_id,recipients,subject,body,covered_task_ids,task_versions,created_at) VALUES(?,?,?,?,?,?,?,?)',
                       (did, wf['id'], dump(to), result['subject'], result['body'], dump(result['covered_task_ids']), dump(versions), now()))
            db.execute("UPDATE workflows SET draft_id=?,status='draft_ready',error=NULL,updated_at=? WHERE id=?", (did, now(), wf['id']))
            history(db, wf['id'], 'generated', result)
            notify(db, 'reply.draft_ready', wf['mail_id'], f"reply:{wf['id']}:{did}:draft", workflow_id=wf['id'], draft_id=did)
    else:
        if result.get('delivery_id') != job['entity_id'] or result.get('status') != 'accepted':
            raise ValueError('Invalid delivery receipt')
        delivery = row(db, 'deliveries', job['entity_id'])
        wf = row(db, 'workflows', delivery['workflow_id'])
        snapshot = json.loads(delivery['snapshot'])
        db.execute("UPDATE deliveries SET status='sent',provider_id=?,submitted_at=? WHERE id=?", (result['provider_id'], now(), delivery['id']))
        db.execute("UPDATE workflows SET status='sent',updated_at=? WHERE id=?", (now(), wf['id']))
        for tid, action in snapshot['completion_actions'].items():
            if action != 'unchanged':
                before = task_data(row(db, 'tasks', tid))
                timestamp = now()
                dates = progress_times(before, action, timestamp)
                db.execute('UPDATE tasks SET status=?,version=version+1,updated_at=?,started_at=?,completed_at=? WHERE id=?',
                           (action, timestamp, dates['started_at'], dates['completed_at'], tid))
                after = task_data(row(db, 'tasks', tid))
                db.execute('INSERT INTO task_changes VALUES(?,?,?,?,?,?)', (uid(), tid, dump(before), dump(after), '승인된 답장 발송 완료', now()))
        notify(db, 'reply.sent', wf['mail_id'], f"delivery:{delivery['id']}:sent", workflow_id=wf['id'], delivery_id=delivery['id'])


async def process_one():
    with connection(True) as db:
        recover(db)
        found = db.execute("SELECT * FROM jobs WHERE status='queued' AND available_at<=? ORDER BY created_at LIMIT 1", (time.time(),)).fetchone()
        if not found:
            return False
        job = dict(found)
        job['run_id'] = uid()
        job['attempt'] += 1
        db.execute("UPDATE jobs SET status='running',run_id=?,attempt=?,lease_until=? WHERE id=?", (job['run_id'], job['attempt'], time.time() + config.TIMEOUT + 60, job['id']))
        path, payload = prepare(db, job)
        if path is None:
            db.execute("UPDATE jobs SET status='superseded',finished_at=? WHERE id=?", (now(), job['id']))
            return True
    try:
        result = await asyncio.wait_for(call_agent(path, payload), timeout=config.TIMEOUT)
        if job['kind'] == 'analyze':
            result = validate_analysis(result, payload)
        elif job['kind'] in ('plan', 'draft'):
            validate_reply(result, payload, job['kind'])
        with connection(True) as db:
            current = row(db, 'jobs', job['id'])
            if current['run_id'] != job['run_id'] or current['status'] != 'running':
                return True
            apply(db, job, payload, result)
            db.execute("UPDATE jobs SET status='succeeded',finished_at=?,error=NULL WHERE id=?", (now(), job['id']))
    except Exception as exc:
        log.warning('Job %s failed: %s', job['id'], type(exc).__name__)
        retryable = isinstance(exc, (TimeoutError, httpx.TimeoutException, httpx.NetworkError)) or (
            isinstance(exc, httpx.HTTPStatusError) and (exc.response.status_code >= 500 or exc.response.status_code == 429))
        message = 'Agent 연결에 실패했습니다.' if retryable else 'Agent 응답 계약을 확인해 주세요.'
        with connection(True) as db:
            current = row(db, 'jobs', job['id'])
            if current['run_id'] != job['run_id'] or current['status'] != 'running':
                return True
            db.execute("UPDATE analysis_runs SET status='failed',error=? WHERE id=?", (message, job['run_id']))
            if job['kind'] != 'send' and retryable and job['attempt'] < 3:
                db.execute("UPDATE jobs SET status='queued',error=?,available_at=? WHERE id=?", (message, time.time() + 2 ** job['attempt'], job['id']))
            else:
                terminal_error(db, job, message)
    return True


async def run_worker():
    next_check = 0
    while True:
        try:
            if time.monotonic() >= next_check:
                next_check = time.monotonic() + 30
                with connection(True) as db:
                    notify_deadlines(db)
            worked = await process_one()
            await asyncio.sleep(0.1 if worked else 0.6)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception('Worker iteration failed')
            await asyncio.sleep(1)
