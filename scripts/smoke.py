"""Exercise the running local servers using generated test mail only."""
import json
import time
import uuid
from pathlib import Path
import httpx

ROOT = Path(__file__).resolve().parents[1]


def wait_for(read, predicate, timeout=20):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        value = read()
        if predicate(value):
            return value
        time.sleep(.25)
    raise AssertionError('Operation did not complete before timeout')


def main():
    with httpx.Client(base_url='http://127.0.0.1:8000', timeout=10) as c:
        assert c.get('/health/ready').status_code == 200
        assert httpx.get('http://127.0.0.1:5173').status_code == 200
        sample = json.loads((ROOT / 'server/fixtures/mails.json').read_text())[0]
        sample['external_mail_id'] = 'smoke-' + str(uuid.uuid4())
        sample['subject'] = '[연동 검증] ' + sample['subject']
        response = c.post('/internal/mail-ingest', json=sample, headers={'Authorization':'Bearer local-ingest-token'})
        assert response.status_code == 202, response.text
        mid = response.json()['mail_id']
        def get_workflow():
            return next((w for w in c.get('/api/reply-workflows').json()['items'] if w['mail_id']==mid), None)
        w = wait_for(get_workflow, lambda w: w and w['status']=='waiting_user')
        response = c.put(f"/api/reply-workflows/{w['id']}/answers", json={
            'expected_version':w['version'], 'answers':[{'question_id':q['question_id'], 'value':'화요일 오후 2시 / 담당자 김민수', 'unknown':False} for q in w['questions']]})
        assert response.status_code == 200, response.text
        w = wait_for(get_workflow, lambda w: w['status']=='draft_ready')
        d = w['current_draft']
        response = c.patch(f"/api/reply-drafts/{d['id']}", json={'expected_version':d['version'],'body':'안녕하세요. 화요일 오후 2시 미팅 가능합니다. 담당자는 김민수입니다. 감사합니다.'})
        assert response.status_code == 200, response.text
        w = response.json(); d = w['current_draft']
        response = c.post(f"/api/reply-drafts/{d['id']}/approve-and-send", headers={'Idempotency-Key':str(uuid.uuid4())}, json={
            'expected_draft_version':d['version'],'expected_workflow_version':w['version'],
            'task_versions':d['task_versions'], 'completion_actions':[{'task_id':tid,'after_send':'unchanged'} for tid in d['covered_task_ids']]})
        assert response.status_code == 202, response.text
        w = wait_for(get_workflow, lambda w: w['status']=='sent')
        assert w['delivery']['snapshot']['body'] == d['body']
        assert c.post('/api/deliveries/'+w['delivery']['id']+'/resolve',
                      json={'complete':d['task_versions']}).status_code == 200
        with c.stream('GET', '/api/events?after=0') as stream:
            first_event = next(line for line in stream.iter_lines() if line.startswith('data:'))
            assert json.loads(first_event[5:])['notification_id']
        assert all(t['status']=='done' for t in c.get('/api/tasks').json()['items'] if t['mail_id']==mid)
        print('PASS: HTTP ingest → Agent → SQLite → questions → edited draft → approval → mock delivery → task completion; SSE replay; Vite serving')
        print('The generated test mail remains in the local MVP for inspection. No external email was sent.')


if __name__ == '__main__':
    main()
