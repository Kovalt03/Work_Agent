# O'Navi 로컬 운영과 보안

## 실행과 설정

[설치](../README.md#설치와-실행) 후 저장소 루트에서 실행합니다. Windows에서는 [PowerShell 실행 안내](12-implementation-map.md#설치와-검증)를 참고하세요. Backend는 내장 작업자가 있으므로 Uvicorn 프로세스 하나를 사용합니다.

[설정 예시](../.env.example)는 자동으로 로드되지 않습니다. 실행 전에 해당 프로세스 환경에 값을 설정합니다. 상대 경로는 실행 디렉터리가 기준입니다.

| 환경 변수 | 기본값과 용도 |
| --- | --- |
| APP_ENV | local만 허용합니다. 다른 값은 시작 시 거부합니다. |
| DATABASE_PATH | data/orbit.db |
| MOCK_DATABASE_PATH | server/mock-outbox.db |
| AGENT_BASE_URL · MAIL_SEND_BASE_URL | 각각 http://127.0.0.1:8001 입니다. 분석과 발송 주소는 따로 설정합니다. |
| AGENT_TOKEN · MAIL_SEND_TOKEN | 기본값은 local-agent-token입니다. 목업은 두 요청 모두 AGENT_TOKEN으로 검사합니다. |
| MAIL_INGEST_TOKEN | local-ingest-token입니다. 외부 수신 API에 사용합니다. |
| AGENT_TIMEOUT_SECONDS | 30초입니다. 작업 임대 시간에는 60초를 더합니다. |
| WORKER_ENABLED | 기본 true입니다. 끄면 큐 처리와 웹 푸시 작업자가 함께 멈춥니다. |
| WEB_PUSH_CONTACT | 기본 mailto:orbit@example.com입니다. 실제 푸시를 사용할 때 연락처를 지정합니다. |

## 접근 범위

- 개발 서버는 127.0.0.1에 바인딩합니다. 로그인, 사용자별 접근 제어와 댓글 소유권 검사가 없습니다. 개발 기본 토큰은 공개된 값입니다. 공유망이나 인터넷에 노출하지 마세요.
- Backend는 Host로 127.0.0.1, localhost, 테스트용 testserver를 허용합니다. Origin이 있으면 HTTP localhost 또는 127.0.0.1의 5173·8000 포트만 허용합니다. POST·PUT·PATCH·DELETE 본문은 최대 2 MiB입니다.
- 웹 푸시는 선택 사항이며 브라우저 공급자와 외부 통신합니다. [구독과 키 관리](../README.md#브라우저-알림)를 확인하세요. DB, 백업, 구독 정보, data/webpush-keys.json과 승인 원문을 저장소에 올리지 않습니다.

## 백업과 복구

1. 업데이트 전에 서비스를 종료하고 SQLite 백업 API로 업무 DB와 목업 발신함을 각각 보관합니다. WAL 사용 중에는 DB 본체만 복사하면 최근 변경이 빠질 수 있습니다. 웹 푸시 키도 별도로 보호합니다.
2. 복원 검증은 복사본과 별도 경로에서 진행합니다. 각 DB에 PRAGMA integrity_check를 실행하고 업무 DB의 PRAGMA foreign_key_check 결과를 확인합니다. WORKER_ENABLED=false로 시작하면 자료를 점검하는 동안 대기 작업을 실행하지 않습니다. 시작 시 스키마 이관은 실행됩니다.
3. 최근 승인과 발신함의 delivery_id를 대조합니다. 접수 여부가 불확실한 발송은 재전송하지 않습니다. 확인 후 작업자를 활성화해 재시작합니다.

## 장애 확인

| 증상 | 확인할 곳 |
| --- | --- |
| 화면이 열리지 않음 | 5173·8000·8001 포트와 프론트 패키지 설치 상태 |
| API 준비 확인 | GET /health/ready는 DB 접근을 검사합니다. 목업 연결이나 발송 성공까지 검사하지 않습니다. |
| 분석이 계속 대기함 | 작업자 활성화, jobs의 status·available_at·lease_until, 목업 주소와 토큰 |
| 생성 실패·발송 결과 불명 | [재시도 범위](02-architecture.md#영속-큐와-복구)와 [답장 복구](08-reply-workflow.md) |
| DB_UNAVAILABLE | DB 경로·권한·잠금·남은 공간과 SQLite 오류 로그 |
