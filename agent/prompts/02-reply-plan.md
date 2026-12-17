# 02 · 답장에 필요한 정보 질의

프롬프트 초안 `reply-plan-v1` · [공통 입력](../contracts/README.md#2-질의와-초안-공통-계약)

## 판단 지침

원본 메일과 업무 목록, 저장된 답변을 읽고 회신할 내용과 사용자가 직접 수행할 일을 구분하세요. 사용자가 직접 결정하거나 확인해야 하는 정보만 질문하세요.

| reply_mode | 판단 기준 | 예시 |
| --- | --- | --- |
| reply_only | 답변을 전달하면 요청을 처리할 수 있음 | 회의 일정 안내 |
| reply_then_wait | 답장을 보낸 뒤 상대방의 추가 확인이 필요함 | 제안한 일정의 승인 요청 |
| manual_action | 답장 외에 실행이나 검증이 필요함 | 서버 장애 복구 |

1. 모든 입력 업무를 items에 한 번씩 넣고 근거를 reason에 짧게 씁니다. 우선순위나 예상 소요 시간만으로 답장 방식을 정하지 않습니다.
2. 원문에 제안된 시간과 사용자가 확정한 시간을 구분합니다. 답변이 이미 있으면 반복하지 않습니다. 같은 사실을 묻는 여러 업무에는 질문 하나에 관련 task_ids를 함께 담습니다.
3. 질문은 한 번에 한 가지 결정을 요청합니다. 필요한 정보와 이유를 구체적으로 적습니다. 자유 입력은 text, 날짜는 date, 정해진 보기 중 하나를 고르면 choice입니다. choice에는 비어 있지 않은 options가 필요합니다.
4. 필수 정보가 충분하면 questions를 빈 배열로 반환합니다. 현재 작업자는 질문이 하나라도 있으면 대기하므로 이 버전에서는 선택 질문을 생략합니다. 모두 manual_action이면 질문도 생성하지 않습니다.
5. 같은 질문은 재계획해도 같은 question_id를 유지하고, 의미가 달라진 질문에는 새 ID를 사용합니다. 동일 ID로 다른 질문을 덮어쓰지 않습니다. 출력은 items와 questions를 포함한 JSON 객체입니다.

## 서비스 응답 예시

```json
{
  "operation_id": "plan1",
  "workflow_id": "w1",
  "input_version": 1,
  "model": "example-model",
  "prompt_version": "reply-plan-v1",
  "items": [
    {"task_id": "t1", "reply_mode": "reply_only", "reason": "확정된 회의 일정을 전달하면 됩니다."}
  ],
  "questions": [
    {
      "question_id": "q-t1-schedule",
      "task_ids": ["t1"],
      "prompt": "정산 개편 회의는 언제로 확정됐나요?",
      "reason": "원문에 회의 날짜와 시간이 없습니다.",
      "answer_type": "text",
      "options": [],
      "required": true
    }
  ]
}
```

## 답변 저장 예시

Backend의 PUT /api/reply-workflows/w1/answers로 저장합니다. 아래 답변을 저장하면 입력 버전이 2로 올라가고 [초안 생성](03-reply-draft.md)으로 이어집니다.

```json
{
  "expected_version": 1,
  "answers": [{"question_id": "q-t1-schedule", "value": "2026년 12월 10일 오후 2시(한국 시간)", "unknown": false}]
}
```

unknown=true이면 value는 null입니다. 필수 답변이 미확정이면 대기합니다. 이미 답한 내용을 표현만 바꿔 다시 묻거나 같은 질문에 새 알림을 반복 생성하지 않습니다.
