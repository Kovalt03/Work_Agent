# Orbit — 업무 메일 Agent MVP

다량의 메일을 업무 카드로 정리하고, 우선순위 판단과 간단한 답장 처리를 돕는 로컬 MVP입니다.

**메일 수신 → 업무 카드 → 우선순위 → 필요한 정보 질문 → 답변 → 답장 초안 → 편집·승인 → 목업 발송**

## 구성

| 폴더 | 역할 |
| --- | --- |
| `front/` | React + Vite 업무 보드, 메일함, 질문, 초안, 발신함, 알림 |
| `back/` | FastAPI, SQLite, 영속 작업 큐, Agent HTTP 연동, 승인·발송 관리 |
| `server/` | Agent 목업 API, 샘플 메일, 로컬 목업 발신함 |

DB는 `data/orbit.db`, 목업 발신함은 `server/mock-outbox.db`에 자동 생성됩니다. 기존 `data/workspace.db`는 변경하지 않습니다. 외부 메일을 실제 발송하거나 Ollama를 호출하지 않습니다.

## 설치와 실행

Python 3.11 이상, Node.js 22.12 이상을 사용합니다. 아래 명령은 저장소 루트에서 실행합니다.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.lock.txt
npm ci --prefix front
python3 scripts/dev.py
```

- 화면: http://127.0.0.1:5173
- Backend API 명세: http://127.0.0.1:8000/docs
- Mock Agent API 명세: http://127.0.0.1:8001/docs
- 종료: 실행 터미널에서 Ctrl+C

샘플 메일 5개를 한 번에 넣으려면 실행 중인 상태에서 `.venv/bin/python scripts/seed.py`를 실행합니다. 동일 샘플은 중복 저장하지 않습니다.

포트 5173·8000·8001이 사용 중이면 실행 전에 해당 프로세스를 종료해 주세요. `.env.example`은 설정 참고용이며 자동 로드하지 않습니다. 변경할 값을 shell에서 export한 뒤 실행합니다. 로그인 없는 localhost 개발용이며 외부 네트워크에 공개하지 않습니다.

## 체험 순서

1. **테스트 메일 추가**에서 “다음 주 미팅 일정 문의”를 선택하여 수신합니다.
2. 분석 후 두 개의 업무 카드가 생깁니다. **답변 대기**에서 시간과 담당자 정보를 입력합니다.
3. **답장 초안**에서 생성 내용을 편집하고 **수정 내용 저장**을 누릅니다.
4. 수신자·본문·발송 후 업무 상태를 확인하고 승인 체크 후 **승인하고 목업 발송**을 누릅니다.
5. **발신함**에서 승인한 내용과 완료 상태를 확인합니다.

“자료 수신 확인 요청”은 질문 없이 초안 생성, “장애 대응”은 수동 업무, “[공지]”는 업무 0건 시나리오입니다. 목업 분류는 키워드 기반이며 실제 AI 정책과 구분됩니다.

## 업무 진행 관리

업무 카드에서 **시작 → 회신 대기 → 완료 처리**로 상태를 바꿀 수 있습니다. 완료된 업무는 **다시 진행**으로 재개할 수 있고, 상태별 필터와 완료율에서 전체 진행 상황을 확인할 수 있습니다. 답장 준비 상태는 실제 업무 상태와 별도로 표시합니다.

업무 상세의 **진행 기록**에서 진행 메모를 남기고 상태 변경·완료·재개 이력을 확인합니다. 처음 시작한 시각은 유지하고, 재개 시 현재 완료 시각은 비우되 이전 완료 기록은 이력에 보존합니다. 메모를 남겨도 답장 초안은 재생성되지 않습니다.

기존 DB는 시작 시 schema version 2로 자동 갱신됩니다. 마이그레이션 구현은 `back/db.py`에 있으며 기존 메일·업무·초안을 삭제하지 않습니다.

## 검증

```sh
.venv/bin/python -m pytest back/tests -q
npm test --prefix front
npm run build --prefix front
```

## 설계와 교체 지점

- [구현 범위와 설계 대비 차이](docs/09-mvp-implementation.md)
- [업무 수명주기 자동 관리 설계](docs/10-task-lifecycle-policy.md) — 후속 메일 기반 상태 판단, 자동 보관·휴면·재활성화는 후속 구현 예정
- [설계 문서 모음](docs/README.md)
- [Backend 실행 및 외부 수신 API](back/README.md)
- [Mock Agent와 발신함](server/README.md)
- [Frontend](front/README.md)

기존 Agent는 `AGENT_BASE_URL`과 `AGENT_TOKEN`으로 연결합니다. analyze·질문 판단·초안 생성 계약을 확인하고, 실제 발송 서비스는 목업 전용 `MAIL_SEND_BASE_URL`과 `/mock/send`를 실제 서비스 어댑터로 교체해야 합니다. 기존 루트 `server.py`와 `static/`은 [이전 데모](docs/legacy-demo.md)로 보존했습니다.
