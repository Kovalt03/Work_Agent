# O'Navi 데이터 모델

기본 DB는 `data/orbit.db`입니다. [기준 스키마](../back/schema.sql)에 [시작 시 이관](../back/db.py)과 [조회 변경 추적](../back/board_feed.py)을 적용한 v17 기준입니다. 초기 SQL 파일만 실행하면 현재 테이블과 열이 모두 만들어지지 않습니다.

## 관계와 저장 규칙

- mails는 source와 external_mail_id로 구분합니다. 수신 입력과 첨부 메타데이터는 payload에, 분석 시도별 검증 결과는 analysis_runs에 보관합니다. jobs.entity_id는 작업 종류에 따라 메일, 답장 또는 발송 ID입니다.
- tasks는 분석 결과의 요청 한 건 또는 직접 등록한 카드입니다. 직접 등록한 카드는 원본 메일이 없어도 됩니다. extraction과 priority_result는 분석 당시 값이며 사용자가 적용한 값은 별도 열에서 읽습니다.
- boards에서 closed_at이 비어 있는 행은 부분 고유 인덱스로 최대 하나입니다. 새 보드 생성 시 완료 카드에 이전 보드 ID를 기록합니다. 완료를 해제하면 트리거가 archived_board_id를 비웁니다.
- task_changes의 상태 전환으로 누적 진행 시간을 계산합니다. task_notes는 추가 전용 메모이며 task_comments는 수정·삭제할 수 있습니다. 분류의 정의, 확정 연결과 추천은 따로 저장합니다.
- workflows는 질문·답변과 초안 참조를 관리합니다. drafts의 대상 업무와 reply_task_links의 완료 확인 대상은 다를 수 있습니다. 승인 내용은 deliveries.snapshot에 고정합니다. workflow_history에는 답장 변경 이력이 남습니다.
- notifications는 읽음과 삭제를 구분합니다. feed_versions와 card_versions는 변경 조회용입니다. task_links와 task_merges는 과거 연결·병합 자료를 위한 호환 테이블입니다.

## 테이블과 열

SQLite 내부 테이블은 생략했습니다. 이름은 실제 저장 열 기준이며 API의 변환된 필드와 다를 수 있습니다.

| 테이블 | 열 |
| --- | --- |
| `analysis_runs` | id, job_id, mail_id, status, result, error, created_at |
| `boards` | id, name, created_at, start_date, end_date, closed_at, description |
| `card_versions` | task_id, revision |
| `classification_labels` | id, kind, name, normalized |
| `classification_suggestions` | id, task_id, kind, name, normalized, reason, state, created_at |
| `deliveries` | id, workflow_id, draft_id, draft_version, status, snapshot, snapshot_hash, message_id, provider_id, error, created_at, submitted_at |
| `drafts` | id, workflow_id, version, recipients, cc, subject, body, covered_task_ids, task_versions, created_at |
| `feed_versions` | resource, revision |
| `idempotency` | scope, key, payload_hash, response |
| `jobs` | id, kind, entity_id, status, payload, attempt, run_id, available_at, lease_until, error, created_at, finished_at |
| `mails` | id, source, external_mail_id, payload, payload_hash, status, applied_run_id, created_at |
| `notifications` | id, event_key, type, mail_id, payload, read_at, created_at, deleted_at |
| `push_subscriptions` | endpoint, subscription, cursor, attempts, next_attempt, last_error |
| `reply_task_links` | workflow_id, task_ids, resolved_at |
| `schema_version` | version |
| `task_changes` | id, task_id, before_json, after_json, reason, created_at |
| `task_classifications` | task_id, label_id |
| `task_comments` | id, task_id, author, content, created_at, edited_at |
| `task_links` | id, source_id, target_id, kind, created_at |
| `task_merges` | id, primary_id, snapshot, created_at |
| `task_notes` | id, task_id, content, created_at |
| `tasks` | id, mail_id, run_id, item_index, content, priority, status, due_at, needs_review, extraction, priority_result, version, created_at, updated_at, started_at, completed_at, merged_into, archived_board_id, viewed_at, description, board_position |
| `workflow_history` | id, workflow_id, kind, snapshot, created_at |
| `workflows` | id, mail_id, status, version, items, questions, answers, draft_id, error, created_at, updated_at |

## 트랜잭션과 이관

SQLite는 WAL과 외래키를 사용합니다. 쓰기에는 BEGIN IMMEDIATE를 사용하고 잠금 대기 시간은 5초입니다. 수신과 큐 등록, 보드 전환, 승인과 발송 예약은 각각 한 트랜잭션으로 처리합니다. HTTP 응답을 기다리는 동안 쓰기 잠금을 유지하지 않습니다.

| 버전 | 기존 자료에 미치는 영향 |
| --- | --- |
| v2 | 작업 시각과 진행 메모를 추가합니다. 완료 이력이 없으면 당시 updated_at을 완료 시각으로 사용할 수 있습니다. |
| v14 | 변경 번호와 카드별 변경 추적을 설치합니다. |
| v15 | 상태 이력에서 할 일 복귀와 재시작을 반영해 시작 시각을 보정합니다. |
| v16 | 기존 댓글을 유지하며 edited_at을 추가합니다. |
| v17 | 답변 대기·계획 중인 답장의 최신 요청을 보존하고 지난 요청을 숨깁니다. |

목업 발신함은 별도 `server/mock-outbox.db`의 outbox(delivery_id, payload, payload_hash)에 저장합니다. [이전 데모](legacy-demo.md)의 workspace.db는 이관 대상에 포함되지 않습니다. [백업과 복구](06-operations-security.md)
