"""Load the five deterministic fixture mails; repeated calls are idempotent."""
import json
from pathlib import Path
import httpx

samples = json.loads((Path(__file__).resolve().parents[1] / 'server/fixtures/mails.json').read_text())
with httpx.Client(base_url='http://127.0.0.1:8000', timeout=10) as client:
    for sample in samples:
        response = client.post('/api/demo/ingest', json=sample)
        response.raise_for_status()
        print(('Exists: ' if response.json()['duplicate'] else 'Added: ') + sample['subject'])
