# O'Navi API 명세

Backend는 http://127.0.0.1:8000, 목업은 http://127.0.0.1:8001 에서 실행합니다. 두 서비스에서 각각 /docs와 /openapi.json을 제공합니다. 브라우저는 Vite의 /api 프록시를 사용합니다.

## 수신과 분석

- `POST /internal/mail-ingest`에 Bearer 방식의 MAIL_INGEST_TOKEN과 [메일 JSON](examples/mail-ingest.json)을 보냅니다. [curl 예시](../back/README.md)에서 실행 방법을 확인합니다. 첨부는 메타데이터만 받습니다.
- 새 메일은 HTTP 202와 mail_id, job_id, analysis_status=queued, duplicate=false를 반환합니다. 같은 source와 external_mail_id로 동일 내용을 보내면 HTTP 200과 기존 두 ID, duplicate=true를 받습니다. 내용이 다르면 409 MAIL_ID_CONFLICT입니다.
- 작업자가 목업에 [분석 요청](examples/analyze-request.json)을 보냅니다. job_id와 reference_time은 재시도에도 유지하며 analysis_run_id는 시도별로 발급합니다. available_tags에 등록한 업무 유형 목록을 전달합니다.
- [분석 결과](examples/analyze-response.json)의 requests는 0~100개입니다. item_index는 응답 안에서 유일해야 합니다. extraction은 내용·분류·마감·근거를, priority_result는 우선순위·사유·검토 여부를 담습니다. [응답 검증](../back/contracts.py)은 식별자, 기준 시각, 근거 원문과 마감 시간대를 검사합니다. servcie_class는 service_class로 변환하고 두 값이 충돌하면 거절합니다.

### 주요 입력 필드

[입력 모델](../back/models.py)의 Strict 계열은 정의되지 않은 필드를 거절합니다. 예를 들어 업무 수정에는 `priority`를 사용합니다. `priority_override`는 허용되지 않습니다.

| 모델 | 필드와 제약 |
| --- | --- |
| Mail | source, external_mail_id, received_at, sender, to, subject, body가 필요합니다. received_at에는 시간대를 포함하며 UTC로 변환합니다. 제목은 최대 1,000자, 본문은 최대 100만 자입니다. 전체 요청 크기 제한도 적용됩니다. |
| Sender · Attachment | 발신자의 email은 필수이며 name과 department는 선택 사항입니다. 첨부는 최대 100개이며 각각 external_attachment_id, filename, content_type, size_bytes를 받습니다. sha256은 선택 사항입니다. |
| BoardCreate | 양의 정수 current_id와 1~80자 name을 받습니다. description은 최대 300자입니다. start_date와 end_date는 함께 지정하거나 둘 다 비웁니다. 종료일은 시작일 이상입니다. |
| NewCard | content는 공백만으로 등록할 수 없습니다. content와 description은 각각 최대 10,000자입니다. 기본 priority는 P2, status는 todo입니다. 처음부터 in_progress 또는 done으로 등록할 수도 있습니다. |
| TaskPatch | status 변경 시 todo, in_progress, waiting, done, cancelled 중 하나를 보냅니다. label_changes에는 add 목록, remove ID 목록, reviews의 추천 ID별 approve 또는 reject를 담습니다. |
| ClassificationAssignment | kind는 project 또는 tag이며 name은 1~80자입니다. 같은 종류의 이름은 정규화 후 비교합니다. |
| CardComment · TaskNote | 댓글 본문은 최대 3,000자이며 author 기본값은 ‘나’입니다. 댓글 수정은 content만 받습니다. 진행 메모는 최대 5,000자이며 추가만 지원합니다. |

### 분석 결과 확인

[분석 응답 모델](../back/contracts.py)의 extraction에는 task_type, work_category, work_subcategory, task_action, importance, importance_reason, impact_confidence, situation_urgency, incident_confirmed, due_text, due_at, due_type, bottleneck, estimated_duration, content, evidence가 필요합니다. 값이 없을 때 null을 허용하는 필드도 키 자체는 필요합니다.

- impact_confidence는 0~1입니다. estimated_duration은 음수가 될 수 없습니다. due_type이 none이면 due_at은 null입니다.
- evidence에는 field, quote, source를 넣습니다. quote는 source가 가리키는 원문 제목(subject) 또는 본문(body)에 있어야 합니다. 선택 필드 classification_suggestions는 최대 6개입니다.
- priority_result에는 priority, urgency, deadline_urgency, overdue, service_class, quick_win, reason_code, human_readable_reason, needs_review가 필요합니다. [현재 목업 규칙](05-priority-policy.md)과 [전체 응답 예시](examples/analyze-response.json)를 참고하세요.

## Backend 경로

[라우트](../back/main.py)와 [본문 모델](../back/models.py) 기준입니다. 표의 입력은 JSON 모델명, 쿼리 또는 헤더 이름입니다. 쿼리와 헤더 이름 뒤의 별표는 OpenAPI에서 필수로 지정한 항목입니다. 내부 수신 토큰과 아래 멱등 키는 서버가 별도로 검사합니다.

| 메서드 | 경로 | 입력 |
| --- | --- | --- |
| GET | `/health/ready` | — |
| POST | `/internal/mail-ingest` | `Mail`, `header authorization` |
| POST | `/api/demo/ingest` | `Mail` |
| GET | `/api/demo/samples` | — |
| POST | `/api/demo/seed` | `query count*`, `header idempotency-key*` |
| GET | `/api/mails` | — |
| GET | `/api/mails/{mid}` | — |
| POST | `/api/mails/{mid}/analyses` | `header idempotency-key` |
| GET | `/api/tasks` | — |
| POST | `/api/tasks` | `NewCard` |
| POST | `/api/tasks/{tid}/comments` | `CardComment` |
| GET | `/api/tasks/{tid}/comments` | — |
| PATCH | `/api/tasks/{tid}/comments/{cid}` | `CommentText` |
| DELETE | `/api/tasks/{tid}/comments/{cid}` | — |
| GET | `/api/versions` | — |
| GET | `/api/board-feed` | `query since` |
| GET | `/api/backlog` | `query q`, `query board_id`, `query order`, `query stats`, `query limit`, `query offset` |
| POST | `/api/boards` | `BoardCreate` |
| PATCH | `/api/boards/{board_id}` | `BoardDetails` |
| PATCH | `/api/boards/{board_id}/schedule` | `BoardSchedule` |
| GET | `/api/classifications` | — |
| POST | `/api/classifications` | `ClassificationAssignment` |
| POST | `/api/tasks/{tid}/classifications/batch` | `ClassificationBatch` |
| POST | `/api/tasks/{tid}/classifications` | `ClassificationAssignment` |
| DELETE | `/api/tasks/{tid}/classifications/{label_id}` | — |
| POST | `/api/classification-suggestions/{sid}/review` | `ClassificationReview` |
| PUT | `/api/tasks/{tid}/viewed` | — |
| PUT | `/api/tasks/{tid}/position` | `BoardPosition` |
| PATCH | `/api/tasks/{tid}` | `TaskPatch` |
| GET | `/api/tasks/{tid}/history` | — |
| POST | `/api/tasks/{tid}/notes` | `TaskNote` |
| POST | `/api/mails/{mid}/reply` | — |
| GET | `/api/reply-workflows` | — |
| GET | `/api/reply-workflows/{wid}` | — |
| PUT | `/api/reply-workflows/{wid}/answers` | `AnswerRequest` |
| POST | `/api/reply-workflows/{wid}/generate` | `Version` |
| POST | `/api/reply-workflows/{wid}/cancel` | `Version` |
| PATCH | `/api/reply-drafts/{did}` | `DraftPatch` |
| POST | `/api/reply-drafts/{did}/approve-and-send` | `Approval`, `header idempotency-key` |
| PUT | `/api/reply-workflows/{wid}/tasks` | `ReplyLinks` |
| GET | `/api/deliveries` | — |
| POST | `/api/deliveries/{did}/resolve` | `ReplyResolution` |
| GET | `/api/notifications` | — |
| POST | `/api/notifications/read-all` | — |
| DELETE | `/api/notifications/read` | — |
| GET | `/api/push/key` | — |
| POST | `/api/push/subscriptions` | `object` |
| DELETE | `/api/push/subscriptions` | `object` |
| PATCH | `/api/notifications/{nid}` | — |
| GET | `/api/events` | `query after` |

## 변경과 오류 처리

- 일괄 시드(count 1~500), 재분석, 발송 승인에는 1~200자의 `Idempotency-Key`를 사용합니다. 같은 작업 범위에서 같은 키와 입력은 저장한 응답을 반환하고 다른 입력은 409 IDEMPOTENCY_CONFLICT를 반환합니다.
- [업무 수정](examples/task-patch.json) 시 expected_version에 현재 버전을 넣습니다. priority를 보내면 override_reason도 필요합니다. due_at을 null로 보내면 마감을 해제합니다. 보관 업무의 완료를 해제할 때는 현재 보드의 target_board_id를 보냅니다.
- 순번 변경에는 expected_version, expected_position(미지정 상태는 null), priority와 선택적인 anchor_id, side(before 또는 after)를 사용합니다. [순번 정책](05-priority-policy.md)을 참고하세요.
- 새 보드를 만들 때 current_id를 확인합니다. VERSION_CONFLICT나 BOARD_CHANGED가 발생하면 최신 상태를 다시 읽고 사용자의 변경 의도를 확인합니다.
- 서비스 오류는 보통 `{"error":{"code":"VERSION_CONFLICT","message":"다른 변경이 있습니다. 최신 내용을 다시 확인해 주세요."}}` 형태입니다. FastAPI의 본문 검증 오류는 422와 detail 배열을 반환합니다. 쓰기 요청은 2 MiB 초과 시 413, SQLite 작업 오류는 503을 반환합니다.

## 목록과 SSE

- board-feed는 직전 revision을 since로 받아 변경 카드와 removed ID를 제공합니다. backlog는 q와 board_id로 범위를 정하고 order는 recent, old, title을 사용합니다. 기본 limit은 50, offset은 0입니다.
- stats=true이면 페이지를 나누기 전 결과에 대해 priorities, tracked, missing, total_seconds, avg_work, avg_elapsed, deadlines, on_time을 제공합니다. 시간 계산 대상이 없으면 시간은 null입니다. missing의 사유별 건수는 중복될 수 있습니다.
- notifications는 삭제되지 않은 알림을 미읽음 우선, ID 내림차순으로 최대 100개 반환합니다. unread_count는 전체 미읽음 수입니다.
- events는 text/event-stream입니다. Last-Event-ID가 after보다 우선하며 기본 커서는 0입니다. 커서보다 큰 미삭제 알림을 ID 오름차순으로 한 번에 최대 100개씩 읽습니다. event는 알림 유형, data는 payload와 notification_id, type입니다. 결과가 없으면 heartbeat 주석을 보냅니다.

## 목업 경로

[목업](../server/main.py)은 아래 호출에 AGENT_TOKEN을 검사합니다. Backend 발송 클라이언트의 MAIL_SEND_TOKEN도 이 값과 맞춰야 합니다.

| 메서드 | 경로 | 역할 |
| --- | --- | --- |
| POST | `/internal/analyze` | 줄 단위 분석 |
| POST | `/internal/reply-plan` | 업무별 답장 방식과 질문 |
| POST | `/internal/reply-draft` | 초안 생성 |
| POST | `/mock/send` | 승인 스냅샷 접수 |
| GET | `/mock/outbox` | 접수 내용 조회 |

[답장 입력과 승인 계약](08-reply-workflow.md) · [저장 구조](04-data-model.md)
