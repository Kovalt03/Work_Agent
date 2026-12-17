"""Local sample mail catalog and repeatable, transactional demo batches."""
import json
from . import config, service
from .db import connection, now
from .models import Mail

PROJECTS = ['올리브영', '대한통운', '푸드빌', '제일제당', '온라인몰 개편', '고객센터',
            '신규 입점', '정산 자동화', '멤버십', '물류센터', '파트너 포털', '매장 운영']
# Each line becomes one task in the fixture agent.
SCENARIOS = [
    ('일정 조율', '착수 회의', '다음 주 착수 회의가 가능한 시간을 알려주세요.'),
    ('계약 검토', '계약서 수정', '오늘 계약서의 자동 연장 조항을 검토해 주세요.\n수정본을 법무팀에 전달해 주세요.'),
    ('장애 대응', '로그인 장애', '로그인 장애 원인을 조사하고 복구해 주세요.'),
    ('자료 요청', '주간 실적', '주간 실적 자료를 공유해 주세요.'),
    ('정산', '세금계산서', '지난달 세금계산서 수신 여부를 확인해 주세요.'),
    ('기획', '요구 사항 정리', '신규 기능의 필수 요구 사항을 정리해 주세요.\n기획 문서 링크를 알려주세요.'),
    ('디자인', '시안 검토', '오늘 모바일 시안의 버튼 배치를 검토해 주세요.'),
    ('개발', '검색 개선', '검색 결과 정렬 기능을 구현해 주세요.'),
    ('품질 검증', '통합 테스트', '주문부터 배송까지 통합 테스트를 진행해 주세요.'),
    ('배포', '배포 준비', '오늘 배포 전 점검표를 작성해 주세요.\n배포 담당자 정보를 알려주세요.'),
    ('승인', '예산 승인 요청', '추가 예산 승인 요청에 회신 부탁드립니다.'),
    ('고객 지원', '교환 정책', '교환 절차와 반품 가능 기간을 알려주세요.'),
    ('보고', '월간 성과', '월간 성과 보고서 작성을 부탁드립니다.'),
    ('교육', '신규 입사자 교육', '교육 자료 링크와 교육 일정을 알려주세요.'),
    ('운영', '재고 점검', '오늘 품절 예상 상품을 정리해 주세요.'),
    ('데이터 분석', '이탈 원인 분석', '결제 단계별 이탈 원인을 분석해 주세요.\n개선안을 두 가지 제안해 주세요.'),
    ('회의록', '협의 결과 공유', '회의록에 결정 사항과 후속 업무를 정리해 주세요.'),
    ('장애 대응', '배송 조회 장애', '배송 조회 장애의 영향 범위를 확인해 주세요.'),
    ('권한 관리', '계정 권한', '테스트 계정의 접근 권한을 확인해 주세요.'),
    ('구매', '견적 비교', '오늘 협력사별 견적 비교표를 작성해 주세요.'),
]
SENDERS = ['김서연', '이지훈', '박하늘', '최지우', '정민수', '한유진']


def example(index, stamp):
    tag, title, body = SCENARIOS[index % len(SCENARIOS)]
    project = PROJECTS[(index + index // len(SCENARIOS)) % len(PROJECTS)]
    sender = index % len(SENDERS)
    code = f'seed-{index+1:06d}'
    mail = Mail(source='demo-seed', external_mail_id=code, thread_id=code,
                received_at=stamp, sender={'name': SENDERS[sender], 'email': f'team{sender}@example.com'},
                to=['me@orbit.local'], subject=f'[{project}] {title} · {index+1}',
                body=body, message_id=f'<{code}@example.com>')
    return mail, {'project': project, 'tag': tag}


def samples():
    original = json.loads((config.ROOT / 'server' / 'fixtures' / 'mails.json').read_text())
    return original + [dict(example(i, original[0]['received_at'])[0].model_dump(mode='json'), source='demo')
                       for i in range(len(SCENARIOS))]


def seed(count, key):
    scope = 'demo-seed'
    with connection(True) as db:
        previous = service.idem_get(db, scope, key, count)
        if previous:
            return previous
        start = db.execute("SELECT COUNT(*) FROM mails WHERE source='demo-seed'").fetchone()[0]
        stamp = now()
        for index in range(start, start+count):
            mail, labels = example(index, stamp)
            service.ingest_in_transaction(db, mail, labels)
        response = {'queued': count, 'first': start+1, 'last': start+count}
        service.idem_put(db, scope, key, count, response)
        return response
