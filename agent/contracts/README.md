# 연동 경계와 입출력

[설계 개요](../README.md) · [현재 API](../../docs/03-api-specification.md) · [현재 작업자](../../back/worker.py)

## 서버 구분

| 단계 | 현재 로컬 구현 | 연동 제안 |
| --- | --- | --- |
| 분석 | AGENT_BASE_URL의 POST /internal/analyze | 기존 외부 서버의 실제 규격을 확인하고 어댑터에서 변환합니다. |
| 분류 | 분석 응답 내부 추천과 Backend의 이름 매칭 | 카드 저장 후 별도 POST /internal/classify 요청을 추가합니다. 신규 제안 경로입니다. |
| 질의·초안 | 같은 AGENT_BASE_URL의 POST /internal/reply-plan, POST /internal/reply-draft | 두 경로의 입출력은 유지하고 업무 지원 서비스로 라우팅합니다. |
| 발송 | MAIL_SEND_BASE_URL의 POST /mock/send | 기존 승인과 발송 경로를 유지합니다. Agent는 호출하지 않습니다. |

현재 설정에서 AGENT_BASE_URL만 외부 우선순위 서버로 바꾸면 답장 요청도 그곳으로 전송됩니다. 구현 단계에서 분석용과 업무 지원용 주소·토큰을 구분합니다. 현재 환경 변수와 [로컬 분석 예시](../../docs/examples/)는 외부 서버의 확정 규격이 아닙니다.

### 분석 결과 인계

- 외부 작업 식별자, 메일 ID, 기준 시각, 업무별 항목 번호, 추출 내용과 근거, 우선순위 결과와 정책 버전을 대조합니다. 누락된 필드를 임의로 채우지 않습니다.
- Backend가 첫 성공 결과를 저장하고 발급한 task_id를 이후 연결 기준으로 사용합니다. item_index는 분석 실행 내에서만 사용합니다. 재시도나 비교용 재분석으로 기존 카드를 복제하거나 사용자 분류를 덮어쓰지 않습니다.
- 아래 예시는 같은 메일 m1에서 만든 업무 t1을 사용합니다. 모든 값은 가상 데이터입니다. 예시의 모델명은 실제 모델 선정과 무관합니다.

## 1. 분류 추천 계약 제안

운영 시 필요한 최소 문맥을 전달합니다. 아래 입력은 카드 한 건과 그 카드에 해당하는 원문 구절입니다.

```json
{
  "operation_id": "c1",
  "mail_id": "m1",
  "task_id": "t1",
  "task_version": 1,
  "catalog_revision": 7,
  "subject": "정산 개편 회의",
  "source_text": "정산 개편 회의 일정을 알려 주세요.",
  "content": "정산 개편 회의 일정 회신",
  "candidates": [
    {"id": "p1", "kind": "project", "name": "정산 개편"},
    {"id": "a1", "kind": "tag", "name": "회의"}
  ]
}
```

```json
{
  "operation_id": "c1",
  "mail_id": "m1",
  "task_id": "t1",
  "task_version": 1,
  "catalog_revision": 7,
  "model": "example-model",
  "prompt_version": "classification-v1",
  "suggestions": [
    {"label_id": "p1", "evidence": "정산 개편"},
    {"label_id": "a1", "evidence": "회의 일정"}
  ]
}
```

후보 ID와 종류·이름의 매핑은 Backend가 소유합니다. 응답에 있는 ID가 요청 후보에 속하는지, 근거가 제목 또는 전달한 원문에 실제로 있는지 확인합니다. 저장 전 업무 버전과 분류 변경 번호를 대조합니다. 오래된 응답은 적용하지 않고 최신 후보로 다시 판단합니다. 승인 시에도 활성 상태와 기존 연결을 검사합니다.

현재 [분류 서비스](../../back/classification.py)는 이름 중심으로 추천을 저장합니다. 위 ID 기반 결과를 적용할 때는 서버에서 이름을 조회해 기존 추천 형식으로 변환하고, 승인할 때 원래 ID가 일치하는지 확인할 수 있도록 참조를 보존해야 합니다. 분석 응답 내부의 기존 추천과 이름 매칭도 동일한 검사를 거쳐 한 건으로 합칩니다.

## 2. 질의와 초안 공통 계약

현재 작업자의 요청은 operation_id, workflow_id, input_version, mail, tasks, questions, answers를 포함합니다. tasks에는 해당 메일의 열린 카드가 들어갑니다. 아래는 판단에 필요한 필드만 남긴 예시입니다. 실제 작업자는 더 많은 원문과 카드 필드를 전송하므로 외부 연동 전 전송 범위를 점검합니다.

```json
{
  "operation_id": "plan1",
  "workflow_id": "w1",
  "input_version": 1,
  "mail": {"id": "m1", "subject": "정산 개편 회의", "body": "정산 개편 회의 일정을 알려 주세요."},
  "tasks": [{"id": "t1", "version": 1, "content": "정산 개편 회의 일정 회신"}],
  "questions": [],
  "answers": []
}
```

- 계획 응답은 [질의 예시](../prompts/02-reply-plan.md)를 따릅니다. 초안 요청은 새 operation_id와 최신 input_version을 사용하고 저장한 질문·답변, included_tasks를 포함합니다. 직접 답장은 manual_reply=true를 사용합니다.
- 두 응답 모두 요청의 operation_id, workflow_id, input_version을 그대로 반환하고 model과 prompt_version을 기록합니다. 호출 계층에서 식별자와 실행 메타데이터를 조립합니다. 모델이 새 식별자를 추측하지 않게 합니다.
- 작업자는 응답 형식과 실행 ID를 검증하고 현재 버전과 일치하는 결과만 적용합니다. 확인된 사실이 부족하면 needs_input을 사용합니다. 시간 초과나 계약 오류를 정보 부족으로 표시하지 않습니다.
- 신규 분류 작업은 기존 분석·답장과 별도 재시도 단위로 설계합니다. 기존 비발송 작업의 [재시도 기준](../../docs/02-architecture.md#영속-큐와-복구)을 따르며 같은 업무·분류의 추천을 중복 생성하지 않습니다. 구조화 로그는 실행 ID, 버전, 결과 건수와 오류 분류 중심으로 남기고 원문과 사용자 답변은 제외합니다.
