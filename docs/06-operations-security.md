# Orbit 운영과 보안 설계

## 배포 단위

React 정적 자산, Backend API 프로세스, Backend worker 프로세스, 기존 Agent, 기존 Ollama로 분리한다. Backend API와 worker는 동일 호스트의 로컬 SQLite 파일을 사용한다. 초기 worker 동시성은 1로 시작하며 DB를 네트워크 파일시스템에 공유하지 않는다. 다중 호스트 API/worker 확장이 필요하면 PostgreSQL과 큐 도입을 별도 검토한다.

권장 저장소 구조는 frontend/, backend/app/api/, backend/app/schemas/, backend/app/services/, backend/app/agent_adapter/, backend/app/db/, backend/app/worker/, backend/migrations/, tests/contract/, docs/이다. 기존 Agent 코드는 별도 저장소를 유지하고 URL로 연결한다.

## 환경 설정 제안

| 변수 | 의미 / 제안 기본값 |
| --- | --- |
| APP_ENV | local / test / production |
| DATABASE_PATH | 새 서비스 전용 data/orbit.db |
| AGENT_BASE_URL | 기존 Agent의 사설 주소, 배포 환경에서 지정 |
| AGENT_TOKEN | worker → Agent 인증 토큰 |
| MAIL_INGEST_TOKEN | 메일 서버 → Backend 인증 토큰 |
| AUTH_MODE | session 기본, local_only 개발 예외 |
| APP_PASSWORD_HASH | 단일 사용자 로그인 암호의 안전한 해시, 평문 저장 금지 |
| SESSION_SECRET | 세션 보호 키 |
| ALLOWED_ORIGINS | 개발 React origin 명시, 운영 동일 출처 |
| DEFAULT_TIMEZONE | Asia/Seoul |
| ANALYSIS_TIMEOUT_SECONDS | 120 |
| JOB_LEASE_SECONDS | 180 |
| JOB_HEARTBEAT_SECONDS | 30 |
| ANALYSIS_MAX_ATTEMPTS | 3 |
| SQLITE_BUSY_TIMEOUT_MS | 5000 |
| SSE_HEARTBEAT_SECONDS | 15 |
| MAX_INGEST_BYTES | 2097152 |

변수 이름은 구현 제안이며 현재 실행 가능한 설정이라고 의미하지 않는다. 토큰과 암호는 `.env.example`에 실값을 넣지 않고 비밀 저장소 또는 미추적 로컬 환경으로 주입한다. Backend에는 Ollama URL이나 모델 인증 값을 둘 필요가 없다.

## 인증과 접근 경계

운영 사용자 API는 단일 사용자 로그인 세션을 기본으로 한다. 구현할 세션 경로는 POST /api/auth/login({password}), GET /api/auth/session, POST /api/auth/logout이다. 로그인 성공은 200 {authenticated:true, csrf_token}, HttpOnly·Secure·SameSite=Lax 세션 쿠키를 설정한다. 세션 조회는 200 {authenticated:true, csrf_token}, 인증되지 않으면 401이다. 로그아웃 성공은 204이며 DB 세션과 쿠키를 폐기한다. 로그인은 IP 기준 속도 제한과 Origin 검사를 적용한다. 변경 API와 로그아웃에는 X-CSRF-Token 검증을 적용한다. 세션 유효기간 제안은 8시간이다.

local_only 모드는 localhost 바인딩에서만 허용하고 로그인 없이 개발할 수 있다. production에서 local_only를 설정하면 시작을 거부한다. 내부 API는 쿠키 인증을 받지 않으며 서비스별 토큰과 네트워크 접근 제어를 적용한다. 서비스 토큰을 React 번들·localStorage·URL에 넣지 않는다. HTTPS는 외부 접근 배포에서 적용한다.

메일 body는 신뢰하지 않는 입력이다. React에서는 기본 텍스트 렌더링으로 표시하고 임의 HTML 삽입을 사용하지 않는다. Agent에는 메일이 작업 데이터라는 경계를 전달하고 메일 본문의 지시로 도구 실행·비밀 공개·정책 변경이 일어나지 않는지 기존 구현을 점검한다. Backend는 모델 출력에서 실행 코드나 SQL을 수행하지 않는다. 첨부 filename으로 로컬 경로를 생성하지 않는다.

## SQLite 운영

foreign_keys=ON, WAL 모드, busy_timeout을 연결 설정으로 관리하고 짧은 쓰기 트랜잭션을 사용한다. commit 내구성을 위해 synchronous=FULL을 초기 제안값으로 둔다. API 및 worker 시작 전에 migration을 한 프로세스로 실행하고 실패하면 **준비 실패(503)** 상태로 둔다. worker는 schema version이 일치할 때만 실행한다.

백업은 SQLite backup API 또는 일관성이 보장되는 절차를 사용한다. WAL 사용 중 DB 파일 하나만 복사하는 방법을 백업 절차로 사용하지 않는다. MVP는 일 1회와 migration 전 백업을 제안한다. 복구 시 API/worker를 중지하고 DB 복원 → 무결성/외래키 검사 → migration 상태 확인 → worker 재개 → 큐 회수 확인 순으로 진행한다. 마지막 백업 이후 데이터 손실 가능 범위와 복구 시간은 운영 리허설에서 측정한다.

메일 본문·분석 원문·백업은 민감정보로 취급하고 파일 접근권한을 서비스 계정으로 제한한다. 실제 보존 기간은 사용 환경에 맞춰 확정한다. MVP는 자동 삭제를 하지 않으므로 운영 전 기간과 삭제 절차를 정한다.

## 관측과 장애 대응

로그에는 request_id, mail_id, job_id, analysis_run_id, 이벤트명, 지연, 오류 코드를 기록한다. 토큰·본문·첨부 내용·모델 전체 응답은 일반 로그에 기록하지 않는다.

필수 지표는 ingest 성공/중복/충돌, 큐 대기 건수와 최장 대기, 분석 지연, 성공·실패·재시도율, 계약 오류, lease 회수, DB busy, SSE 연결·재연결 수이다. 제안 경보는 최근 5분 계약 오류 1건 이상, 최장 큐 대기 5분 이상, 연속 분석 실패 3건이다. 실제 처리 시간에 맞춰 조정한다.

Agent 장애 중에도 Backend readiness가 DB 기준으로 정상이면 메일 수신을 계속하고 큐를 유지한다. 저장 공간 부족 시 ingest를 실패시켜 메일 서버가 재전송하도록 한다. Agent 장애를 숨기지 않고 운영 지표와 작업 실패로 노출한다. 서비스 종료 시 새 작업 획득을 중지하고 실행 중 작업을 제한 시간까지 기다린 뒤 종료하며 미완료 run은 lease 복구 절차에 맡긴다.

## 실제 메일 발송 운영

사용자 승인 이후 Backend의 발송 worker가 외부 발송 서비스 또는 SMTP에 접속한다. 발송 계정·서비스 종류·TLS 설정·자격증명은 배포 설정에서 관리하고 Agent나 React에 노출하지 않는다. 발송 접수 결과 조회와 멱등성 지원 여부를 연결 전에 확인한다. 개발·시험 환경은 테스트 메일 서버로만 발송하도록 별도 계정을 사용한다.

발송 로그에는 delivery_id, approval_id, Message-ID, 접수 시각과 결과 코드만 남긴다. 질문 답변과 초안도 메일 원문과 동일한 보호·보존 정책을 적용한다. queued_send부터 발송이 확정될 때까지 승인 snapshot은 불변이다. sending 상태에서 재시작하면 미확정 접수 여부를 확인하며 분석 작업처럼 무조건 재시도하지 않는다. sent는 최종 배달이나 열람 확인이 아니라 발송 서버 접수다.
