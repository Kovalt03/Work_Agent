import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = Path(os.getenv('DATABASE_PATH', str(ROOT / 'data' / 'orbit.db')))
AGENT_URL = os.getenv('AGENT_BASE_URL', 'http://127.0.0.1:8001').rstrip('/')
MAIL_SEND_URL = os.getenv('MAIL_SEND_BASE_URL', 'http://127.0.0.1:8001').rstrip('/')
MAIL_SEND_TOKEN = os.getenv('MAIL_SEND_TOKEN', 'local-agent-token')
AGENT_TOKEN = os.getenv('AGENT_TOKEN', 'local-agent-token')
INGEST_TOKEN = os.getenv('MAIL_INGEST_TOKEN', 'local-ingest-token')
TIMEOUT = float(os.getenv('AGENT_TIMEOUT_SECONDS', '30'))
WORKER_ENABLED = os.getenv('WORKER_ENABLED', 'true').lower() == 'true'
# MVP is deliberately local-only. Add authenticated deployment before opening it to a network.
if os.getenv('APP_ENV', 'local') != 'local':
    raise RuntimeError('This MVP supports APP_ENV=local only.')
