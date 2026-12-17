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
    rows = db.execute(f"""SELECT t.id,t.status,t.created_at,t.completed_at,t.due_at,
        json_extract(c.before_json,'$.status') AS previous,
        json_extract(c.after_json,'$.status') AS following,
        coalesce(json_extract(c.after_json,'$.updated_at'),c.created_at) AS stamp
        FROM tasks t LEFT JOIN task_changes c ON c.task_id=t.id AND
        json_extract(c.before_json,'$.status') != json_extract(c.after_json,'$.status')
        WHERE {where} ORDER BY t.id,c.created_at,c.rowid""", params)
    work = elapsed = tracked = finished = deadlines = on_time = 0
    for _, group in groupby(rows, key=lambda row: row['id']):
        events = list(group)
        task = events[0]
        times = timing(task, events if task['previous'] else [])
        if times['work_seconds'] is not None:
            tracked += 1
            work += times['work_seconds']
        if times['elapsed_seconds'] is not None:
            finished += 1
            elapsed += times['elapsed_seconds']
            if task['due_at']:
                deadlines += 1
                on_time += instant(task['completed_at']) <= instant(task['due_at'])
    return {'tracked': tracked, 'total_seconds': work if tracked else None,
            'avg_work': work / tracked if tracked else None,
            'avg_elapsed': elapsed / finished if finished else None,
            'deadlines': deadlines, 'on_time': on_time}
