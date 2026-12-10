# Orbit 데이터 모델

## 저장 원칙

SQLite는 Backend와 worker만 접근한다. UUID는 TEXT, UTC 시각은 고정 형식의 TEXT, boolean은 INTEGER 0/1, 원본/정규화 JSON은 TEXT로 저장한다. 각 연결에서 foreign_keys=ON을 적용하고 migration으로 스키마를 관리한다. 이 문서는 논리 모델이며 실행 가능한 migration은 구현 단계에서 작성한다.

## 관계

```mermaid
erDiagram
    mails ||--o{ attachments : contains
    mails ||--o{ analysis_jobs : analyzes
    analysis_jobs ||--|{ analysis_runs : attempts
    analysis_runs ||--o{ analysis_items : extracts
    analysis_items ||--o| tasks : materializes
    tasks ||--o{ task_changes : records
    mails ||--o{ notifications : announces
```

메일 1개에서 업무 0~N개가 생성된다. thread_id는 외부 대화 그룹이며 업무의 고유 키가 아니다.

## 테이블

### mails

| 컬럼 | 타입과 제약 | 의미 |
| --- | --- | --- |
| id | TEXT PK | 내부 메일 ID |
| source, external_mail_id | TEXT NOT NULL, 쌍으로 UNIQUE | 중복 수신 방지 |
| thread_id, received_id | TEXT nullable | 외부 대화·수신 식별자 |
| received_at, ingested_at | TEXT NOT NULL | 원본 수신·Backend 저장 시각 |
| sender_name, sender_department | TEXT nullable | 발신자 메타데이터 |
| sender_email | TEXT NOT NULL | 발신자 주소 |
| to_json | TEXT NOT NULL | 수신자 배열 |
| subject, body | TEXT NOT NULL | 원문 |
| payload_hash | TEXT NOT NULL | 정규화 입력 해시 |
| original_payload_json | TEXT NOT NULL | 수신 계약의 원본 데이터 |
| latest_job_id | TEXT nullable FK analysis_jobs | 최근 분석 요청 |
| applied_run_id | TEXT nullable FK analysis_runs | 최초 적용 결과, 업무 0개도 기록 |

최초 ingest 트랜잭션에서 mail을 먼저 삽입한 후 job/run을 만들고 latest_job_id를 갱신한다. 분석 상태는 latest_job 상태에서 계산하고 별도 mail 상태 문자열로 중복 저장하지 않는다. 최신 분석이 실패해도 이전 applied_run의 업무는 유지한다.

### attachments

id TEXT PK, mail_id TEXT NOT NULL FK, external_attachment_id TEXT NOT NULL, filename TEXT NOT NULL, content_type TEXT NOT NULL, size_bytes INTEGER NOT NULL CHECK >=0, sha256 TEXT nullable. UNIQUE(mail_id, external_attachment_id). 실제 파일 내용·경로는 저장하지 않는다.

### analysis_jobs

id TEXT PK, mail_id TEXT NOT NULL FK, trigger TEXT NOT NULL(`ingest`/`manual`), status TEXT NOT NULL, reference_time TEXT NOT NULL, current_run_id TEXT nullable FK analysis_runs, attempt_count INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 3, idempotency_key TEXT nullable, created_at TEXT NOT NULL, finished_at TEXT nullable, last_error_code TEXT nullable.

메일당 활성 job의 부분 UNIQUE 인덱스는 `(mail_id) WHERE status IN ('queued','running')`이다. 수동 재분석 멱등성은 `(mail_id,idempotency_key) WHERE idempotency_key IS NOT NULL` UNIQUE로 보장한다. 단일 사용자 전제이며 다중 사용자로 확장하면 actor_id가 키에 추가된다.

### analysis_runs

| 컬럼 | 타입과 제약 | 의미 |
| --- | --- | --- |
| id | TEXT PK | 실행 시도 ID |
| job_id | TEXT NOT NULL FK | 논리 분석 요청 |
| attempt_no | INTEGER NOT NULL | 1부터 증가, UNIQUE(job_id, attempt_no) |
| status | TEXT NOT NULL | queued/running/succeeded/failed/timed_out/abandoned |
| available_at | TEXT NOT NULL | 실행 가능 시각 |
| lease_owner, lease_expires_at, heartbeat_at | TEXT nullable | 실행권과 장애 복구 |
| started_at, finished_at | TEXT nullable | 실행 시각 |
| model, prompt_version, policy_version | TEXT nullable | 성공 응답의 버전 |
| request_json | TEXT NOT NULL | 실제 Agent 입력 snapshot |
| raw_response_json | TEXT nullable | 민감정보가 포함된 원본 응답 |
| normalized_response_json | TEXT nullable | 검증·adapter 변환 완료 응답 |
| error_code, error_message | TEXT nullable | 안전하게 정리된 오류 |

JSON이 아닌 오류 응답은 제한 길이의 진단 데이터로 별도 보관하거나 저장하지 않는다. raw_response_json 필드에 비 JSON을 넣지 않는다. 정상 저장 후 원본 응답은 사용자 API에서 그대로 노출하지 않고 정규화 결과를 제공한다.

### analysis_items

id TEXT PK, run_id TEXT NOT NULL FK, item_index INTEGER NOT NULL CHECK >=0, extraction_json TEXT NOT NULL, priority_result_json TEXT NOT NULL, created_at TEXT NOT NULL. UNIQUE(run_id,item_index). 성공 run의 요청들을 불변 데이터로 보존한다.

### tasks

| 컬럼 | 타입과 제약 | 의미 |
| --- | --- | --- |
| id | TEXT PK | 사용자 업무 ID |
| mail_id | TEXT NOT NULL FK | 원본 메일 |
| analysis_item_id | TEXT NOT NULL UNIQUE FK | 최초 생성 근거 |
| status | TEXT NOT NULL DEFAULT todo | 사용자 진행 상태 |
| assignee_name | TEXT nullable | 단일 사용자 MVP의 표시용 담당자, 권한 부여 기능 아님 |
| content_override | TEXT nullable | null이면 Agent content 사용 |
| priority_override | TEXT nullable | null이면 Agent priority 사용 |
| override_reason | TEXT nullable | 수동 우선순위 변경 사유 |
| has_due_at_override | INTEGER NOT NULL DEFAULT 0 | 마감 null 지정과 override 없음 구분 |
| due_at_override | TEXT nullable | 사용자 마감, 플래그 1일 때 null은 마감 제거 |
| needs_review_override | INTEGER nullable | null이면 Agent needs_review 사용 |
| version | INTEGER NOT NULL DEFAULT 1 | 낙관적 동시성 제어 |
| created_at, updated_at | TEXT NOT NULL | 생성·변경 시각 |

Agent 값은 analysis_items에서 읽고 override와 합쳐 effective 값을 계산한다. 목록 성능이 필요하면 importance, service_class 등의 조회용 컬럼을 추가하되 정규화 JSON과 같은 트랜잭션에서 관리한다. P0~P3와 status는 CHECK 제약으로 범위를 제한한다.

### task_changes

id TEXT PK, task_id TEXT NOT NULL FK, actor_type TEXT NOT NULL(`user`/`system`), actor_id TEXT NOT NULL, before_json TEXT NOT NULL, after_json TEXT NOT NULL, changed_fields_json TEXT NOT NULL, reason TEXT nullable, created_at TEXT NOT NULL. 사용자 변경 및 최초 생성 기록을 남긴다. 변경 이력은 일반 업무 수정 API로 수정하지 못한다.

### notifications

id INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL UNIQUE, type TEXT NOT NULL, mail_id TEXT NOT NULL FK, job_id TEXT nullable FK, run_id TEXT nullable FK, payload_json TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT nullable.

수신 event_key는 `mail:{id}:received`, job 종료 이벤트는 `job:{id}:terminal`이다. 재시도마다 실패 알림을 만들지 않고 최종 실패에서만 만든다. 분석 성공·검토 대기·최종 실패는 한 job당 하나의 terminal 이벤트만 허용한다. 읽음은 read_at으로 관리하며 event payload는 불변이다.

### sessions

id_hash TEXT PK, actor_id TEXT NOT NULL, csrf_token_hash TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL. 원본 세션 토큰은 DB나 로그에 저장하지 않는다. 이 테이블은 단일 사용자 운영 인증 구현에 필요하며 개발용 인증 생략 모드에서는 사용하지 않는다.

## 인덱스와 트랜잭션

목록 인덱스는 mails(received_at,id), mails(source,thread_id), analysis_jobs(mail_id,created_at), analysis_runs(status,available_at), analysis_runs(lease_expires_at), tasks(status,updated_at), task_changes(task_id,created_at), notifications(read_at,id)이다. 제목·본문 검색은 MVP에서 제한된 LIKE 검색으로 시작하고 필요하면 별도 전문 검색을 설계한다.

원자적 단위:

1. ingest: mail + attachments + job + 첫 run + mail.latest_job_id + 수신 notification.
2. 결과 반영: 현재 run/lease 확인 + items 저장 + run/job 종료 + 최초 tasks 생성과 이력 + applied_run_id + terminal notification.
3. 사용자 변경: `WHERE id=? AND version=?` UPDATE + version 증가 + 변경 이력.
4. 재시도: 기존 run 종료 + 새 run 생성 + job.current_run_id/status 갱신.

삭제 cascade는 기본 사용하지 않고 FK RESTRICT로 이력 손실을 막는다. MVP 사용자 삭제 API는 없다. 개인정보 보존 정책에 따른 삭제는 백업을 포함한 별도 운영 절차로 수행한다.

## v0.2 질문과 답장 데이터 확장

아래는 기존 메일·업무 테이블을 유지하면서 추가하는 논리 모델이다. UUID는 TEXT, 시각은 UTC TEXT, JSON은 TEXT이며 관계 컬럼에는 FK를 적용한다.

| 테이블 | 주요 컬럼과 제약 |
| --- | --- |
| reply_workflows | id PK, mail_id FK, status, version, current_draft_id nullable FK, created_at, updated_at, cancel_reason nullable |
| reply_workflow_tasks | workflow_id FK, task_id FK, reply_mode, reason; 복합 PK(workflow_id,task_id) |
| reply_questions | id PK, workflow_id FK, question_revision, prompt, reason, answer_type, options_json, required, active, created_at |
| reply_question_tasks | question_id FK, task_id FK; 복합 PK(question_id,task_id) |
| reply_answers | question_id PK FK, value nullable, unknown, version, answered_at; 질문별 최신 답변 |
| reply_operations | id PK, workflow_id FK, kind(plan/draft), status, input_version, task_versions_json, input_snapshot_json, attempt_count, available_at, lease_owner, lease_expires_at, result_json nullable, error_code nullable, created_at, finished_at nullable |
| reply_drafts | id PK, workflow_id FK, version, to_json, cc_json, subject, body, covered_task_ids_json, evidence_json, model, prompt_version, created_at, updated_at |
| reply_revisions | id PK, workflow_id FK, draft_id nullable FK, actor_id, kind, before_json, after_json, created_at; 질문·답변·편집 변경 기록 |
| reply_approvals | id PK, workflow_id FK, draft_id FK, draft_version, workflow_version, task_versions_json, snapshot_json, snapshot_hash, actor_id, approved_at; UNIQUE(draft_id,draft_version) |
| deliveries | id PK, approval_id UNIQUE FK, version, status, message_id UNIQUE, provider_id nullable, attempt_count, available_at, lease_owner nullable, lease_expires_at nullable, submitted_at nullable, last_error_code nullable, created_at |
| delivery_attempts | id PK, delivery_id FK, attempt_no, status, started_at, finished_at nullable, provider_result_json nullable; UNIQUE(delivery_id,attempt_no) |
| api_idempotency | actor_id, route, key, payload_hash, resource_id, response_json, created_at; 복합 PK(actor_id,route,key) |

reply_revisions는 질문·답변·초안 편집의 변경 이력이며 과거 답변을 복원하고 생성 근거를 추적하는 데 사용한다. reply_operations 입력 snapshot은 생성 당시 질문·답변·업무 버전을 보존한다. 각 시도의 ID·요청·응답·상태·시각은 reply_operation_attempts(id PK, operation_id FK, attempt_no, request_json, response_json nullable, status, started_at, finished_at nullable, error_code nullable)에 기록하고 UNIQUE(operation_id,attempt_no)를 적용한다. operation.current_attempt_id FK로 현재 시도를 지정하여 늦게 도착한 응답을 차단한다.

mails에는 message_id, in_reply_to(nullable TEXT), references_json, reply_to_json(빈 배열 기본)을 추가한다. 원본 MIME Message-ID는 업무 수집 중복 키로 쓰지 않는다.

workflow 활성 상태(planning/waiting_user/generating/draft_ready/generation_failed/queued_send/sending/send_failed/send_unknown)에서는 mail_id 부분 UNIQUE를 적용한다. sent/cancelled 이후에만 새 workflow 생성이 가능하다. workflow당 활성 생성 operation은 1개로 제한한다. 질문 ID는 workflow 내에서 검증하며 비활성 질문에는 새 답변을 받지 않는다.

notifications에는 workflow_id, draft_id, delivery_id nullable FK를 추가하고 기존 job_id/run_id는 nullable로 유지한다. event_key는 질문·초안 준비의 경우 `reply:{workflow_id}:{version}:{type}`, 발송 상태의 경우 `delivery:{delivery_id}:{version}:{type}`으로 지정한다.

추가 원자적 단위는 다음과 같다.

1. 최초 업무 저장 시 reply_workflow와 plan operation을 함께 생성한다. 업무 0건이면 생략한다.
2. 답변 저장·변경 이력·workflow version 증가·기존 초안 무효화·필요 시 draft operation 등록을 함께 처리한다.
3. 생성 응답의 operation/시도/input_version 검증·질문 또는 새 초안 저장·상태 변경·알림을 함께 처리한다.
4. 승인 시 최신 초안과 연결 업무 버전 검증·approval snapshot·delivery outbox·멱등성 기록·queued_send 상태를 함께 저장한다.
5. 발송 접수 확인 시 delivery 상태·승인된 업무 상태 전이·task_changes·발송 알림을 함께 저장한다. 외부 SMTP 접수 자체는 DB 트랜잭션과 원자적으로 묶을 수 없으므로 불확실한 결과는 send_unknown으로 분리한다.

발송이 대기·진행·미확정 상태인 업무의 수정 제한은 workflow 관계를 확인하여 서버에서 강제한다. send_failed는 확실한 미전송으로, 편집이 필요하면 workflow를 취소하고 새 workflow에서 다시 승인한다. 기존 approval과 delivery를 새 본문으로 수정하지 않는다.

## 구현된 업무 진행 데이터 version 2

실제 DB는 `back/db.py`의 version 2 migration에서 tasks.started_at과 tasks.completed_at(nullable UTC TEXT)을 추가한다. task_notes는 id TEXT PK, task_id TEXT NOT NULL FK tasks, content TEXT NOT NULL, created_at TEXT NOT NULL로 구성한다. 상태 변경은 기존 task_changes의 before_json/after_json에 두 시각을 포함하여 기록한다. 메모와 변경 이력은 task_id·created_at 인덱스로 조회한다.
