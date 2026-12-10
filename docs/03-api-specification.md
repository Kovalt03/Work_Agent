# Orbit API 명세

버전 0.1의 제안 계약이다. 기존 Agent와 대조한 뒤 OpenAPI 및 Pydantic 모델로 고정한다. 아래에서 필수라고 명시한 값 이외에는 null 허용 여부를 표에 따른다.

## 공통 규칙

- JSON 키는 snake_case, Content-Type은 application/json이다. SSE만 text/event-stream이다.
- 내부 ID는 UUID 문자열이다. 알림 ID는 SQLite 증가 정수이며 JSON과 SSE에서는 문자열로 전달한다.
- 시간은 timezone이 포함된 RFC 3339 문자열이며 UTC `Z`로 정규화한다. 날짜만 있는 마감 해석은 Agent 정책으로 결정한다.
- 문자열 길이와 본문 크기는 서버에서 검증한다. 제안 상한은 전체 ingest JSON 2MiB, 제목 1,000자, 본문 1,000,000자, 첨부 메타데이터 100개, Agent 요청 항목 100개다.
- 사용자 API는 로그인 세션 쿠키, 내부 API는 별도의 `Authorization: Bearer <service-token>`을 사용한다. 로컬 개발 예외는 운영 문서를 따른다.
- 목록 기본 limit=20, 최대 100이며 opaque cursor를 사용한다. 안정적인 보조 정렬키는 id이다. 요청 간 데이터 변경 시 snapshot 일관성은 보장하지 않는다.
- 응답에 `request_id`를 제공하거나 `X-Request-ID` 헤더를 설정한다. 에러 메시지에는 메일 본문·토큰·모델 원문을 포함하지 않는다.

오류 envelope:

```json
{"error":{"code":"VALIDATION_ERROR","message":"received_at에 시간대가 필요합니다","details":[{"field":"received_at","reason":"timezone_required"}],"retryable":false},"request_id":"req-example"}
```

| HTTP | 의미 |
| --- | --- |
| 400 | 잘못된 cursor 또는 JSON 형식 |
| 401 / 403 | 인증 실패 / 권한 부족 또는 CSRF 실패 |
| 404 | 존재하지 않거나 접근 불가한 리소스 |
| 409 | 중복 ID에 다른 본문, 활성 분석 충돌, 수정 버전 충돌 |
| 413 | 요청 크기 초과 |
| 422 | 필드·enum·의미 검증 실패 |
| 429 | 호출 한도 초과, Retry-After 제공 |
| 503 | DB/큐 일시 사용 불가, Retry-After 제공 |

## POST /internal/mail-ingest

호출자: 테스트 메일 서버. SMTP 수신 후 파싱된 메일을 전송한다. 서비스 토큰은 ingest 용도만 허용한다.

| 필드 | 타입 | 필수 | 의미 |
| --- | --- | --- | --- |
| source | string | 예 | 설정된 메일 입력원 식별자, 예 test-smtp |
| external_mail_id | string | 예 | source 내 안정적인 고유 ID, 재전송 시 동일 |
| thread_id | string 또는 null | 아니오 | 외부 대화 ID, 없으면 null |
| received_id | string 또는 null | 아니오 | 사용자 원안의 수신 식별자, 의미 확인 전 보존 |
| received_at | datetime | 예 | 메일 서버 수신 시각, 새로 제안한 필드 |
| sender | object | 예 | email 필수, name·department는 string 또는 null |
| to | string[] | 예 | 수신자 이메일 목록, 최소 1개 |
| subject | string | 예 | 빈 제목 허용 |
| body | string | 예 | 정규화한 plain text, 빈 본문 허용 |
| attachments | object[] | 예 | 없으면 빈 배열 |

attachment는 `external_attachment_id`(필수 string), `filename`(필수 string), `content_type`(필수 string), `size_bytes`(필수 0 이상 integer), `sha256`(선택 64자리 hex 또는 null)을 포함한다. 바이너리, 임의 URL, 로컬 경로는 받지 않는다. 본문과 첨부가 모두 비어도 메일 저장은 허용하며 분석 결과 0건일 수 있다. raw MIME와 HTML은 MVP 입력 계약에 포함하지 않는다.

실제 예시는 [mail-ingest.json](examples/mail-ingest.json)을 참고한다.

신규 생성은 202:

```json
{"mail_id":"10000000-0000-4000-8000-000000000001","job_id":"20000000-0000-4000-8000-000000000001","analysis_run_id":"30000000-0000-4000-8000-000000000001","analysis_status":"queued","duplicate":false}
```

동일 `(source, external_mail_id)`와 동일 정규화 payload의 재전송은 200, 기존 mail_id와 최초 job_id, 해당 job의 현재 run ID·상태, `duplicate:true`를 반환한다. 동일 키에 다른 내용이면 409 `MAIL_ID_CONFLICT`이다. canonical JSON의 키 순서를 정렬하고 UTC 시간·명시적 null·기본 빈 배열을 정규화한 후 SHA-256으로 비교한다. 배열 순서와 본문 공백은 보존한다. 외부 ID가 비어 있으면 서버가 임의로 생성하지 않고 422를 반환한다.

## POST /internal/analyze

호출자: Backend worker. 서버: 기존 Agent. 정상 결과는 **200과 완전한 JSON 응답**이다. 스트리밍·callback은 v0.1 계약에 포함하지 않는다.

| 입력 필드 | 타입 | 필수 | 의미 |
| --- | --- | --- | --- |
| job_id | UUID string | 예 | 논리 분석 요청 |
| analysis_run_id | UUID string | 예 | 이번 실행 시도 |
| reference_time | datetime | 예 | 상대 마감 해석과 우선순위 계산 기준 시각 |
| mail | object | 예 | ingest 필드 전체 + 내부 id |
| mail.id | UUID string | 예 | Backend mail_id |

reference_time은 최초 job 생성 시 Backend 서버 시각이다. 재시도에서 유지하며 수동 재분석 시 갱신한다. `received_at`은 메일 수신 사실이며 reference_time과 다를 수 있다. Agent의 기존 상대 날짜 해석이 수신 시각을 기준으로 한다면 adapter로 숨기지 말고 정책 계약에 명시한다.

출력 최상위 필드는 모두 필수다:

| 필드 | 타입 | 규칙 |
| --- | --- | --- |
| job_id, analysis_run_id, mail_id | UUID string | 입력과 정확히 일치 |
| model | string | 실제 추론 모델 식별자 |
| prompt_version, policy_version | string | 실제 사용 버전 |
| reference_time | datetime | 입력과 동일한 시점 |
| requests | object[] | 0~100개, 각 item_index 고유 |

사용자 원안의 괄호 구조를 다음처럼 정규화한다:

```json
{
  "requests": [
    {
      "item_index": 0,
      "extraction": {"content": "요청 내용"},
      "priority_result": {"priority": "P2"}
    }
  ]
}
```

위 코드는 **중첩 구조만 설명한 축약 예시**다. 전체 유효 응답은 [analyze-response.json](examples/analyze-response.json)에 있다. item_index는 0 이상 정수이며 연속일 필요는 없다.

### extraction 필드

모든 키는 필수이며 아래에서 nullable로 지정한 값만 null을 허용한다. enum은 제안이며 기존 Agent와 일치시켜야 한다.

| 필드 | 타입 | 값 또는 의미 |
| --- | --- | --- |
| content | string | 비어 있지 않은 독립 업무 요청 |
| task_type | enum | action / information / decision / unknown |
| work_category | string 또는 null | 업무 대분류, 분류 사전 별도 관리 |
| work_subcategory | string 또는 null | 업무 소분류 |
| task_action | string 또는 null | 구체적 동작 |
| importance | enum | high / medium / low / unknown |
| importance_reason | string | 영향도 판단 근거 |
| impact_confidence | number | 0~1 |
| situation_urgency | enum | high / medium / low / unknown |
| incident_confirmed | boolean 또는 null | true 확인 / false 아님 / null 불명 |
| due_text | string 또는 null | 원문 마감 표현 |
| due_at | datetime 또는 null | 정규화한 마감 시각 |
| due_type | enum | explicit / relative / inferred / none / unknown |
| bottleneck | boolean 또는 null | 다른 업무 진행을 막는지 |
| estimated_duration | integer 또는 null | 예상 소요 **분**, 0 이상 |
| evidence | object[] | field(string), quote(string), source(body 또는 subject) |

evidence의 quote는 해당 원문 안에 존재해야 한다. 추론된 값은 그 근거 문장을 인용한다. 직접 근거가 없다면 evidence를 비우고 needs_review를 true로 둔다. null을 0·false·낮은 영향도로 강제 변환하지 않는다. due_type=none이면 due_at=null이다. due_type이 explicit 또는 relative이면 due_at이 필요하다. 모호하여 파싱 불가하면 unknown과 null을 사용한다.

### priority_result 필드

모든 키가 필수다.

| 필드 | 타입 | 값 또는 의미 |
| --- | --- | --- |
| priority | enum | P0 / P1 / P2 / P3 |
| urgency | enum | high / medium / low / unknown |
| deadline_urgency | enum | overdue / imminent / soon / normal / none / unknown |
| overdue | boolean | reference_time 기준 마감 경과 |
| service_class | enum | expedite / fixed_date / standard / intangible |
| quick_win | boolean | 빠른 처리 후보 |
| reason_code | string[] | 정책 사유 코드 |
| human_readable_reason | string | 사용자용 사유 |
| needs_review | boolean | 사람의 검토 필요 |

`servcie_class`만 온 경우 adapter가 service_class로 변환하고 경고 지표를 남긴다. 두 키의 값이 충돌하면 계약 오류다. 그 외 구조와 enum 차이는 명시적 버전별 매핑으로 처리한다. Backend가 우선순위를 추정해 응답을 수선하지 않는다.

Agent 응답에 중복 item_index, 잘못된 ID, 잘못된 시간·enum, 누락 필드가 있으면 전체 run을 `AGENT_CONTRACT_ERROR`로 실패시킨다. 일부 업무만 저장하지 않는다. 알 수 없는 추가 필드는 원본에 보존하되 표시·업무 적용에는 사용하지 않는다. 연결 실패나 최종 실패는 worker가 저장하며 이미 반환한 ingest HTTP 응답과는 별개다.

## Ollama POST /api/chat

기존 Agent가 Ollama의 `/api/chat`을 호출한다. Backend와 React의 호출 대상이 아니다. 모델은 사용자 지정 `Qwen3:4b`이며 실제 설치 태그, JSON 출력 설정, timeout, 프롬프트, 정책 구현은 기존 Agent 설정을 그대로 확인한다. 이 문서는 Ollama 요청 본문을 새로 정의하지 않는다.

## 사용자 API

모든 경로는 Backend가 제공한다. 단일 사용자 세션을 전제로 한다.

| 메서드와 경로 | 요청/쿼리 | 응답 |
| --- | --- | --- |
| GET /api/mails | cursor, limit, q, analysis_status, thread_id | 메일 요약 목록 |
| GET /api/mails/{mail_id} | 없음 | ingest 필드 + id, ingested_at, latest_job, applied_run_id |
| POST /api/mails/{mail_id}/analyses | 빈 object, Idempotency-Key 필수 | 202 job_id, analysis_run_id, status=queued |
| GET /api/jobs/{job_id} | 없음 | id, mail_id, status, current_run_id, attempt_count, next_attempt_at, last_error, created_at, finished_at |
| GET /api/mails/{mail_id}/analyses | cursor, limit | run 요약 목록: ID, job_id, 상태, 시각, 버전, 오류 코드, is_applied |
| GET /api/analyses/{analysis_run_id} | 없음 | run 메타데이터와 정규화 result 또는 null |
| GET /api/tasks | cursor, limit, status, priority, service_class, needs_review, q, sort | 업무 요약 목록 |
| GET /api/tasks/{task_id} | 없음 | 업무 상세와 extraction, priority_result, overrides |
| PATCH /api/tasks/{task_id} | expected_version 및 변경 필드 | 200 최신 업무 |
| GET /api/tasks/{task_id}/history | cursor, limit | 변경 이력 |
| GET /api/notifications | cursor, limit, unread_only | 알림 목록 및 unread_count |
| PATCH /api/notifications/{notification_id} | {"read":true} | 200 알림; 반복 호출도 성공 |
| GET /api/events | after 또는 Last-Event-ID | SSE 스트림 |
| GET /health/live | 없음 | 200 프로세스 응답 가능 |
| GET /health/ready | 없음 | DB 읽기·쓰기와 migration 상태 정상 시 200, 아니면 503 |

목록 응답은 `{"items":[],"next_cursor":null}`이다. 알림 목록만 unread_count를 추가한다. mail 요약은 id, sender, subject, received_at, analysis_status, task_count이며 기본 정렬은 received_at desc, id desc이다. task 요약은 id, mail_id, content, status, assignee_name, priority, due_at, service_class, needs_review, version, updated_at이다. summary의 content·priority·due_at·needs_review는 사용자 override를 적용한 값이다. 서비스 클래스는 Agent 값을 표시한다.

sort는 `priority`(기본), `due_at`, `updated_at`을 지원한다. priority 정렬은 우선순위 정책 문서를 따른다. due_at은 오름차순 null 마지막, updated_at은 내림차순이며 최종 보조키는 id이다. 잘못된 필터값은 422다. 커서에 정렬과 필터 조건을 결합하여 다른 쿼리에서 재사용하면 400을 반환한다.

업무 수정 예시:

```json
{"expected_version":3,"status":"in_progress","priority_override":"P1","override_reason":"오전 회의 전 처리 필요"}
```

허용 필드는 content_override, due_at_override, priority_override, override_reason, assignee_name, status, needs_review이다. content_override와 priority_override의 null은 Agent 값으로 복원한다. 마감은 `due_at_override:null`이면 명시적 마감 삭제, `clear_due_at_override:true`이면 Agent 마감으로 복원하며 둘을 동시에 보내면 422다. 미포함 필드는 유지한다. needs_review는 사용자 검토 여부 override이며 `clear_review_override:true`로 Agent 값 복원이 가능하다. 복원과 직접 지정은 동시 사용 불가다.

priority_override를 지정하거나 바꾸면 비어 있지 않은 override_reason이 필요하다. 상태는 todo / in_progress / waiting / done / cancelled이다. 완료·취소 후 재개도 허용하고 이력을 남긴다. version은 변경 때마다 1 증가하며 불일치하면 409 `VERSION_CONFLICT`와 current_version을 반환한다. 변경 없는 PATCH는 422다. 알 수 없는 수정 필드는 422다. 업무 삭제 API는 없으며 cancelled를 사용한다.

재분석 Idempotency-Key는 사용자·메일·요청 종류 범위에서 저장한다. 동일 키 재요청은 기존 job을 반환한다. 다른 키로 활성 job이 있는 메일을 재분석하면 409 `ANALYSIS_ALREADY_RUNNING`이다. 재분석은 원래 메일을 수정하지 않는다.

## SSE 이벤트 계약

```text
id: 184
event: analysis.completed
data: {"notification_id":"184","mail_id":"10000000-0000-4000-8000-000000000001","job_id":"20000000-0000-4000-8000-000000000001","analysis_run_id":"30000000-0000-4000-8000-000000000001","task_count":1,"created_at":"2026-12-10T00:00:12Z"}

```

이벤트 타입은 mail.received, analysis.completed, analysis.failed, analysis.review_required이다. 실패 이벤트는 안전한 error_code를 포함하고 원문은 넣지 않는다. 15초마다 `: heartbeat` 주석을 보내며 이벤트마다 빈 줄로 종료한다.

연결 시 Last-Event-ID가 있으면 after보다 우선한다. 최초 연결은 after=0으로 시작하며 커서보다 큰 이벤트를 ID 오름차순으로 보낸다. notification ID와 이벤트 ID는 같다. 알림 읽음 처리 여부와 관계없이 재생한다. 연결 복구 시 React가 목록·상세를 재조회하고 notification_id로 중복을 제거한다. MVP는 알림 자동 삭제를 하지 않는다. 이후 보존 기간을 적용하면 오래된 cursor에 대한 reset 프로토콜을 먼저 추가해야 한다.

브라우저 EventSource 인증은 동일 출처 HttpOnly 세션 쿠키로 처리한다. 서비스 토큰을 query string에 넣지 않는다. 알림은 상태 변경 신호이고 업무 데이터의 최종 진실은 조회 API다.

## v0.2 질문과 답장 API 확장

[질문과 답장 처리 명세](08-reply-workflow.md)의 Agent API 2개, 사용자 답변·초안·승인·발송 API, 회신 헤더 필드 및 SSE 이벤트를 이 명세의 일부로 적용한다. 기존 analyze 계약은 유지한다. ingest의 선택 필드 message_id, in_reply_to, references, reply_to는 누락값을 null/빈 배열로 정규화한 뒤 payload_hash에 포함한다. 기존 데이터의 해시 호환성은 migration에서 처리한다.

## 구현된 업무 진행 API 확장

현재 MVP의 GET /api/tasks 항목은 started_at과 completed_at(nullable datetime)을 추가로 반환한다. PATCH /api/tasks/{id}의 status 변경과 승인 발송 결과에 따라 서버에서 시각을 관리하며 사용자가 직접 설정할 수 없다. 동일 상태만 다시 지정하면 변경 없이 기존 업무를 반환한다.

POST /api/tasks/{id}/notes 입력은 {"content":"원인 파악 완료, 담당자 회신 대기 중"}이며 응답은 201 {id, task_id, kind:"note", content, created_at}이다. 앞뒤 공백을 제거하며 1~5,000자만 허용한다. 존재하지 않는 업무는 404다. 이력 조회는 기존 before_json/after_json을 유지하면서 kind:"change", 파싱된 before/after를 추가하고, 메모 항목과 함께 created_at 내림차순으로 제공한다.
