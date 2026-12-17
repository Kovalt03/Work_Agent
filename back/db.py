import hashlib
import json
import sqlite3
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from . import config


def now():
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')


def uid():
    return str(uuid.uuid4())


def dump(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def digest(value):
    return hashlib.sha256(dump(value).encode()).hexdigest()


@contextmanager
def connection(write=False):
    db = sqlite3.connect(config.DB_PATH, timeout=5)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA busy_timeout=5000')
    try:
        if write:
            db.execute('BEGIN IMMEDIATE')
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def initialize():
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with connection() as db:
        db.executescript(Path(__file__).with_name('schema.sql').read_text())
    with connection(True) as db:
        if not db.execute('SELECT 1 FROM schema_version WHERE version=2').fetchone():
            db.execute('ALTER TABLE tasks ADD COLUMN started_at TEXT')
            db.execute('ALTER TABLE tasks ADD COLUMN completed_at TEXT')
            # Recover existing completion times from history, or last update as fallback.
            db.execute("""UPDATE tasks SET completed_at=COALESCE(
                (SELECT MAX(created_at) FROM task_changes WHERE task_id=tasks.id
                 AND json_extract(after_json,'$.status')='done'
                 AND json_extract(before_json,'$.status')!='done'), updated_at)
                WHERE status='done'""")
            db.execute("""UPDATE tasks SET started_at=(
                SELECT MIN(created_at) FROM task_changes WHERE task_id=tasks.id
                AND json_extract(after_json,'$.status') IN ('in_progress','waiting'))""")
            db.execute('CREATE TABLE task_notes (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), content TEXT NOT NULL, created_at TEXT NOT NULL)')
            db.execute('CREATE INDEX task_notes_task ON task_notes(task_id,created_at)')
            db.execute('CREATE INDEX task_changes_task ON task_changes(task_id,created_at)')
            db.execute('INSERT INTO schema_version VALUES(2)')


    with connection(True) as db:
        columns = {r['name'] for r in db.execute('PRAGMA table_info(notifications)')}
        if 'deleted_at' not in columns:
            db.execute('ALTER TABLE notifications ADD COLUMN deleted_at TEXT')
        db.execute('INSERT OR IGNORE INTO schema_version VALUES(3)')
        if 'merged_into' not in {r['name'] for r in db.execute('PRAGMA table_info(tasks)')}:
            db.execute('ALTER TABLE tasks ADD COLUMN merged_into TEXT REFERENCES tasks(id)')
        db.execute('INSERT OR IGNORE INTO schema_version VALUES(4)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=5').fetchone():
            from .classification import migrate_suggestions
            migrate_suggestions(db)
            db.execute('INSERT INTO schema_version VALUES(5)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=6').fetchone():
            db.execute("""UPDATE classification_suggestions SET state='rejected'
                WHERE kind='tag' AND state='pending' AND NOT EXISTS
                (SELECT 1 FROM classification_labels l WHERE l.kind='tag' AND l.normalized=classification_suggestions.normalized)""")
            db.execute('INSERT INTO schema_version VALUES(6)')


        if not db.execute('SELECT 1 FROM schema_version WHERE version=7').fetchone():
            db.execute('CREATE TABLE boards (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL)')
            db.execute("INSERT INTO boards(name,created_at) VALUES('첫 번째 보드',?)", (now(),))
            # Only completed tasks on closed boards need explicit membership.
            db.execute('ALTER TABLE tasks ADD COLUMN archived_board_id INTEGER REFERENCES boards(id)')
            db.execute("""CREATE TRIGGER return_to_current_board AFTER UPDATE OF status ON tasks
                WHEN NEW.archived_board_id IS NOT NULL AND NEW.status != 'done'
                BEGIN UPDATE tasks SET archived_board_id=NULL WHERE id=NEW.id; END""")
            db.execute('INSERT INTO schema_version VALUES(7)')


        if not db.execute('SELECT 1 FROM schema_version WHERE version=8').fetchone():
            db.execute('ALTER TABLE boards ADD COLUMN start_date TEXT')
            db.execute('ALTER TABLE boards ADD COLUMN end_date TEXT')
            db.execute('ALTER TABLE boards ADD COLUMN closed_at TEXT')
            db.execute("""UPDATE boards SET closed_at=(
                SELECT newer.created_at FROM boards newer WHERE newer.id>boards.id ORDER BY newer.id LIMIT 1
            )""")
            db.execute('CREATE UNIQUE INDEX one_active_board ON boards((1)) WHERE closed_at IS NULL')
            db.execute('INSERT INTO schema_version VALUES(8)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=9').fetchone():
            db.execute("ALTER TABLE boards ADD COLUMN description TEXT NOT NULL DEFAULT ''")
            db.execute('INSERT INTO schema_version VALUES(9)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=10').fetchone():
            db.execute('ALTER TABLE tasks ADD COLUMN viewed_at TEXT')
            db.execute('UPDATE tasks SET viewed_at=?', (now(),))
            db.execute('INSERT INTO schema_version VALUES(10)')


    # Rebuild once to allow standalone tasks without synthetic mail or analysis rows.
    with connection() as db:
        db.execute('PRAGMA foreign_keys=OFF')
        db.execute('BEGIN IMMEDIATE')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=11').fetchone():
            ddl = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='tasks'").fetchone()[0]
            objects = db.execute("""SELECT sql FROM sqlite_master WHERE tbl_name='tasks'
                AND type IN ('index','trigger') AND sql IS NOT NULL""").fetchall()
            ddl = ddl.replace('CREATE TABLE tasks ', 'CREATE TABLE tasks_v11 ', 1)
            for column in ('mail_id','run_id'):
                ddl = ddl.replace(column+' TEXT NOT NULL REFERENCES',column+' TEXT REFERENCES')
            db.execute(ddl)
            db.execute('INSERT INTO tasks_v11 SELECT * FROM tasks')
            db.execute('DROP TABLE tasks')
            db.execute('ALTER TABLE tasks_v11 RENAME TO tasks')
            for obj in objects:
                db.execute(obj[0])
            db.execute("ALTER TABLE tasks ADD COLUMN description TEXT NOT NULL DEFAULT ''")
            if db.execute('PRAGMA foreign_key_check').fetchone():
                raise RuntimeError('Invalid task references')
            db.execute('INSERT INTO schema_version VALUES(11)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=12').fetchone():
            db.execute('ALTER TABLE tasks ADD COLUMN board_position INTEGER')
            db.execute("""CREATE TRIGGER clear_board_position AFTER UPDATE OF status, priority ON tasks
                WHEN OLD.board_position IS NOT NULL AND (NEW.priority != OLD.priority OR
                  (NEW.status != OLD.status AND NOT (OLD.status IN ('waiting','in_progress')
                    AND NEW.status IN ('waiting','in_progress'))))
                BEGIN UPDATE tasks SET board_position=NULL WHERE id=NEW.id; END""")
            db.execute('INSERT INTO schema_version VALUES(12)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=13').fetchone():
            # Standalone tasks can have deadlines without a source email.
            if any(col['name']=='mail_id' and col['notnull'] for col in db.execute('PRAGMA table_info(notifications)')):
                db.execute("""CREATE TABLE notifications_v13 (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
                    mail_id TEXT REFERENCES mails(id), payload TEXT NOT NULL, read_at TEXT, created_at TEXT NOT NULL,
                    deleted_at TEXT)""")
                db.execute("""INSERT INTO notifications_v13 SELECT id,event_key,type,mail_id,payload,
                    read_at,created_at,deleted_at FROM notifications""")
                db.execute('DROP TABLE notifications')
                db.execute('ALTER TABLE notifications_v13 RENAME TO notifications')
            db.execute("""CREATE TRIGGER retire_deadline AFTER UPDATE OF status,due_at,merged_into,archived_board_id ON tasks
                WHEN OLD.due_at IS NOT NULL AND (NEW.due_at IS NOT OLD.due_at OR NEW.status IN ('done','cancelled')
                      OR NEW.merged_into IS NOT NULL OR NEW.archived_board_id IS NOT NULL)
                BEGIN UPDATE notifications SET deleted_at=CURRENT_TIMESTAMP,event_key='retired:'||id
                WHERE event_key='due:'||OLD.id||':'||OLD.due_at; END""")
            db.execute('INSERT INTO schema_version VALUES(13)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=14').fetchone():
            from . import board_feed
            board_feed.install(db)
            db.execute('INSERT INTO schema_version VALUES(14)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=15').fetchone():
            # Replay status transitions so waiting never starts work and
            # returning to todo resets the start without erasing history.
            starts = {}
            for change in db.execute("""SELECT task_id, json_extract(before_json,'$.status') AS previous,
                    json_extract(after_json,'$.status') AS following,
                    COALESCE(json_extract(after_json,'$.updated_at'),created_at) AS stamp
                    FROM task_changes
                    WHERE json_extract(before_json,'$.status') != json_extract(after_json,'$.status')
                    ORDER BY task_id,created_at,rowid"""):
                tid = change['task_id']
                if change['following'] == 'todo' or (tid not in starts and change['previous'] == 'todo'):
                    starts[tid] = None
                if change['following'] == 'in_progress' and tid in starts and not starts[tid]:
                    starts[tid] = change['stamp']
            db.executemany('UPDATE tasks SET started_at=? WHERE id=? AND started_at IS NOT ?',
                           ((start, tid, start) for tid, start in starts.items()))
            db.execute('INSERT INTO schema_version VALUES(15)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=16').fetchone():
            db.execute('ALTER TABLE task_comments ADD COLUMN edited_at TEXT')
            db.execute('INSERT INTO schema_version VALUES(16)')
        if not db.execute('SELECT 1 FROM schema_version WHERE version=17').fetchone():
            # Keep the newest event (including a user's dismissal) per active
            # question set. Older rows remain for SSE and push cursor continuity.
            db.execute("""UPDATE notifications
                SET event_key='reply:'||json_extract(payload,'$.workflow_id')||':input'
                WHERE id IN (
                    SELECT MAX(n.id) FROM notifications n
                    JOIN workflows w ON w.id=json_extract(n.payload,'$.workflow_id')
                    WHERE n.type='reply.input_required' AND w.status IN ('waiting_user','planning')
                    GROUP BY w.id
                )""")
            db.execute("""UPDATE notifications SET deleted_at=?
                WHERE type='reply.input_required' AND deleted_at IS NULL
                AND event_key IS NOT ('reply:'||json_extract(payload,'$.workflow_id')||':input')""", (now(),))
            db.execute("""CREATE TRIGGER retire_reply_input AFTER UPDATE OF status ON workflows
                WHEN OLD.status IN ('waiting_user','planning')
                 AND NEW.status NOT IN ('waiting_user','planning')
                BEGIN UPDATE notifications SET deleted_at=COALESCE(deleted_at,CURRENT_TIMESTAMP),
                    event_key='retired:'||id WHERE event_key='reply:'||NEW.id||':input'; END""")
            db.execute('INSERT INTO schema_version VALUES(17)')


def enqueue(db, kind, entity_id, payload):
    job_id = uid()
    db.execute('INSERT INTO jobs(id,kind,entity_id,payload,available_at,created_at) VALUES(?,?,?,?,?,?)',
               (job_id, kind, entity_id, dump(payload), time.time(), now()))
    return job_id


def notify(db, event, mail_id, key, **payload):
    data = {'mail_id': mail_id, 'created_at': now(), **payload}
    db.execute('INSERT OR IGNORE INTO notifications(event_key,type,mail_id,payload,created_at) VALUES(?,?,?,?,?)',
               (key, event, mail_id, dump(data), now()))


def history(db, workflow_id, kind, snapshot):
    db.execute('INSERT INTO workflow_history VALUES(?,?,?,?,?)', (uid(), workflow_id, kind, dump(snapshot), now()))
