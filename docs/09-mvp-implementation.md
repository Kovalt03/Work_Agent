# 실행 가능한 MVP 구현 범위

React(front) → FastAPI Backend(back) → Mock Agent(server), Backend → SQLite를 연결했다. 기존 Agent/Ollama는 목업 경계 뒤에 연결할 수 있다. 기본 설계는 목표 구조이며 이 문서와 실행 API `/docs`가 현재 구현 범위를 나타낸다.

## 구현된 흐름

1. 테스트 메일 입력 또는 내부 ingest API에서 원문·작업·수신 알림을 원자적으로 저장한다.
2. DB worker가 HTTP로 목업 Agent를 호출하고 검증된 업무 카드를 저장한다.
3. 답장 계획으로 수동 처리와 회신 가능한 업무를 구별하고 필요한 정보를 질문한다.
4. 사용자 답변이 모이면 초안을 생성한다. 정보가 충분하면 질문을 건너뛴다.
5. 사용자가 초안·수신자를 편집하고 저장한 뒤 최신 버전을 승인한다.
6. 불변 승인 snapshot과 delivery 작업을 저장하고 목업 발신함에 전송한다.
7. 접수 성공이면 승인된 업무 상태(done/waiting/unchanged)를 적용한다.

## 저장 구조

`back/schema.sql`에 mails, jobs, analysis_runs, tasks, task_changes, workflows, drafts, workflow_history, deliveries, notifications, idempotency 테이블을 정의했다. 질문·답변·첨부 메타데이터와 분석 원본은 관련 행의 JSON 필드로 보존한다. 목표 설계의 개별 질문/답변/첨부 테이블은 MVP에서 합쳤다. 승인 snapshot은 deliveries에 저장하며 별도 approvals 테이블 대신 사용한다.

SQLite는 WAL·외래키·짧은 BEGIN IMMEDIATE 트랜잭션을 사용한다. 업무 수정과 승인에 version 검증을 적용한다. 기존 데모 DB와 분리되어 있으며 프로세스 재시작 후 내용이 유지된다.

## 목표 설계와 차이

| 항목 | 현재 MVP |
| --- | --- |
| Agent | 고정 목업 응답. 실제 LLM/정책 구현 없음 |
| 발송 | mock-outbox.db에 저장. 외부 SMTP 발송 없음 |
| 인증 | localhost 전용 개발 모드, 내부 토큰·Origin·Host 검사. 사용자 로그인 없음 |
| 처리 규모 | API 1개 프로세스와 내장 worker 1개, 전체 목록 조회 및 프론트 필터. 페이지네이션 없음 |
| 작업 복구 | 제한 3회 재시도와 lease 회수. send_unknown 자동 재전송 금지 |
| 상대 날짜 | 목업의 오늘 표현은 기준 시각+3시간. 실제 정책 날짜 해석 아님 |
| 업무 편집 | content/priority/status/due_at/needs_review 적용값을 수정, 분석 원본 JSON은 보존. override 복원 API는 없음 |
| 초안 편집 | 수신자·제목·본문 UI, API는 cc도 지원. 첨부 발신 없음 |
| 초안 이력 | 변경 전 초안과 생성 응답, 사용자 답변 snapshot 저장 |
| 재분석 | 후보 분석 결과를 메일 상세에 표시, 기존 업무 유지 |
| 추가 회신 | 최초 메일당 workflow 자동 생성. 취소 후 재개/새 회신 API는 후속 범위 |
| 알림 | SQLite 영속 이벤트, SSE 재생 및 5초 조회 병행 |
| 취소 | 발송 승인 전 workflow 취소 가능. 발송 요청 후 취소 불가 |
| 배달 보장 | sent는 목업 서버 접수. 실제 수신·열람을 의미하지 않음 |

운영 배포를 위해서는 세션 인증, 실메일 발송 어댑터, 네트워크 경계, 목록 페이지네이션, 마이그레이션·백업 운영을 추가한다. `APP_ENV=production` 실행은 거부한다.

## 검증

`back/tests/test_flow.py`는 실제 FastAPI 앱과 SQLite 임시 DB, HTTP ASGI transport로 목업 앱을 연결한다. 정상 흐름, 승인 전 발송 없음, 수정한 초안 발송, 중복 수신과 충돌, 업무 0개, 수동 작업, 미확인 답변, 버전 충돌, 재분석 보존, 계약 오류, 인증·입력 검증, 불확실 발송 재시도 금지, lease 회수를 검증한다.

`python3 scripts/dev.py`로 세 프로세스를 동시에 실행한다. Ctrl+C로 모두 종료한다. 실제 Agent 교체 시 `back/contracts.py`와 `worker.call_agent`를 경계로 실제 계약을 맞춘다.

React 테스트는 명시적 확인 전 승인 비활성화, 초안 편집 시 확인 무효화, 저장 후 최신 버전으로 승인하는 동작을 검증한다. 실행은 `npm test --prefix front`이다. `scripts/smoke.py`는 실행 중인 세 서비스를 실제 HTTP로 연결하여 전체 흐름과 SSE 재생을 검증하며 생성한 가상 메일은 확인용으로 로컬에 남긴다.

## 업무 진행 관리 확장

카드에서 할 일(todo), 진행 중(in_progress), 회신 대기(waiting), 완료(done), 제외(cancelled)를 직접 선택한다. 시작·완료 처리·다시 진행 버튼도 제공한다. 진행 현황에는 상태별 건수와 완료율을 표시한다. 완료율은 완료 건수 / 제외되지 않은 전체 건수이며 데이터가 없으면 0%다. 실제 업무 상태와 답장 정보 필요·초안 승인 대기는 별도로 표시한다.

처음 진행 중 또는 회신 대기로 전환될 때 started_at을 기록하고, 완료로 바뀔 때 completed_at을 기록한다. 완료 상태를 반복 저장해도 완료 시각과 version을 갱신하지 않는다. 재개하거나 제외하면 현재 completed_at을 비우며 이전 시각은 변경 이력에 보존한다. 할 일에서 바로 완료하는 경우 시작 시각을 임의 생성하지 않는다. 승인된 답장 전송으로 완료·회신 대기가 되는 경우에도 동일한 규칙을 적용한다.

POST /api/tasks/{id}/notes는 {content}를 받고 201로 저장된 메모를 반환한다. 메모는 1~5,000자이며 공백만 있는 입력은 거부한다. GET /api/tasks/{id}/history는 kind=change인 상태/수정 이력(before, after)과 kind=note인 진행 메모(content)를 최신순으로 반환한다. 메모는 원문 변경·삭제를 제공하지 않으며 추가 메모로 정정한다. 메모만 남겨도 task version·초안·분석 작업은 변경되지 않는다.

DB version 2는 시작 시 기존 데이터를 유지한 채 적용한다. 기존 완료 업무는 완료 전환 이력의 시각을 복구하고, 이력이 없으면 기존 updated_at을 대체값으로 사용한다. 따라서 이력이 없는 기존 업무의 완료 시각은 정확한 완료 시점이 아닐 수 있다. 마이그레이션 전 로컬 DB는 SQLite backup API로 백업한다. 신규 변경은 실제 전환 시각을 기록한다.

발송 대기·진행·결과 미확정 상태에서의 업무 변경 제한은 유지한다. 진행 메모는 발송 내용을 바꾸지 않으므로 추가할 수 있다.

## 후속 자동 관리 설계와의 구분

[업무 수명주기 자동 관리](10-task-lifecycle-policy.md)는 다음 단계 설계다. 현재 코드에는 후속 메일의 업무 연결·자동 휴면·자동 보관·기간 평가 스케줄러가 없으며, 7일·30일 제안 정책도 동작하지 않는다. 현재 구현된 수동 상태 관리와 메모는 향후 자동 판단을 수정하는 보조 수단으로 유지한다.
