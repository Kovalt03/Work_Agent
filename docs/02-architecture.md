# Orbit 아키텍처와 실행 흐름

## 논리 구조

```mermaid
flowchart LR
    M[테스트 메일 서버 SMTP] -->|POST /internal/mail-ingest| B[Backend FastAPI]
    U[사용자 브라우저 React] -->|REST API| B
    B -->|SSE 알림| U
    B --> D[(SQLite)]
    W[Backend worker] --> D
    W -->|POST /internal/analyze| A[Agent FastAPI]
    A -->|POST /api/chat| O[Ollama Qwen3:4b]
    W -->|질문 판단과 초안 생성| A
    W -->|사용자 승인된 답장 전송| S[발송 서버 또는 메일 서비스]
```

React는 브라우저에서 실행된다. 사용자 브라우저와 React는 서로 다른 서버 홉이 아니다. 배포 시 정적 호스팅 또는 reverse proxy가 React 자산을 제공하고 `/api/*`를 Backend로 전달한다. 내부 ingest는 테스트 메일 서버만 접근하고 analyze는 worker만 접근한다.

## 최초 분석 시퀀스

```mermaid
sequenceDiagram
    participant M as 메일 서버
    participant B as Backend
    participant D as SQLite
    participant W as Worker
    participant A as Agent
    participant R as React
    M->>B: POST /internal/mail-ingest
    B->>D: 메일 + job + run + 수신 알림을 한 트랜잭션으로 저장
    D-->>B: commit
    B-->>M: 202 Accepted, mail_id/job_id
    R->>B: GET /api/events (SSE)
    B-->>R: mail.received
    W->>D: 대기 run 획득과 lease 설정
    W->>A: POST /internal/analyze
    A-->>W: JSON 분석 결과
    W->>W: 계약/ID/enum/시간 검증
    W->>D: run 완료 + 업무 + 완료 알림 원자적 저장
    B-->>R: analysis.completed
    R->>B: 메일/업무 최신 데이터 조회
```

메일 서버의 202는 DB 저장과 큐 등록 완료를 의미하며 분석 완료를 의미하지 않는다. Backend → Agent 호출은 동기 HTTP 응답이다. 따라서 Agent가 202와 callback으로 응답하는 구현이라면 이 계약을 먼저 변경해야 한다.

## 영속 큐와 실행 식별자

`job_id`는 사용자의 분석 요청 한 번이다. 최초 수신 또는 수동 재분석마다 새 job을 만든다. `analysis_run_id`는 job 내 네트워크 호출 시도 한 번이다. 재시도 시 run ID를 새로 만들고 job ID와 `reference_time`은 유지한다. 재분석은 새 job과 새 reference_time을 생성한다.

메일당 활성 job은 하나만 허용한다. worker는 짧은 `BEGIN IMMEDIATE` 트랜잭션에서 실행 가능한 run을 조건부 갱신하여 획득한다. Agent HTTP 호출 중에는 DB 트랜잭션을 열어 두지 않는다. job에는 현재 유효한 run ID를 기록한다.

제안 기본값은 분석 timeout 120초, lease 180초, heartbeat 30초, 총 3회 시도, 실패 후 대기 5초·30초와 작은 jitter이다. 실제 Agent 지연에 맞춰 조정한다. 장시간 처리 중에는 heartbeat가 lease를 연장한다. 모든 큐 시각은 UTC이다.

job 상태는 `queued → running → succeeded | failed`이며 재시도 대기는 `running → queued`로 표현한다. run 상태는 `queued → running → succeeded | failed | timed_out | abandoned`이다. 재시작 시 lease가 만료된 running run을 abandoned로 전환하고 시도 한도 내에서 새 run을 등록한다. 해당 동작과 job 상태 갱신은 한 트랜잭션이다.

## 결과 적용과 장애 규칙

Agent 호출은 적어도 한 번 실행될 수 있다. timeout은 Agent 측 실행 취소를 보장하지 않으므로 추론의 중복 수행은 가능하다. 결과 적용은 현재 job의 유효 run인지, run이 아직 running인지, lease owner가 일치하는지를 트랜잭션 안에서 확인한다. 오래된 응답은 업무에 반영하지 않는다.

- 429, 502/503/504, 연결 실패, timeout은 제한적으로 재시도한다. 다른 5xx도 기본 재시도 대상으로 분류한다.
- 인증 실패, 요청 4xx, 응답 스키마 불일치, 응답 ID 불일치는 재시도 없이 실패 처리한다. 429는 예외다.
- 결과·업무·알림 커밋 전 죽으면 lease 회수 후 다시 시도한다. 커밋 후 죽으면 완료된 run을 다시 반영하지 않는다.
- 수신 트랜잭션이 실패하면 202를 반환하지 않는다. 메일 서버는 동일 외부 ID로 재전송한다.
- SQLite 잠금 충돌은 짧은 로컬 재시도 후 503과 Retry-After를 반환한다. 성공 여부가 불확실한 ingest도 같은 ID로 재전송한다.

## 재분석과 사용자 변경

첫 성공 결과는 `applied_run_id`가 비어 있을 때 업무로 자동 반영한다. 업무가 0개여도 applied_run_id는 기록한다. 이후 재분석 성공은 후보 결과로 저장하고 `analysis.review_required` 알림을 만든다. 기존 업무는 자동 교체하지 않는다. item_index는 run 안에서만 의미가 있으므로 이전 run의 업무와 인덱스로 매칭하지 않는다.

MVP에서는 재분석 결과 조회와 비교까지만 제공한다. 사용자는 기존 업무를 직접 수정할 수 있다. 후보 전체 교체·병합 API는 범위 밖이며 재분석 버튼에는 “기존 업무는 자동 변경되지 않습니다”를 표시한다.

## 알림 전달

notification 테이블이 영속 이벤트 저장소 역할을 한다. 업무 트랜잭션과 함께 알림을 삽입한다. SSE 연결은 새로운 notification ID를 주기적으로 조회해 전달한다. 메모리 publish만으로 전달하지 않으므로 API와 worker 프로세스가 분리되어도 동작한다.

SSE는 적어도 한 번 전달하며 React는 알림 ID로 중복 제거한다. 연결 시 커서 이후의 이벤트를 순서대로 재생한다. SSE 장애 시 15초 polling으로 전환하고 재연결 시 화면 데이터를 다시 조회한다. 알림 읽음과 SSE 수신 커서는 별개다.

## 질문부터 답장 발송까지

```mermaid
sequenceDiagram
    participant U as 사용자 React
    participant B as Backend와 worker
    participant A as Agent
    participant S as 발송 서비스
    B->>A: 업무 카드 기반 답장 계획 요청
    A-->>B: 답장 가능 여부와 부족 정보 질문
    B-->>U: 답변 요청 알림
    U->>B: 질문 답변 저장
    B->>A: 원문과 업무와 사용자 답변으로 초안 요청
    A-->>B: 답장 초안
    B-->>U: 초안 준비 알림
    U->>B: 초안 편집
    U->>B: 최신 버전 승인 및 전송
    B->>B: 승인 snapshot과 발송 outbox 원자적 저장
    B->>S: 승인된 내용 전송
    S-->>B: 접수 결과
    B-->>U: 발송 결과와 업무 상태 갱신
```

필요 정보가 없으면 질문 단계를 건너뛴다. 답변 부족 시 추가 질문을 표시하고 내용을 추측하지 않는다. 생성과 발송은 서로 다른 영속 작업이다. 생성의 재시도 규칙을 외부 발송에 그대로 적용하지 않는다. 구체적 계약과 상태 전이는 [질문과 답장 처리](08-reply-workflow.md)를 따른다.
