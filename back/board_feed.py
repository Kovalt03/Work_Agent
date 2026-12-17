"""Transactional revisions for board deltas and lightweight workspace polling."""
from .db import connection
from .service import task_data


def install(db):
    db.execute('CREATE TABLE feed_versions(resource TEXT PRIMARY KEY, revision INTEGER NOT NULL)')
    # Keep only the latest revision per card, including removals from the active board.
    db.execute('CREATE TABLE card_versions(task_id TEXT PRIMARY KEY, revision INTEGER NOT NULL)')
    db.execute('CREATE INDEX card_revision ON card_versions(revision)')
    db.execute('CREATE INDEX tasks_archive ON tasks(archived_board_id, completed_at)')
    # Archived cards may still be referenced in open replies.
    db.execute("""CREATE TRIGGER archived_reply_change AFTER UPDATE OF archived_board_id,content,priority ON tasks
        WHEN NEW.archived_board_id IS NOT NULL OR OLD.archived_board_id IS NOT NULL
        BEGIN UPDATE feed_versions SET revision=revision+1 WHERE resource='workflows'; END""")
    sources = {
        'board': ['tasks', 'task_comments', 'boards'],
        'mails': ['mails'],
        'workflows': ['workflows', 'drafts', 'reply_task_links', 'deliveries'],
        'deliveries': ['deliveries', 'reply_task_links'],
        'notifications': ['notifications'],
        'classification': ['classification_labels', 'task_classifications', 'classification_suggestions'],
    }
    for resource, tables in sources.items():
        db.execute('INSERT INTO feed_versions VALUES(?,0)', (resource,))
        for table in tables:
            for event in ('INSERT', 'UPDATE', 'DELETE'):
                track = ''
                if table in ('tasks', 'task_comments'):
                    ref = 'OLD' if event == 'DELETE' else 'NEW'
                    col = 'id' if table == 'tasks' else 'task_id'
                    track = f"""INSERT INTO card_versions(task_id,revision)
                        VALUES({ref}.{col},(SELECT revision FROM feed_versions WHERE resource='board'))
                        ON CONFLICT(task_id) DO UPDATE SET revision=excluded.revision;"""
                db.execute(f"""CREATE TRIGGER feed_{resource}_{table}_{event} AFTER {event} ON {table}
                    BEGIN UPDATE feed_versions SET revision=revision+1 WHERE resource='{resource}';
                    {track} END""")


def versions():
    with connection() as db:
        return dict(db.execute('SELECT resource,revision FROM feed_versions'))


CARD_COLUMNS = '''t.*, (SELECT count(*) FROM task_comments c WHERE c.task_id=t.id) AS comment_count'''


def active(since):
    with connection() as db:
        db.execute('BEGIN')
        revision = db.execute("SELECT revision FROM feed_versions WHERE resource='board'").fetchone()[0]
        delta = since is not None and 0 <= since <= revision
        if delta:
            rows = db.execute(f"""SELECT v.task_id AS changed_id,{CARD_COLUMNS}
                FROM card_versions v LEFT JOIN tasks t ON t.id=v.task_id AND t.archived_board_id IS NULL
                WHERE v.revision>?""", (since,))
        else:
            rows = db.execute(f'SELECT {CARD_COLUMNS} FROM tasks t WHERE t.archived_board_id IS NULL')
        items, removed = [], []
        for row in rows:
            if row['id'] is None:
                removed.append(row['changed_id'])
            else:
                item = task_data(row)
                item.pop('changed_id', None)
                items.append(item)
        return {'revision': revision, 'delta': delta, 'items': items, 'removed': removed,
                'boards': [dict(b) for b in db.execute('SELECT * FROM boards ORDER BY id DESC')],
                'archive_count': db.execute('''SELECT COUNT(*) FROM tasks
                    WHERE archived_board_id IS NOT NULL AND merged_into IS NULL''').fetchone()[0]}


def archive(q, board_id, order, limit, offset, stats=False):
    with connection() as db:
        db.execute('BEGIN')
        where = 't.archived_board_id IS NOT NULL AND t.merged_into IS NULL'
        params = {}
        if q.strip():
            needle = q.strip().casefold()
            db.create_function('matches', 1, lambda text: needle in (text or '').casefold())
            where += """ AND (matches(t.content) OR matches(t.description)
                OR EXISTS(SELECT 1 FROM boards b WHERE b.id=t.archived_board_id AND matches(b.name))
                OR EXISTS(SELECT 1 FROM task_classifications a JOIN classification_labels l ON l.id=a.label_id
                          WHERE a.task_id=t.id AND matches(l.name)))"""
        counts = dict(db.execute(f"""SELECT archived_board_id,COUNT(*) FROM tasks t
            WHERE {where} GROUP BY archived_board_id"""))
        if board_id is not None:
            where += ' AND t.archived_board_id=:board'
            params['board'] = board_id
        sort = {'title': 't.content COLLATE NOCASE', 'old': 't.completed_at ASC'}.get(order, 't.completed_at DESC')
        params.update(limit=limit, offset=offset)
        rows = db.execute(f"""SELECT {CARD_COLUMNS} FROM tasks t WHERE {where}
            ORDER BY {sort},t.id LIMIT :limit OFFSET :offset""", params)
        result = {'items': [task_data(r) for r in rows], 'counts': counts}
        if stats:
            from .work_time import statistics
            result['stats'] = statistics(db, where, params)
        return result


def reply_references(db):
    # Only the fields displayed by reply panels, never the entire backlog.
    rows = db.execute('''SELECT t.id,t.content,t.priority,t.mail_id,t.archived_board_id,t.status
        FROM tasks t WHERE t.archived_board_id IS NOT NULL AND t.merged_into IS NULL AND (
            t.mail_id IN (SELECT mail_id FROM workflows WHERE status NOT IN ('sent','cancelled'))
            OR t.id IN (SELECT j.value FROM workflows w JOIN reply_task_links l ON l.workflow_id=w.id
                        JOIN json_each(l.task_ids) j WHERE w.status NOT IN ('sent','cancelled')))''')
    return [dict(r) for r in rows]
