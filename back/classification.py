"""User-confirmed labels; mock extraction and optional Agent suggestions share a boundary."""
import json
import re
import unicodedata
from fastapi import HTTPException
from .db import connection, uid, now
from . import service


def clean_name(value):
    name = ' '.join(unicodedata.normalize('NFKC', value).split()).strip(' #')
    if not name or len(name)>80 or any(unicodedata.category(c).startswith('C') for c in name):
        service.fail(422, 'INVALID_LABEL', '분류 이름은 1~80자로 입력해 주세요.')
    return name, name.casefold()


def propose(db, task_id, extraction, mail):
    candidates=[]
    for field in ('work_category','work_subcategory'):
        value=extraction.get(field)
        if value and value.lower() not in ('unknown','기타','미분류'):
            candidates.append(('tag',value,'업무 분석의 분류를 바탕으로 제안했습니다.'))
    # Explicit project markers only; do not turn every mail subject into a project.
    text=mail.get('subject','')+'\n'+mail.get('body','')
    match=re.search(r'(?:프로젝트|project)\s*[:：]\s*([^\n\[\]]{1,80})',text,re.I)
    if match:
        candidates.append(('project',match.group(1).strip(),'메일에 명시된 프로젝트 이름입니다.'))
    for proposal in extraction.get('classification_suggestions',[]):
        quote=proposal.get('evidence','')
        if quote and quote in text:
            candidates.append((proposal['kind'],proposal['name'],'Agent 제안 근거: '+quote[:200]))
    for kind,value,reason in candidates[:8]:
        try:
            name,normalized=clean_name(value)
        except HTTPException:
            continue
        db.execute('INSERT OR IGNORE INTO classification_suggestions(id,task_id,kind,name,normalized,reason,created_at) VALUES(?,?,?,?,?,?,?)',
                   (uid(),task_id,kind,name,normalized,reason,now()))


def catalog():
    with connection() as db:
        return {'labels':[dict(r) for r in db.execute('SELECT * FROM classification_labels ORDER BY kind,name')],
                'assignments':[dict(r) for r in db.execute('SELECT * FROM task_classifications')],
                'suggestions':[dict(r) for r in db.execute("SELECT * FROM classification_suggestions WHERE state='pending' ORDER BY created_at")]}


def assign(db, task_id, kind, value):
    task=service.row(db,'tasks',task_id)
    if task['merged_into']:
        service.fail(409,'MERGED_TASK','대표 업무에서 분류해 주세요.')
    name,normalized=clean_name(value)
    db.execute('INSERT OR IGNORE INTO classification_labels VALUES(?,?,?,?)',(uid(),kind,name,normalized))
    label=dict(db.execute('SELECT * FROM classification_labels WHERE kind=? AND normalized=?',(kind,normalized)).fetchone())
    db.execute('INSERT OR IGNORE INTO task_classifications VALUES(?,?)',(task_id,label['id']))
    db.execute("UPDATE classification_suggestions SET state='approved' WHERE task_id=? AND kind=? AND normalized=? AND state='pending'",(task_id,kind,normalized))
    return label


def review(sid, request):
    with connection(True) as db:
        suggestion=service.row(db,'classification_suggestions',sid)
        if suggestion['state']!='pending':
            service.fail(409,'ALREADY_REVIEWED','이미 처리한 제안입니다. 새로고침해 주세요.')
        task=service.row(db,'tasks',suggestion['task_id'])
        if task['merged_into']:
            service.fail(409,'MERGED_TASK','대표 업무에서 제안을 검토해 주세요.')
        if request.action=='approve':
            assign(db,task['id'],suggestion['kind'],request.name if request.name is not None else suggestion['name'])
        db.execute('UPDATE classification_suggestions SET state=? WHERE id=?',('approved' if request.action=='approve' else 'rejected',sid))
        return {'reviewed':True}


def migrate_suggestions(db):
    for task in db.execute('SELECT * FROM tasks WHERE merged_into IS NULL').fetchall():
        mail=json.loads(service.row(db,'mails',task['mail_id'])['payload'])
        propose(db,task['id'],json.loads(task['extraction']),mail)
