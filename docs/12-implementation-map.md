# O'Navi 구현 구조와 검증

[사용 가이드](11-user-guide.md)는 화면 조작을, 이 문서는 상태를 바꾸는 코드와 저장 위치를 설명합니다. 요청 필드와 응답 형식은 실행 중인 [Backend OpenAPI](http://127.0.0.1:8000/docs)와 [목업 OpenAPI](http://127.0.0.1:8001/docs)에서 확인합니다.

## 구성과 실행 범위

```mermaid
flowchart LR
  UI["React · Vite 5173"] -->|/api| API["FastAPI 8000"]
  API --> DB[("SQLite · orbit.db")]
  DB -->|jobs| W["내장 작업자"]
  W -->|분석 · 질문 · 초안| M["목업 8001"]
  W -->|승인된 발송| M
  M -->|발신 기록| O[("mock-outbox.db")]
  W -->|결과 · 알림| DB
  API -->|SSE| UI
```

| 경계 | 현재 역할 |
| --- | --- |
| [화면 진입점](../front/src/App.jsx) | 메뉴, 보드와 필터, 상세 패널, 답장 승인, 알림 이동을 조합합니다. |
| [API](../back/main.py) · [입력 모델](../back/models.py) · [서비스](../back/service.py) | 요청을 검증하고 SQLite 트랜잭션 안에서 업무 변경, 이력, 큐, 승인 정보를 저장합니다. |
| [작업자](../back/worker.py) · [응답 계약](../back/contracts.py) | 작업을 가져와 외부 HTTP 호출 후 응답과 버전을 검증합니다. DB 쓰기 잠금을 잡은 채 Agent를 기다리지 않습니다. |
| [목업](../server/main.py) | 줄 단위 업무 추출, 키워드 분류, 질문, 템플릿 초안, 로컬 발신함 접수를 담당합니다. |
| [데이터베이스](../back/db.py) · [기본 스키마](../back/schema.sql) | 기본 파일은 `data/orbit.db`입니다. 스키마 파일을 적용한 뒤 시작 시 버전별 변경을 실행합니다. |
| [브라우저 푸시](../back/push.py) | 사용자가 구독한 브라우저에 알림을 보냅니다. 실제 푸시는 외부 공급자 연결이 필요합니다. |

**운영 경계** — 단일 사용자 로컬 개발 환경입니다. [설정](../back/config.py)은 `APP_ENV=local`만 허용합니다. 내부 수신 토큰과 Host·Origin 검사는 있으나 사용자 로그인이나 역할별 권한은 없습니다. 댓글 작성자명은 브라우저의 표시 이름을 사용합니다. 기본값은 ‘나’이며 로그인 기반 소유권 검사는 없습니다. 앱과 내장 작업자를 한 프로세스로 실행합니다.

실제 Ollama 추론, 외부 메일함 동기화, SMTP 발송은 기본 구성에 없습니다. 분석과 발송은 각각 `AGENT_BASE_URL`과 `MAIL_SEND_BASE_URL`로 분리되며 실제 연동에는 응답 계약과 발송 어댑터 검증이 필요합니다. 루트의 `server.py`, `static/`, `data/workspace.db`는 [이전 데모](legacy-demo.md)용입니다.

## 메일 한 건의 처리 경로

```mermaid
sequenceDiagram
  participant U as 사용자
  participant B as Backend
  participant W as 작업자
  participant M as 목업
  U->>B: 테스트 메일 수신
  B-->>U: 접수 후 분석 대기
  W->>M: analyze
  M-->>W: 업무 0건 이상
  opt 최초 분석에 업무가 있는 경우
    W->>M: reply-plan
    opt 회신할 항목이 있는 경우
      opt 필수 정보 부족
        B-->>U: 질문 표시
        U->>B: 답변 저장 및 생성 요청
      end
      W->>M: reply-draft
      B-->>U: 초안 검토
      U->>B: 최신 버전 승인
      W->>M: mock/send
      M-->>W: 접수 결과
      opt 접수 성공 및 연결 업무 존재
        B-->>U: 완료 여부 확인
        U->>B: 선택한 업무 완료 또는 상태 유지
      end
    end
  end
```

1. **수신** — `source`와 `external_mail_id`가 같고 내용도 같으면 기존 메일과 작업을 반환합니다. 같은 식별자에 내용이 다르면 `409 MAIL_ID_CONFLICT`입니다. 신규 메일, 분석 작업, 수신 알림은 한 트랜잭션에 저장됩니다.
2. **분석** — 첫 적용 결과만 카드로 만듭니다. 목업은 공지에 업무 0건을 반환할 수 있고 일반 본문은 비어 있지 않은 줄을 최대 10개 처리합니다. ‘오늘’은 분석 기준 시각에서 3시간 후로 계산합니다. 재분석은 비교용으로 저장합니다.
3. **질문과 초안** — 최초 업무가 있으면 계획을 세웁니다. 모든 항목이 수동 처리 대상이면 자동 답장 흐름을 종료합니다. 회신 대상에 질문이 있으면 `waiting_user`, 없으면 `generating`으로 진행합니다. 초안 생성 중 추가 질문으로 돌아갈 수도 있습니다. 직접 답장 시작은 기존 진행 건을 재사용하거나 새 질문을 만듭니다.
4. **검토** — [답장 도우미](../front/src/ReplyAssistant.jsx)에서 답변과 초안을 확인합니다. 편집한 초안은 저장해야 승인할 수 있습니다. [업무 연결](../front/src/ReplyTasks.jsx)은 초안이 다루는 업무와 별도입니다. 수동 연결만으로 본문을 다시 쓰지 않습니다.
5. **승인과 발송** — 최신 초안, 워크플로, 초안 대상 업무의 버전을 검사합니다. 승인 시점의 내용을 별도 발송 기록에 고정합니다. 새 발송은 업무 상태 변경을 `unchanged`로 고정합니다. `queued_send → sending → sent`에서 sent는 목업 접수 성공입니다.
6. **완료 확인** — 발송 성공 후 연결 업무가 있고 아직 처리하지 않았다면 `completion_pending`이 켜집니다. 선택한 카드와 버전을 보내면 해당 카드만 완료됩니다. 빈 선택을 확정하면 기존 상태로 확인을 종료합니다. **나중에**는 완료 결정을 저장하지 않습니다.

### 문제가 생기면

| 증상 | 확인할 곳과 동작 |
| --- | --- |
| 분석 후 카드가 없음 | 받은 메일에서 분석 상태와 결과 건수를 봅니다. 업무 0건인 성공과 분석 실패를 구분합니다. |
| 초안 승인이나 카드 변경이 거절됨 | `VERSION_CONFLICT`, `ORDER_CHANGED`, `BOARD_CHANGED`는 최신 데이터를 다시 조회하고 대상과 위치를 재확인합니다. 발송 처리 중 잠긴 업무는 상태를 먼저 확인합니다. |
| 초안이 바뀌거나 재검토가 뜸 | 업무 변경은 관련 자동 답장의 재계획을 유발할 수 있습니다. 메모와 같은 구간 안의 순서 변경은 초안을 무효화하지 않습니다. `merge_review`는 기존 병합 자료를 위한 경로입니다. 신규 병합 UI와 API는 없습니다. |
| 생성 실패 | 재시도 가능한 분석·계획·초안 작업은 최초 실행을 포함해 최대 3회 시도합니다. 입력과 마지막 오류를 확인합니다. |
| 발송 결과 불명 | `send_unknown`은 자동 재발송하지 않습니다. 목업 발신함과 승인 기록을 대조합니다. 작업자 재시작 후 발송 중 임대 시간이 만료된 경우도 같은 원칙입니다. |

## 업무와 보드 데이터

- **현재 보드** — `boards.closed_at IS NULL`인 행은 하나입니다. [보드 전환](../back/main.py)은 사용자가 보고 있던 `current_id`를 검사하고 현재 완료 업무의 `archived_board_id`를 지정한 뒤 이전 보드 종료와 새 보드 생성을 함께 처리합니다. 진행 업무를 복제하지 않습니다.
- **백로그 복귀** — [보드 화면](../front/src/Boards.jsx)에서 이동을 확인하면 현재 업무 버전과 `target_board_id`를 보냅니다. 목표 보드가 바뀌었다면 변경을 거절합니다. 완료를 해제하면 DB 트리거가 보관 연결을 지웁니다.
- **시각** — `created_at`은 최초 생성, `started_at`은 최근 할 일 복귀 이후 첫 진행, `completed_at`은 현재 완료 시각입니다. `due_at`은 별도 마감입니다. [상태 전환](../back/service.py)의 `progress_times`와 [직접 등록](../back/main.py)을 함께 확인합니다.
- **시간 계산** — [work_time.py](../back/work_time.py)는 상태가 바뀐 이력만 시간순으로 읽습니다. 진행 중으로 생성된 카드도 포함합니다. 끝나지 않은 구간은 [상세 화면](../front/src/TaskProgress.jsx)이 현재 시각까지 더합니다. 할 일 복귀로 현재 시작 시각을 비워도 이전 진행 구간은 남습니다.
- **통계** — [서버 집계](../back/work_time.py)는 보드와 검색 조건을 적용한 전체 결과에서 P0~P3별 건수(priorities)를 셉니다. 시작·완료·마감과 진행 이력이 확인되는 업무만 시간과 기한 지표에 포함합니다. [화면](../front/src/WorkTime.jsx)은 전체 완료 건수에서 tracked를 빼 제외 건수를 표시합니다. missing은 사유별 건수라 중복될 수 있습니다. 대상이 없으면 시간과 준수율만 숨깁니다.
- **분류** — [분류 서비스](../back/classification.py)가 프로젝트와 업무 유형의 목록, 연결, 추천을 관리합니다. [업무 상세](../front/src/CardDetail.jsx)는 변경한 항목만 전송합니다. 분류 선택·해제와 추천 검토는 label_changes로 각각 즉시 저장합니다. [분류 선택](../front/src/TagPicker.jsx)의 즐겨찾기·최근 사용·보관은 브라우저별 설정입니다. [카드 표시](../front/src/boardData.js)는 프로젝트를 먼저 배치합니다. 현재 보관 설정은 서버의 연결과 추천에 영향을 주지 않습니다. [공통 보관 기획](13-classification-archive.md)은 미구현입니다.

### 우선순위와 순번

[목업 분석](../server/main.py)은 제목 또는 본문에 ‘장애’가 있으면 P0, 그 외에는 요청 줄에 ‘오늘’이 있으면 P1, 빠른 회신 키워드가 있으면 P3, 나머지는 P2로 지정합니다. [우선순위 설계안](05-priority-policy.md)의 세부 점수표는 이 목업에 적용되지 않습니다.

[순번 조정](../front/src/TaskOrder.jsx)은 같은 열과 구간에서 기준 카드 앞뒤에 삽입할 위치를 보냅니다. 회신 대기와 진행 중은 같은 열의 순번을 공유합니다. 서버는 업무 버전, 기존 위치와 기준 카드를 확인한 후 순번을 저장합니다. 구간 변경에는 우선순위 변경 사유가 남습니다. 적용한 우선순위와 분석 당시의 원본 판단은 별도로 보존됩니다.

### 조회와 동기화

[boardData.js](../front/src/boardData.js)는 변경 번호를 먼저 읽고 변경된 자원만 요청합니다. [board_feed.py](../back/board_feed.py)는 최초 목록 이후 변경 카드와 제거 ID를 전달합니다. SSE는 갱신 신호이며 5초 주기 조회를 병행합니다. 댓글 본문은 상세를 열 때 별도로 가져옵니다.

[칸반](../front/src/TaskBoard.jsx)은 [열별 가상 목록](../front/src/LaneList.jsx)을 사용합니다. 보드의 [필터](../front/src/BoardFilters.jsx)와 [정렬](../front/src/TaskSort.jsx)은 브라우저에서 적용합니다. [캘린더](../front/src/TaskCalendar.jsx)는 [선택한 이전 보드](../front/src/CalendarBoards.jsx)의 완료 업무를 추가로 가져와 필터를 공유합니다. 표시 기준은 due_at, created_at, started_at 중 하나입니다. 달력은 월별 서버 조회가 아니므로 전체 보드를 선택하면 과거 자료도 불러옵니다. 일반 백로그는 서버에서 검색하고 기본 50건씩 표시합니다.

## 주요 API 찾기

아래는 Backend의 주요 경로입니다. [전체 경로와 입력 모델](03-api-specification.md)을 함께 참고하세요. 전체 필드, 필수 헤더와 검증 규칙은 [라우트](../back/main.py)와 실행 중인 OpenAPI를 확인합니다.

| 목적 | 메서드와 경로 |
| --- | --- |
| 수신과 시드 | `POST /internal/mail-ingest` · `GET /api/demo/samples` · `POST /api/demo/ingest` · `POST /api/demo/seed` |
| 메일과 재분석 | `GET /api/mails` · `GET /api/mails/{mid}` · `POST /api/mails/{mid}/analyses` |
| 변경 조회 | `GET /api/versions` · `GET /api/board-feed` · `GET /api/events` |
| 보드와 백로그 | `POST /api/boards` · `PATCH /api/boards/{board_id}` · `GET /api/backlog` |
| 업무 | `POST /api/tasks` · `PATCH /api/tasks/{tid}` · `PUT /api/tasks/{tid}/position` · `PUT /api/tasks/{tid}/viewed` |
| 메모와 댓글 | `GET /api/tasks/{tid}/history` · `POST /api/tasks/{tid}/notes` · `GET /api/tasks/{tid}/comments` · `POST /api/tasks/{tid}/comments` |
| 댓글 관리 | `PATCH /api/tasks/{tid}/comments/{cid}` · `DELETE /api/tasks/{tid}/comments/{cid}` |
| 분류 | `GET /api/classifications` · `POST /api/classifications` · `POST /api/tasks/{tid}/classifications/batch` · `POST /api/classification-suggestions/{sid}/review` |
| 답장 시작과 질문 | `POST /api/mails/{mid}/reply` · `GET /api/reply-workflows` · `PUT /api/reply-workflows/{wid}/answers` · `POST /api/reply-workflows/{wid}/generate` |
| 연결과 승인 | `PUT /api/reply-workflows/{wid}/tasks` · `PATCH /api/reply-drafts/{did}` · `POST /api/reply-drafts/{did}/approve-and-send` |
| 발송 결과 | `GET /api/deliveries` · `POST /api/deliveries/{did}/resolve` |
| 알림 | `GET /api/notifications` · `PATCH /api/notifications/{nid}` · `POST /api/notifications/read-all` · `DELETE /api/notifications/read` |
| 웹 푸시 | `GET /api/push/key` · `POST /api/push/subscriptions` · `DELETE /api/push/subscriptions` |

- 외부 수신은 Bearer 토큰을 사용합니다. [수신 예시](../back/README.md)를 참고합니다. 재분석, 일괄 시드, 발송 승인은 `Idempotency-Key`를 사용합니다.
- 보드 변경 조회는 `since`에 직전 revision을 보냅니다. 백로그는 `q`, `board_id`, `order`, `offset`, `limit`을 받고 `stats=true`일 때 통계를 포함합니다.
- [알림 화면](../front/src/Notifications.jsx)의 읽음 상태와 업무의 `viewed_at`은 별개입니다. [마감 검사](../back/service.py)는 아직 마감하지 않은 3시간 이내의 미완료 업무를 대상으로 합니다. [푸시 설정](../front/src/PushSettings.jsx)과 [구독 처리](../back/push.py)는 별도 경로입니다.

## 설치와 검증

[기본 설치와 실행](../README.md#설치와-실행)은 저장소 루트에서 진행합니다. Windows PowerShell에서는 다음 명령으로 환경을 준비하고 아래 세 실행 명령을 각각 별도 터미널에서 실행할 수 있습니다. 예시는 Python 3.11과 Node.js 22.12 이상 기준입니다.

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock.txt
npm.cmd ci --prefix front
```

```powershell
.\.venv\Scripts\python.exe -m uvicorn server.main:app --host 127.0.0.1 --port 8001
.\.venv\Scripts\python.exe -m uvicorn back.main:app --host 127.0.0.1 --port 8000
npm.cmd run dev --prefix front
```

모듈 누락이 발생하면 먼저 Vite를 종료하고 잠금 파일 기준으로 `npm.cmd ci --prefix front`를 실행합니다. Windows의 EPERM 오류는 오류 메시지에 나온 파일을 다른 프로세스가 사용 중인지, 해당 경로에 쓰기 권한이 있는지 확인합니다.

[운영과 백업](06-operations-security.md)을 참고해 기존 DB는 갱신 전에 SQLite 백업 도구로 별도 보관합니다. 스키마 v15는 상태 이력으로 시작 시각을 보정하며 v16은 기존 댓글을 유지하고 edited_at을 추가합니다. v17에서는 답장별로 최신 답변 요청 알림을 보존하고 지난 요청은 목록에서 숨깁니다. 새 질문은 SSE와 푸시가 인식할 수 있도록 새 알림 ID를 받습니다. 과거 v2 이관 시 완료 이력이 없던 자료는 당시 수정 시각이 완료 시각으로 사용됐을 수 있습니다. 테스트 데이터 생성과 보드 전환은 영구 저장되므로 실사용 데이터와 분리합니다.

| 검증 대상 | 실행하거나 확인할 파일 |
| --- | --- |
| 수신, 중복, 재분석, 승인, 복구, 보드 이월, 시각, 통계 | [test_flow.py](../back/tests/test_flow.py) |
| 분류와 알림 | [test_classification.py](../back/tests/test_classification.py) · [test_notifications.py](../back/tests/test_notifications.py) |
| 화면 간 흐름, 필터 초기화, 발송 후 처리 | [App.test.jsx](../front/src/App.test.jsx) |
| 필터 경계, 캘린더, 진행 기록 | [BoardFilters.test.jsx](../front/src/BoardFilters.test.jsx) · [TaskCalendar.test.jsx](../front/src/TaskCalendar.test.jsx) · [TaskProgress.test.jsx](../front/src/TaskProgress.test.jsx) |
| 상세 편집, 분류 편집, 댓글 등록·수정·삭제 | [CardDetail.test.jsx](../front/src/CardDetail.test.jsx) · [Classifications.test.jsx](../front/src/Classifications.test.jsx) · [Comments.test.jsx](../front/src/Comments.test.jsx) |
| 정렬, 위치, 변경분 반영 | [TaskBoard.test.jsx](../front/src/TaskBoard.test.jsx) · [TaskSort.test.jsx](../front/src/TaskSort.test.jsx) · [boardData.test.js](../front/src/boardData.test.js) |

```sh
.venv/bin/python -m pytest back/tests -q
npm test --prefix front
npm run build --prefix front
```

자동 테스트에서는 목업과 임시 DB를 사용합니다. 실제 외부 메일 도착이나 브라우저별 OS 푸시 수신까지 보장하지 않습니다. 화면 동작을 바꿀 때는 [사용 가이드](11-user-guide.md)와 해당 테스트를 함께 갱신합니다. API·저장 구조가 바뀌면 위 표와 마이그레이션 기준도 확인합니다.
