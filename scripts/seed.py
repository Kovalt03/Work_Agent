"""Load original fixtures or enqueue a repeatable batch of generated local mails."""
import argparse
import json
from pathlib import Path

import httpx


def main():
    parser = argparse.ArgumentParser(description='O’Navi 테스트 메일 추가')
    parser.add_argument('--count', type=int, help='생성할 메일 수 (1~500), 생략 시 기본 샘플 5건')
    parser.add_argument('--batch', default='default', help='같은 건수로 더 추가하려면 새 배치 이름 지정')
    args = parser.parse_args()
    if args.count is not None and not 1 <= args.count <= 500:
        parser.error('--count는 1~500 사이여야 합니다.')
    with httpx.Client(base_url='http://127.0.0.1:8000', timeout=30) as client:
        if args.count is not None:
            from hashlib import sha256
            batch = sha256(args.batch.encode()).hexdigest()
            response = client.post('/api/demo/seed', params={'count': args.count},
                                   headers={'Idempotency-Key': f'cli-{batch}-{args.count}'})
            response.raise_for_status()
            result = response.json()
            print(f"시드 {result['first']}~{result['last']}번 · {result['queued']}건 (같은 배치와 건수는 한 번만 등록)")
            return
        path = Path(__file__).resolve().parents[1] / 'server/fixtures/mails.json'
        for sample in json.loads(path.read_text()):
            response = client.post('/api/demo/ingest', json=sample)
            response.raise_for_status()
            print(('Exists: ' if response.json()['duplicate'] else 'Added: ') + sample['subject'])


if __name__ == '__main__':
    main()
