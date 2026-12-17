"""Derive time metrics from the same status log used by manual and mail actions."""
from datetime import datetime
from itertools import groupby


def instant(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00')) if value else None


def timing(task, events):
    # Events must be chronological. The initial status also covers cards
    # created directly in progress, which do not have a creation event.
    status = events[0]['previous'] if events else task['status']
    start = task['created_at'] if status == 'in_progress' else None
    first = start
    seconds = 0
    for event in events:
        stamp = event['stamp']
        if start:
            seconds += max(0, (instant(stamp) - instant(start)).total_seconds())
        start = stamp if event['following'] == 'in_progress' else None
        first = first or start
    completed = instant(task['completed_at'])
    elapsed = (completed - instant(task['created_at'])).total_seconds() if completed else None
    return {'first_progress_at': first, 'progress_since': start,
            'work_seconds': seconds if first else None, 'elapsed_seconds': elapsed}


def statistics(db, where, params):
    # Use the entire filtered backlog, independently of list pagination.
    rows = db.execute(f"""SELECT t.id,t.status,t.priority,t.started_at,t.created_at,t.completed_at,t.due_at,
        json_extract(c.before_json,'$.status') AS previous,
        json_extract(c.after_json,'$.status') AS following,
        coalesce(json_extract(c.after_json,'$.updated_at'),c.created_at) AS stamp
        FROM tasks t LEFT JOIN task_changes c ON c.task_id=t.id AND
        json_extract(c.before_json,'$.status') != json_extract(c.after_json,'$.status')
          AND t.started_at IS NOT NULL AND t.completed_at IS NOT NULL AND t.due_at IS NOT NULL
        WHERE {where} AND t.status='done'
        ORDER BY t.id,c.created_at,c.rowid""", params)
    priorities = dict.fromkeys(('P0', 'P1', 'P2', 'P3'), 0)
    missing = dict.fromkeys(('started_at', 'completed_at', 'due_at', 'history'), 0)
    work = elapsed = tracked = on_time = 0
    for _, group in groupby(rows, key=lambda row: row['id']):
        events = list(group)
        task = events[0]
        priorities[task['priority']] += 1
        absent = [field for field in ('started_at', 'completed_at', 'due_at') if not task[field]]
        if absent:
            for field in absent:
                missing[field] += 1
            continue
        times = timing(task, events if task['previous'] else [])
        if times['work_seconds'] is None:
            missing['history'] += 1
            continue
        tracked += 1
        work += times['work_seconds']
        elapsed += times['elapsed_seconds']
        on_time += instant(task['completed_at']) <= instant(task['due_at'])
    return {'priorities': priorities, 'missing': missing, 'tracked': tracked, 'total_seconds': work if tracked else None,
            'avg_work': work / tracked if tracked else None,
            'avg_elapsed': elapsed / tracked if tracked else None,
            'deadlines': tracked, 'on_time': on_time}
