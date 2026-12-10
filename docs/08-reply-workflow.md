# Orbit 질문과 답장 처리 설계

설계 버전 0.2. 사용자 확정 흐름은 업무 카드 생성 → 우선순위 분류 → 필요한 정보 질문 → 사용자 답변 → AI 답장 생성 → 사용자 편집·승인 → 실제 발송이다. 아래 API 이름·상태·DB 구조는 이 흐름을 구현하기 위한 제안이며 기존 Agent의 지원 여부는 확인해야 한다.

## 업무와 답장의 관계

업무 카드는 메일 한 통의 개별 요청 단위다. priority와 quick_win은 기존 정책 결과를 유지한다. 별도의 reply_mode를 `reply_only`(답장으로 완료), `reply_then_wait`(답장 후 회신 대기), `manual_action`(외부 실행 필요)으로 분류한다. quick_win=true가 reply_only를 의미하지 않으며 답장 가능 여부로 P0~P3를 바꾸지 않는다.

최초 업무 생성 후 Backend는 메일 단위 답장 계획 작업을 자동 등록한다. 하나의 답장 workflow는 같은 메일의 하나 이상의 업무를 포함할 수 있다. 기본은 답장 가능한 요청을 한 초안에 묶어 사용자에게 포함 업무를 표시하는 방식이다. 서로 다른 메일을 자동 병합하지 않는다. 제외된 수동 업무를 초안에서 완료했다고 표현하지 않는다. 한 메일에는 활성 workflow 하나만 허용한다. 이미 발송한 메일에 추가 회신은 사용자가 명시적으로 새 workflow를 만든다.

질문은 메일과 저장된 사용자 답변에 없는 필수 정보만 묻는다. 각 질문에는 대상 업무 ID, 필요한 이유, 답변 타입, 필수 여부를 담는다. “알 수 없음”은 미응답과 구별하지만 필수 정보를 충족하지는 않는다. Agent는 사실·일정·약속을 만들어 채우지 않는다. 답변할 수 없는 필수 질문이 남으면 waiting_user에 머물며 사용자가 취소하거나 수동 처리할 수 있다.

## 상태와 버전

workflow 상태:

`planning → waiting_user → generating → draft_ready → queued_send → sending → sent`

질문이 없으면 planning에서 generating으로 진행한다. 추가 정보가 필요하면 generating에서 waiting_user로 돌아간다. 생성 장애는 generation_failed, 발송이 확실히 거절된 경우 send_failed, 접수 여부를 알 수 없는 경우 send_unknown이다. 발송 전 취소는 cancelled다. queued_send 이후에는 편집·답변 변경·취소를 거부한다. 전송 중 취소는 지원하지 않는다.

workflow.version은 질문·답변·대상 업무·초안 변경 때 증가한다. 생성 작업에는 입력 workflow version과 관련 task version을 snapshot으로 기록한다. 결과 도착 시 버전이 다르면 폐기하고 최신 입력으로 새 생성 작업을 등록한다. 답변 수정 시 기존 초안은 승인 불가로 만들고 재생성한다. 업무 내용·마감 등 초안 관련 정보가 바뀐 경우도 재검토한다. 재생성은 사용자가 편집한 초안을 조용히 덮어쓰지 않고 새 revision으로 남긴다.

승인은 최신 draft version, workflow version, 연결 업무 version을 검증한 뒤 수신자·발신 계정·제목·본문·thread header·대상 업무·발송 후 상태를 불변 snapshot으로 저장한다. 이 snapshot과 outbox를 하나의 DB 트랜잭션에서 생성한다. 사용자 승인 기록과 snapshot hash가 없는 발송은 금지한다. Agent는 승인이나 전송 API를 호출하지 않는다.

## 신규 Agent API 제안

기존 `/internal/analyze` 응답을 깨지 않도록 별도 API를 둔다. Backend worker만 호출하며 서비스 인증을 적용한다. 두 API는 동기 200 JSON이다. 요청마다 operation_id(UUID), workflow_id(UUID), input_version(integer)를 보내고 응답이 동일한 값을 echo해야 한다.

### POST /internal/reply-plan

입력은 공통 식별자와 mail(기존 mail.id 포함), tasks(각 id, version, 적용 content, extraction, priority_result), answers(없으면 빈 배열)다.

응답은 공통 식별자와 items, questions다. items는 task_id, reply_mode, reason을 가진 배열이며 입력 업무를 중복 없이 모두 포함한다. questions는 question_id(UUID), task_ids(UUID 배열), prompt(string), reason(string), answer_type(`text`/`date`/`choice`), options(string 배열), required(boolean)를 가진다. choice는 options가 비어 있으면 안 된다. date는 RFC 3339 시각 또는 YYYY-MM-DD 중 질문이 요구한 형식을 question prompt에 명시한다. 미지원 ID, 중복 question_id, 빈 질문은 계약 오류다.

reply_only/reply_then_wait 항목이 없으면 workflow를 cancelled(reason=no_reply_action)로 종료하고 업무 카드는 유지한다. 질문이 없으면 Backend가 자동으로 초안 생성 작업을 등록한다.

### POST /internal/reply-draft

입력은 공통 식별자와 mail, included_tasks, questions, answers다. answers의 각 원소는 question_id, value(string 또는 null), unknown(boolean)이다. unknown=true이면 value=null이며 같은 질문에 여러 답변을 보내지 않는다. user 답변은 출처가 명시된 입력 데이터로 취급한다.

응답은 공통 식별자와 outcome이다. outcome=`needs_input`이면 신규 questions를 반환하고 초안은 없다. outcome=`draft`이면 subject(string), body(string plain text), covered_task_ids(UUID 배열), evidence(각 claim과 source_kind=`mail`/`answer`, source_id, quote)를 반환한다. 두 분기는 상호 배타적이다. 실제 수행되지 않은 수동 업무를 완료했다고 작성할 수 없다. 응답의 업무 ID는 포함 업무의 부분집합이어야 하며 누락된 업무를 발송 후 완료 처리하지 않는다.

수신 주소와 발신 계정은 Backend가 결정하고 사용자에게 표시한다. Agent가 임의의 외부 수신자를 추가하지 못한다. 제목·본문은 초안 제안값이며 사용자가 변경할 수 있다. 신규 기능의 모델·프롬프트 버전은 생성 이력에 보관한다. 두 응답에 model, prompt_version도 필수로 포함한다.

## 사용자 API 확장

기존 세션 인증·CSRF·오류 envelope를 그대로 적용한다. 생성과 발송 POST에는 Idempotency-Key가 필수이며 동일 사용자·경로·키와 같은 payload는 기존 결과를 반환한다. 같은 키에 다른 payload는 409다. 생성 API의 202는 작업 등록이며 완료는 조회/SSE로 확인한다.

| 경로 | 입력 | 응답 |
| --- | --- | --- |
| POST /api/mails/{mail_id}/reply-workflows | task_ids(UUID 배열) | 202 workflow_id, status=planning; 수동 추가 회신용 |
| GET /api/reply-workflows | status, cursor, limit | items, next_cursor |
| GET /api/reply-workflows/{id} | 없음 | id, mail_id, version, status, items, questions, answers, current_draft, delivery |
| PUT /api/reply-workflows/{id}/answers | expected_version, answers 배열 | 200 최신 workflow; 필수 답변 완료 시 자동 generating |
| POST /api/reply-workflows/{id}/generate | expected_version | 202 operation_id; 명시적 재생성·생성 실패 재시도 |
| PATCH /api/reply-drafts/{id} | expected_version, to, cc, subject, body 중 변경값 | 200 수정된 draft 및 workflow_version |
| POST /api/reply-drafts/{id}/approve-and-send | expected_draft_version, expected_workflow_version, task_versions, completion_actions | 202 delivery_id, status=queued_send |
| GET /api/deliveries/{id} | 없음 | id, status, message_id, submitted_at, error_code |
| POST /api/deliveries/{id}/retry | expected_version | 202 확실한 미전송 실패 건만 재등록 |
| POST /api/reply-workflows/{id}/cancel | expected_version | 200 cancelled; queued_send 이전만 허용 |

수정 필드 미포함은 유지한다. to는 최소 1개 이메일, cc는 이메일 배열, subject/body는 문자열이다. body는 비어 있을 수 없다. Bcc와 발신 첨부는 MVP에 포함하지 않는다. CR/LF가 있는 주소·제목을 거절한다. 수신자 편집은 사용자만 가능하며 승인 화면에서 실제 envelope 수신자를 확인한다. 자동 reply-all은 하지 않는다.

completion_actions는 covered_task_ids 각각에 대해 {task_id, after_send:`done`/`waiting`/`unchanged`}를 가진 배열이다. 화면은 reply_only에는 done, reply_then_wait에는 waiting을 기본 제안한다. 사용자는 승인 전에 이를 확인한다. manual_action 및 초안에 포함되지 않은 업무는 unchanged만 허용한다. 전송 접수 성공 시 승인 snapshot의 상태 전이와 알림을 원자적으로 반영한다. 실패·미확정 상태에서는 업무를 완료하지 않는다. 전송 대기 중 대상 업무의 내용·상태 변경은 409로 막아 승인 당시 상태와 충돌하지 않게 한다.

workflow 목록 요약은 id, mail_id, status, version, pending_question_count, updated_at이다. draft는 id, version, to, cc, subject, body, covered_task_ids, generated_at이다. answers PUT은 제출한 질문만 upsert하고 다른 답변은 유지한다. 알 수 없는 질문이나 타입 불일치는 422다.

## 회신 대상과 스레드

ingest에 선택 필드 `message_id`(원본 MIME Message-ID), `in_reply_to`(string 또는 null), `references`(string 배열), `reply_to`(이메일 배열)를 추가한다. external_mail_id는 수집 중복 방지용이므로 MIME Message-ID와 같다고 가정하지 않는다. 기존 메일 입력에서 누락되면 null/빈 배열로 정규화한다.

Backend는 유효한 reply_to가 있으면 이를 기본 수신자로, 없으면 sender.email을 사용한다. 발신 계정은 서버 설정에서 가져온다. 수신자와 본문이 최종 승인 화면에 항상 표시된다. In-Reply-To에는 원본 message_id를 사용하고 References는 기존 값에 원본 ID를 추가한다. 원본 ID가 없으면 회신 헤더 없이 발송하고 내부 mail_id로 연결한다. 모든 헤더는 길이와 줄바꿈을 검증한다.

## 발송 보장과 복구

outbox worker는 승인 snapshot만 발송한다. delivery마다 안정적인 Message-ID와 멱등 키를 사용한다. 발송 서비스가 멱등 API를 제공하면 해당 키를 전달한다. SMTP에서는 Message-ID 재사용만으로 중복 제거가 보장된다고 가정하지 않는다.

SMTP 접수 성공 또는 서비스 접수 ID를 확인하면 sent로 기록한다. sent는 발송 서버 접수를 의미하고 최종 수신·열람을 의미하지 않는다. 접수 실패가 확실하면 send_failed로 기록한다. 본문 전송 후 응답 유실, 접수 성공 직후 DB 기록 전 종료, sending lease 만료처럼 접수 여부가 불명확하면 send_unknown으로 기록하고 자동 재전송하지 않는다. 서비스 조회 기능이 있으면 결과를 대조하고, 없으면 발신함·서버 로그로 운영자가 확인한다. 확인되지 않은 건의 재발송은 MVP API에서 거부한다.

추론 작업은 기존 분석과 같은 lease·제한 재시도 방식으로 복구하지만 발송 lease 회수는 반드시 위 규칙을 따른다. 자동 재시도로 외부 메일이 중복 발송되는 것을 막는다.

## 알림 확장

reply.input_required, reply.draft_ready, reply.generation_failed, reply.sent, reply.send_failed, reply.send_unknown 이벤트를 추가한다. payload에는 mail_id, workflow_id와 필요한 draft_id/delivery_id, created_at만 담고 답변·본문은 넣지 않는다. SSE와 읽음 처리 규칙은 기존과 같다. 동일 workflow version의 같은 질문/초안 알림은 한 번만 저장한다.
