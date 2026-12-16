PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO schema_version VALUES (1);
CREATE TABLE IF NOT EXISTS mails (
 id TEXT PRIMARY KEY, source TEXT NOT NULL, external_mail_id TEXT NOT NULL,
 payload TEXT NOT NULL, payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
 applied_run_id TEXT, created_at TEXT NOT NULL, UNIQUE(source,external_mail_id)
);
CREATE TABLE IF NOT EXISTS jobs (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, entity_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'queued', payload TEXT NOT NULL,
 attempt INTEGER NOT NULL DEFAULT 0, run_id TEXT, available_at REAL NOT NULL,
 lease_until REAL, error TEXT, created_at TEXT NOT NULL, finished_at TEXT
);
CREATE INDEX IF NOT EXISTS jobs_ready ON jobs(status,available_at);
CREATE TABLE IF NOT EXISTS analysis_runs (
 id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), mail_id TEXT NOT NULL REFERENCES mails(id),
 status TEXT NOT NULL, result TEXT, error TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
 id TEXT PRIMARY KEY, mail_id TEXT NOT NULL REFERENCES mails(id), run_id TEXT NOT NULL REFERENCES analysis_runs(id),
 item_index INTEGER NOT NULL, content TEXT NOT NULL, priority TEXT NOT NULL CHECK(priority IN ('P0','P1','P2','P3')),
 status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','in_progress','waiting','done','cancelled')),
 due_at TEXT, needs_review INTEGER NOT NULL, extraction TEXT NOT NULL, priority_result TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(run_id,item_index)
);
CREATE TABLE IF NOT EXISTS task_changes (
 id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), before_json TEXT NOT NULL,
 after_json TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflows (
 id TEXT PRIMARY KEY, mail_id TEXT NOT NULL REFERENCES mails(id), status TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, items TEXT NOT NULL DEFAULT '[]',
 questions TEXT NOT NULL DEFAULT '[]', answers TEXT NOT NULL DEFAULT '{}', draft_id TEXT,
 error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS active_workflow ON workflows(mail_id)
 WHERE status NOT IN ('sent','cancelled');
CREATE TABLE IF NOT EXISTS drafts (
 id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES workflows(id), version INTEGER NOT NULL DEFAULT 1,
 recipients TEXT NOT NULL, cc TEXT NOT NULL DEFAULT '[]', subject TEXT NOT NULL, body TEXT NOT NULL,
 covered_task_ids TEXT NOT NULL, task_versions TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflow_history (
 id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES workflows(id), kind TEXT NOT NULL,
 snapshot TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deliveries (
 id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES workflows(id), draft_id TEXT NOT NULL REFERENCES drafts(id),
 draft_version INTEGER NOT NULL, status TEXT NOT NULL, snapshot TEXT NOT NULL,
 snapshot_hash TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE, provider_id TEXT,
 error TEXT, created_at TEXT NOT NULL, submitted_at TEXT, UNIQUE(draft_id,draft_version)
);
CREATE TABLE IF NOT EXISTS notifications (
 id INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
 mail_id TEXT NOT NULL REFERENCES mails(id), payload TEXT NOT NULL, read_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS idempotency (
 scope TEXT NOT NULL, key TEXT NOT NULL, payload_hash TEXT NOT NULL, response TEXT NOT NULL,
 PRIMARY KEY(scope,key)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
 endpoint TEXT PRIMARY KEY, subscription TEXT NOT NULL, cursor INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt REAL NOT NULL DEFAULT 0, last_error TEXT
);

CREATE TABLE IF NOT EXISTS task_links (
 id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES tasks(id),
 target_id TEXT NOT NULL REFERENCES tasks(id), kind TEXT NOT NULL CHECK(kind IN ('related','sequence','child')),
 created_at TEXT NOT NULL, CHECK(source_id != target_id), UNIQUE(source_id,target_id,kind)
);
CREATE TABLE IF NOT EXISTS task_merges (
 id TEXT PRIMARY KEY, primary_id TEXT NOT NULL REFERENCES tasks(id), snapshot TEXT NOT NULL, created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classification_labels (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('tag','project')), name TEXT NOT NULL,
 normalized TEXT NOT NULL, UNIQUE(kind,normalized)
);
CREATE TABLE IF NOT EXISTS task_classifications (
 task_id TEXT NOT NULL REFERENCES tasks(id), label_id TEXT NOT NULL REFERENCES classification_labels(id),
 PRIMARY KEY(task_id,label_id)
);
CREATE TABLE IF NOT EXISTS classification_suggestions (
 id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), kind TEXT NOT NULL CHECK(kind IN ('tag','project')),
 name TEXT NOT NULL, normalized TEXT NOT NULL, reason TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected')),
 created_at TEXT NOT NULL, UNIQUE(task_id,kind,normalized)
);

CREATE TABLE IF NOT EXISTS reply_task_links (
 workflow_id TEXT PRIMARY KEY REFERENCES workflows(id),
 task_ids TEXT NOT NULL,
 resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS task_comments (
 id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
 author TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_by_task ON task_comments(task_id,created_at);
