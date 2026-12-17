# O'Navi 답장 도우미

[사용 순서](11-user-guide.md#메일에서-답장까지) · [API 경로](03-api-specification.md) · [목업 구현](../server/main.py)

## 시작과 질문

메일 한 통에서 여러 카드가 생길 수 있습니다. 최초 분석으로 카드가 생기면 진행 중인 답장이 없는 경우 자동 계획을 시작합니다. 받은 메일에서 직접 답장을 열면 기존 진행 건을 재사용합니다. 진행 건이 없고 분석이 끝났다면 ‘어떤 내용을 답장할까요?’라는 질문으로 시작할 수 있습니다.

| 목업의 업무 내용 | reply_mode | 초안 대상 |
| --- | --- | --- |
| 장애·배포·구현·보고서 작성 중 하나 포함 | manual_action | 제외합니다. 모든 업무가 이 방식이면 자동 계획을 종료합니다. |
| 그 외 ‘승인 요청’ 포함 | reply_then_wait | 포함합니다. 발송만으로 회신 대기로 바꾸지 않습니다. |
| 나머지 | reply_only | 포함합니다. 발송만으로 완료하지 않습니다. |

[작업자](../back/worker.py)는 계획과 초안에 operation_id, workflow_id, input_version, 원문, 업무, 질문과 저장한 답변을 전달합니다. 응답의 세 식별 값과 model·prompt_version을 검사합니다.

- **계획** — /internal/reply-plan은 각 업무의 reply_mode와 필요한 questions를 반환합니다. 질문 ID는 중복될 수 없습니다. 지원 유형은 text, date, choice입니다. 목업은 키워드에 따라 텍스트 질문을 만듭니다.
- **답변** — expected_version과 answers를 저장합니다. 필수 답변의 값이 비어 있으면 waiting_user에 머뭅니다. 모두 채워지면 generating으로 바뀝니다. 같은 질문을 다시 계획하면 기존 알림의 읽음 상태를 유지합니다.
- **초안** — /internal/reply-draft에 included_tasks를 전달합니다. 응답이 needs_input이면 질문으로 돌아갑니다. draft이면 제목·본문과 covered_task_ids를 검증합니다. 직접 답장은 포함 업무가 없어도 됩니다. 최초 수신자는 reply_to가 있으면 해당 목록, 없으면 원 발신자입니다.

## 상태와 버전

| 단계 | 전환과 제한 |
| --- | --- |
| planning | 질문이 있으면 waiting_user, 없으면 generating, 회신 대상이 없으면 cancelled입니다. |
| generating | 성공하면 draft_ready입니다. 계획·생성 실패는 generation_failed로 표시합니다. 오래된 입력 버전의 결과는 적용하지 않습니다. |
| draft_ready | 초안을 수정·저장하고 업무 연결을 바꿀 수 있습니다. 변경된 내용은 최신 버전으로 다시 확인합니다. |
| queued_send → sending | 승인 후에는 발송을 취소할 수 없습니다. 계획에 포함된 업무는 발송 중과 결과 불명 상태에서 수정이 제한됩니다. |
| sent · send_unknown | 각각 목업 접수 성공과 접수 여부 불명입니다. 실제 수신·열람을 확인하지 않습니다. |

업무 내용이 바뀌면 관련 자동 답장이 다시 계획될 수 있습니다. 메모와 댓글은 초안을 재생성하지 않습니다. merge_review는 과거 병합 자료를 위한 재계획 경로입니다.

## 초안 대상과 완료 대상

1. 초안이 다루는 업무는 covered_task_ids에 기록합니다. 사용자가 **업무 카드 연결**에서 정하는 목록은 발송 후 완료할 수 있는 업무입니다. 연결을 수정하면 워크플로 버전이 증가하고 본문과 수신자는 그대로 유지됩니다. 연결을 별도로 저장하지 않으면 승인 시 초안 대상이 기본 연결됩니다.
2. 승인 요청에 Idempotency-Key, expected_draft_version, expected_workflow_version, task_versions, completion_actions를 보냅니다. 두 업무 목록 필드의 ID는 초안 대상과 일치해야 합니다. 새 발송의 after_send는 서버가 unchanged로 고정합니다.
3. [승인 처리](../back/service.py)는 수신자·제목·본문·원문 참조·업무 버전을 고정하고 발송 작업을 함께 저장합니다. 목업은 /mock/send의 delivery_id와 페이로드 해시로 중복 접수를 방지합니다.
4. sent 이후 연결 업무가 있다면 완료 여부를 묻습니다. /api/deliveries/{did}/resolve에 complete로 선택한 카드 ID와 현재 버전의 매핑을 보냅니다. 빈 매핑은 상태 유지입니다. 확정은 한 번만 가능합니다. **나중에**를 누르면 보낸 메일에서 다시 결정할 수 있습니다.

## 장애 복구

발송 호출 실패, 잘못된 접수 응답, 발송 중 임대 만료는 send_unknown으로 남깁니다. 자동 재발송하지 않습니다. 승인 스냅샷과 목업 /mock/outbox의 delivery_id를 대조합니다. resolve는 성공 후 업무 완료를 확인하는 API이며 발송 불명 상태를 해소하는 기능은 없습니다.
