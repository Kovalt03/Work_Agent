# Mock server

기존 FastAPI Agent와 Ollama를 재구현하지 않고, 연결 테스트용 응답과 로컬 발신함만 제공한다.

```sh
.venv/bin/python -m uvicorn server.main:app --host 127.0.0.1 --port 8001
```

- `fixtures/mails.json`: 질문이 필요한 메일, 질문 없는 수신 확인, 수동 장애 대응, 검토 요청, 공지 메일.
- `POST /internal/analyze`: 줄 단위 업무 카드와 고정 분류 응답.
- `POST /internal/reply-plan`: 답장 가능 여부와 부족 정보 질문.
- `POST /internal/reply-draft`: 사용자 답변을 삽입한 템플릿 초안.
- `POST /mock/send`: 승인된 답장을 `mock-outbox.db`에 저장. **외부 전송 없음**.
- `GET /mock/outbox`: 목업 발신함 조회.

모든 요청은 `Authorization: Bearer local-agent-token`이 필요하다. 환경변수 AGENT_TOKEN으로 변경할 수 있다. 목업 정책은 실제 P0~P3 정책의 정확성 검증용이 아니다. model=fixture-agent, policy_version=mock-not-production-v1로 명시한다.

외부 DB나 Ollama는 필요 없다. 목업 발송은 delivery_id와 payload hash로 멱등 처리한다. 원래 프로젝트 루트의 `server.py`는 예전 데모이며 이 패키지와 별개다.
