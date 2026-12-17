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
    text=mail.get('subject','')+'\n'+mail.get('body','')
    # Use the user's vocabulary. A task's own content avoids unrelated body-line matches.
    context=unicodedata.normalize('NFKC', mail.get('subject','')+' '+extraction.get('content','')).casefold()
    tags={row['normalized']: dict(row) for row in db.execute("SELECT * FROM classification_labels WHERE kind='tag'")}
    for normalized,label in tags.items():
        if normalized in context:
            candidates.append(('tag',label['name'],'등록한 태그 이름이 업무 또는 메일 제목에 포함되어 있습니다.'))
    match=re.search(r'(?:프로젝트|project)\s*[:：]\s*([^\n\[\]]{1,80})',text,re.I)
    if match:
        candidates.append(('project',match.group(1).strip(),'메일에 명시된 프로젝트 이름입니다.'))
    for proposal in extraction.get('classification_suggestions',[]):
        quote=proposal.get('evidence','')
        if quote and quote in text:
            try:
                _, normalized = clean_name(proposal['name'])
            except HTTPException:
                continue
            if proposal['kind'] == 'tag' and normalized not in tags:
                continue
            name = tags[normalized]['name'] if proposal['kind'] == 'tag' else proposal['name']
            candidates.append((proposal['kind'],name,'Agent 제안 근거: '+quote[:200]))
    for kind,value,reason in candidates[:8]:
        try:
            name,normalized=clean_name(value)
        except HTTPException:
            continue
        if db.execute('SELECT 1 FROM task_classifications a JOIN classification_labels l ON a.label_id=l.id WHERE a.task_id=? AND l.kind=? AND l.normalized=?',(task_id,kind,normalized)).fetchone():
            continue
        db.execute('INSERT OR IGNORE INTO classification_suggestions(id,task_id,kind,name,normalized,reason,created_at) VALUES(?,?,?,?,?,?,?)',
                   (uid(),task_id,kind,name,normalized,reason,now()))


def catalog():
    with connection() as db:
        return {'labels':[dict(r) for r in db.execute('SELECT * FROM classification_labels ORDER BY kind,name')],
                'assignments':[dict(r) for r in db.execute('SELECT * FROM task_classifications')],
                'suggestions':[dict(r) for r in db.execute("SELECT * FROM classification_suggestions WHERE state='pending' ORDER BY created_at")]}


def create_label(db, kind, value):
    name,normalized=clean_name(value)
    db.execute('INSERT OR IGNORE INTO classification_labels VALUES(?,?,?,?)',(uid(),kind,name,normalized))
    label=dict(db.execute('SELECT * FROM classification_labels WHERE kind=? AND normalized=?',(kind,normalized)).fetchone())
    return label


def assign(db, task_id, kind, value):
    task=service.row(db,'tasks',task_id)
    if task['merged_into']:
        service.fail(409,'MERGED_TASK','대표 업무에서 분류해 주세요.')
    label=create_label(db,kind,value)
    normalized=label['normalized']
    db.execute('INSERT OR IGNORE INTO task_classifications VALUES(?,?)',(task_id,label['id']))
    db.execute("UPDATE classification_suggestions SET state='approved' WHERE task_id=? AND kind=? AND normalized=? AND state='pending'",(task_id,kind,normalized))
    return label


def apply_changes(db, task_id, changes):
    # Removing an assignment must leave the shared label available.
    for sid, action in changes.reviews.items():
        state = 'approved' if action == 'approve' else 'rejected'
        if not db.execute('''UPDATE classification_suggestions SET state=?
                WHERE id=? AND task_id=? AND state='pending' ''', (state, sid, task_id)).rowcount:
            service.fail(409, 'ALREADY_REVIEWED', '이미 처리한 제안입니다. 다시 확인해 주세요.')
    db.executemany('DELETE FROM task_classifications WHERE task_id=? AND label_id=?',
                   ((task_id, lid) for lid in changes.remove))
    for label in changes.add:
        assign(db, task_id, label.kind, label.name)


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
        mail=json.loads(service.row(db,'mails',task['mail_id'])['payload']) if task['mail_id'] else {}
        propose(db,task['id'],json.loads(task['extraction']),mail)
