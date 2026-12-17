# Backend

FastAPI 사용자 API와 SQLite 영속 작업 큐를 제공한다. 실행 기준 경로는 저장소 루트다.

```sh
.venv/bin/python -m uvicorn back.main:app --host 127.0.0.1 --port 8000
```

DB 기본값은 `data/orbit.db`다. 앱 시작 시 `schema.sql`을 적용하며 기존 데이터는 삭제하지 않는다. `schema.sql`은 version 1의 기준 스키마다. `db.initialize()`는 기존 버전을 확인해 v17까지 순차 적용한다. v2에서 작업 시각과 진행 메모를 도입했고 v15에서 회신 대기 및 할 일 복귀 이력에 따라 작업 시작 시각을 보정한다. v16에서 댓글의 수정 시각을 추가하고 v17에서 답장별 중복 알림을 정리한다. 버전을 기록하므로 재시작 시 중복 적용하지 않는다. 이후 변경도 버전별 migration으로 추가한다. 기존 데모의 `data/workspace.db`는 사용하지 않는다.

`main.py`는 라우팅, `models.py`는 입력 검증, `contracts.py`는 Agent 응답 검증/오타 매핑, `service.py`는 사용자 동작의 트랜잭션, `worker.py`는 작업 실행·재시도·복구를 담당한다. API 프로세스 안에서 비동기 worker 하나를 실행하므로 **uvicorn worker는 1개**로 실행한다. HTTP 호출 중에는 DB 트랜잭션을 유지하지 않는다.

실행 가능한 API 계약은 `/docs`와 `/openapi.json`에서 확인한다. 주요 API와 상태 변경 규칙은 [구현 구조와 검증](../docs/12-implementation-map.md)을 참고한다.

외부 수신 연동은 `POST /internal/mail-ingest`와 `Authorization: Bearer <MAIL_INGEST_TOKEN>`을 사용한다. 개발 화면은 `POST /api/demo/ingest`를 사용한다. 예시:

```sh
curl -X POST http://127.0.0.1:8000/internal/mail-ingest \
  -H 'Authorization: Bearer local-ingest-token' \
  -H 'Content-Type: application/json' \
  --data-binary @docs/examples/mail-ingest.json
```

`AGENT_BASE_URL`과 `AGENT_TOKEN`은 기존 Agent의 `/internal/analyze`, `/internal/reply-plan`, `/internal/reply-draft` 연결에 사용한다. 현재 발송 경로 `/mock/send`는 목업 전용이다. 발송 주소는 MAIL_SEND_BASE_URL과 MAIL_SEND_TOKEN으로 Agent 주소와 분리되어 있다. 실제 발송을 연결할 때 /mock/send 호출을 실제 서비스 어댑터로 교체한다. 실제 외부 SMTP 발송 기능과 로그인 기능은 이 MVP에 포함하지 않는다.
