"""Deterministic fixture Agent and local-only mail sink. Never calls Ollama/SMTP."""
import hashlib
import json
import os
import secrets
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path
from fastapi import FastAPI, Header, HTTPException, Depends

ROOT = Path(__file__).resolve().parent
MOCK_DB = Path(os.getenv('MOCK_DATABASE_PATH', str(ROOT / 'mock-outbox.db')))
TOKEN = os.getenv('AGENT_TOKEN', 'local-agent-token')


def auth(authorization: str = Header(default='')):
    if not secrets.compare_digest(authorization, f'Bearer {TOKEN}'):
        raise HTTPException(401, 'Invalid service token')


app = FastAPI(title="O'Navi Mock Agent · no external mail", dependencies=[Depends(auth)])


def meta(request):
    return {k: request[k] for k in ('operation_id', 'workflow_id', 'input_version')} | {
        'model': 'fixture-agent', 'prompt_version': 'mock-v1'}


def analyze(request):
    mail = request['mail']
    text = mail['subject'] + ' ' + mail['body']
    if '[공지]' in text:
        lines = []
    else:
        lines = [line.strip().lstrip('-• ') for line in mail['body'].splitlines() if line.strip()]
    urgent = '장애' in text
    items = []
    for index, line in enumerate(lines[:10]):
        quick = any(word in line for word in ('알려', '답장', '확인', '정보', '회신')) and not urgent
        due = (datetime.fromisoformat(request['reference_time'].replace('Z', '+00:00')) + timedelta(hours=3)).isoformat() if '오늘' in line else None
        priority = 'P0' if urgent else ('P1' if due else ('P3' if quick else 'P2'))
        extraction = {
            'content': line, 'task_type': 'information' if quick else 'action',
            'work_category': '서비스 운영' if urgent else ('커뮤니케이션' if quick else '업무 요청'),
            'work_subcategory': '메일 회신' if quick else '검토 및 실행', 'task_action': '회신' if quick else '처리',
            'importance': 'high' if urgent else 'medium', 'importance_reason': '목업 시나리오의 고정 분류입니다.',
            'impact_confidence': 0.9, 'situation_urgency': 'high' if urgent else 'low',
            'incident_confirmed': urgent, 'due_text': '오늘' if due else None, 'due_at': due,
            'due_type': 'relative' if due else 'none', 'bottleneck': urgent,
            'estimated_duration': 2 if quick else 30,
            'evidence': [{'field': 'content', 'quote': line, 'source': 'body'}],
        }
        extraction['classification_suggestions'] = [
            {'kind': 'tag', 'name': tag['name'], 'evidence': line if tag['name'].casefold() in line.casefold() else mail['subject']}
            for tag in request.get('available_tags', [])
            if tag['name'].casefold() in (mail['subject'] + ' ' + line).casefold()
        ][:6]
        result = {'priority': priority, 'urgency': 'high' if urgent or due else 'low',
                  'deadline_urgency': 'imminent' if due else 'none', 'overdue': False,
                  'service_class': 'expedite' if urgent else ('fixed_date' if due else 'standard'),
                  'quick_win': quick, 'reason_code': ['MOCK_FIXTURE'],
                  'human_readable_reason': '확인된 장애 대응이 필요합니다.' if urgent else ('오늘 마감인 요청입니다.' if due else '일반 요청입니다. 간단한 회신은 빠르게 처리할 수 있습니다.'),
                  'needs_review': False}
        items.append({'item_index': index, 'extraction': extraction, 'priority_result': result})
    return {'job_id': request['job_id'], 'analysis_run_id': request['analysis_run_id'], 'mail_id': mail['id'],
            'reference_time': request['reference_time'], 'model': 'fixture-agent', 'prompt_version': 'mock-v1',
            'policy_version': 'mock-not-production-v1', 'requests': items}


@app.post('/internal/analyze')
def analyze_route(request: dict):
    return analyze(request)


def plan(request):
    items, questions = [], []
    answered = {a['question_id']: a for a in request['answers']}
    for task in request['tasks']:
        content = task['content']
        manual = any(word in content for word in ('장애', '배포', '구현', '보고서 작성'))
        mode = 'manual_action' if manual else ('reply_then_wait' if '승인 요청' in content else 'reply_only')
        items.append({'task_id': task['id'], 'reply_mode': mode, 'reason': '목업 입력 규칙에 따른 분류'})
        if manual:
            continue
        qid = 'q-' + task['id']
        needs_info = any(word in content for word in ('알려', '일정', '담당자', '링크', '가능한', '정보'))
        if needs_info:
            questions.append({'question_id': qid, 'task_ids': [task['id']], 'prompt': f'“{content}”에 대해 전달할 정보를 알려주세요.',
                              'reason': '메일 원문에 답장에 필요한 정보가 없습니다.', 'answer_type': 'text', 'options': [], 'required': True})
    # Keep question records to preserve the provenance of saved answers.
    unanswered = [q for q in questions if not (answered.get(q['question_id'], {}).get('value') or '').strip()]
    return {**meta(request), 'items': items, 'questions': unanswered}


@app.post('/internal/reply-plan')
def plan_route(request: dict):
    return plan(request)


def draft(request):
    answers = {a['question_id']: a for a in request['answers']}
    lines = []
    if request.get('manual_reply'):
        lines.append(answers['manual-reply']['value'])
    for task in request['included_tasks']:
        answer = answers.get('q-' + task['id'], {}).get('value')
        lines.append(f"- {task['content']}\n  {answer}" if answer else f"- {task['content']}\n  메일 확인했습니다. 감사합니다.")
    return {**meta(request), 'outcome': 'draft', 'subject': 'Re: ' + request['mail']['subject'],
            'body': '안녕하세요.\n\n문의 주신 내용에 답변드립니다.\n\n' + '\n\n'.join(lines) + '\n\n감사합니다.',
            'covered_task_ids': [t['id'] for t in request['included_tasks']], 'evidence': []}


@app.post('/internal/reply-draft')
def draft_route(request: dict):
    return draft(request)


def send(request):
    MOCK_DB.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(MOCK_DB) as db:
        db.execute('CREATE TABLE IF NOT EXISTS outbox(delivery_id TEXT PRIMARY KEY, payload TEXT NOT NULL, payload_hash TEXT NOT NULL)')
        payload = json.dumps(request, ensure_ascii=False, sort_keys=True)
        hashed = hashlib.sha256(payload.encode()).hexdigest()
        old = db.execute('SELECT payload_hash FROM outbox WHERE delivery_id=?', (request['delivery_id'],)).fetchone()
        if old and old[0] != hashed:
            raise HTTPException(409, 'Delivery content conflict')
        db.execute('INSERT OR IGNORE INTO outbox VALUES(?,?,?)', (request['delivery_id'], payload, hashed))
    return {'delivery_id': request['delivery_id'], 'status': 'accepted', 'provider_id': 'mock-' + request['delivery_id']}


@app.post('/mock/send')
def send_route(request: dict):
    return send(request)


@app.get('/mock/outbox')
def outbox():
    if not MOCK_DB.exists():
        return {'items': []}
    with sqlite3.connect(MOCK_DB) as db:
        return {'items': [json.loads(r[0]) for r in db.execute('SELECT payload FROM outbox')]}
