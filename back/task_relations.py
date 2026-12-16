"""Task relationships and lossless merge records, serialized in one transaction."""
from .db import connection, dump, now, uid
from . import service
import json


def active(db, tid):
    task = service.row(db, 'tasks', tid)
    if task['merged_into']:
        service.fail(409, 'MERGED_TASK', '병합된 업무입니다. 대표 업무를 열어 주세요.')
    return task


def validate_graph(edges):
    for kind in ('sequence', 'child'):
        graph, parents = {}, {}
        for a,b,k in edges:
            if a == b:
                service.fail(422, 'SELF_LINK', '자기 자신과 연결할 수 없습니다.')
            if k != kind:
                continue
            graph.setdefault(a, set()).add(b)
            if kind == 'child' and b in parents and parents[b] != a:
                service.fail(409, 'MULTIPLE_PARENTS', '하위 업무에는 상위 업무 하나만 지정할 수 있습니다.')
            parents[b] = a
        visiting, visited = set(), set()
        def visit(n):
            if n in visiting:
                service.fail(409, 'CYCLE', '순환 관계가 생깁니다. 연결을 먼저 수정해 주세요.')
            if n in visited:
                return
            visiting.add(n)
            for child in graph.get(n, ()):
                visit(child)
            visiting.remove(n)
            visited.add(n)
        for n in graph:
            visit(n)


def link(request):
    with connection(True) as db:
        if set(request.versions) != {request.source_id, request.target_id}:
            service.fail(422, 'INVALID_TASKS', '연결할 두 업무의 버전이 필요합니다.')
        for tid, version in request.versions.items():
            service.check_version(active(db, tid)['version'], version)
        a,b = request.source_id, request.target_id
        if request.kind == 'related':
            a,b = sorted((a,b))
        edges = [(r['source_id'],r['target_id'],r['kind']) for r in db.execute('SELECT * FROM task_links')]
        validate_graph(edges + [(a,b,request.kind)])
        db.execute('INSERT OR IGNORE INTO task_links VALUES(?,?,?,?,?)', (uid(),a,b,request.kind,now()))
        return {'linked': True}


def merge(request, preview=False):
    with connection(True) as db:
        if request.primary_id not in request.versions or not request.content.strip():
            service.fail(422, 'INVALID_MERGE', '대표 업무와 업무 내용을 확인해 주세요.')
        tasks = [active(db, tid) for tid in request.versions]
        for task in tasks:
            service.check_version(task['version'], request.versions[task['id']])
        primary = request.primary_id
        ids = set(request.versions)
        # Flatten earlier merges so all provenance remains reachable from the new primary.
        members = [dict(t) for t in db.execute('SELECT * FROM tasks') if t['id'] in ids or t['merged_into'] in ids]
        member_ids = {t['id'] for t in members}
        mail_ids = {t['mail_id'] for t in members}
        workflows = [dict(w) for w in db.execute('SELECT * FROM workflows') if w['mail_id'] in mail_ids or any(i['task_id'] in member_ids for i in json.loads(w['items']))]
        if any(w['status'] in ('queued_send','sending','send_unknown') for w in workflows):
            service.fail(409, 'TASK_LOCKED', '발송 처리 중이거나 결과 확인이 필요한 업무는 병합할 수 없습니다.')
        old_links = [dict(r) for r in db.execute('SELECT * FROM task_links')]
        edges = set()
        for edge in old_links:
            a = primary if edge['source_id'] in member_ids else edge['source_id']
            b = primary if edge['target_id'] in member_ids else edge['target_id']
            if a == b:
                continue
            if edge['kind'] == 'related':
                a,b = sorted((a,b))
            edges.add((a,b,edge['kind']))
        validate_graph(edges)
        note_count = sum(1 for n in db.execute('SELECT task_id FROM task_notes') if n['task_id'] in member_ids)
        result = {'primary_id':primary, 'mail_count':len(mail_ids), 'note_count':note_count,
                  'task_count':len(members), 'review_workflows':sum(w['status'] not in ('sent','cancelled') for w in workflows)}
        if preview:
            return result
        before = service.row(db,'tasks',primary)
        timestamp = now()
        values = request.model_dump(mode='json')
        dates = service.progress_times(before,request.status,timestamp)
        db.execute('INSERT INTO task_merges VALUES(?,?,?,?)', (uid(),primary,dump({'tasks':members,'links':old_links,'workflows':workflows}),timestamp))
        db.execute('UPDATE tasks SET content=?,priority=?,status=?,due_at=?,started_at=?,completed_at=?,version=version+1,updated_at=? WHERE id=?',
                   (request.content.strip(),request.priority,request.status,values['due_at'],dates['started_at'],dates['completed_at'],timestamp,primary))
        for task in members:
            if task['id'] != primary:
                db.execute('UPDATE tasks SET merged_into=?,version=version+1,updated_at=? WHERE id=?', (primary,timestamp,task['id']))
        for member_id in member_ids:
            if member_id == primary:
                continue
            db.execute('INSERT OR IGNORE INTO task_classifications SELECT ?,label_id FROM task_classifications WHERE task_id=?',(primary,member_id))
            for suggestion in db.execute('SELECT * FROM classification_suggestions WHERE task_id=?',(member_id,)).fetchall():
                db.execute('INSERT OR IGNORE INTO classification_suggestions VALUES(?,?,?,?,?,?,?,?)',(uid(),primary,suggestion['kind'],suggestion['name'],suggestion['normalized'],suggestion['reason'],suggestion['state'],suggestion['created_at']))
            db.execute("UPDATE classification_suggestions SET state='rejected' WHERE task_id=? AND state='pending'",(member_id,))
        db.execute('DELETE FROM task_links')
        for a,b,kind in sorted(edges):
            db.execute('INSERT INTO task_links VALUES(?,?,?,?,?)',(uid(),a,b,kind,timestamp))
        for wf in workflows:
            if wf['status'] not in ('sent','cancelled'):
                db.execute("UPDATE workflows SET status='merge_review',version=version+1,updated_at=? WHERE id=?", (timestamp,wf['id']))
        db.execute('INSERT INTO task_changes VALUES(?,?,?,?,?,?)', (uid(),primary,dump(service.task_data(before)),dump(service.task_data(service.row(db,'tasks',primary))),f'업무 {len(ids)}개 병합 · 원본과 기록 보존',timestamp))
        return result
