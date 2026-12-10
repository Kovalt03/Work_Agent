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
