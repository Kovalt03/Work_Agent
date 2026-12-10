# Orbit 메일 업무 Agent 설계 문서

작성일: 2026-12-10 · 갱신일: 2026-12-11 · 설계 버전: 0.3 · 상태: MVP 구현 및 후속 설계

반복적이고 다량의 업무 메일에서 우선순위를 판단하는 노력과 비용을 줄이고, 단순 답장·정보 제공 업무를 사용자 확인을 거쳐 빠르게 끝내는 시스템의 개발 기준이다. Agent는 업무 카드를 만들고 우선순위를 분류하며, 답장에 부족한 정보를 질문한 뒤 사용자 답변으로 초안을 생성한다. 사용자는 초안을 편집하고 승인하여 실제 메일을 전송한다. 사용자가 지정한 React → FastAPI Backend → FastAPI Agent → Ollama 구조와 Backend → SQLite 구성을 따른다. 기존 Agent → Ollama 연결은 재구현하지 않는다. 질문 판단·초안 생성 기능의 지원 여부는 별도로 확인한다.

## 문서 목록

| 문서 | 용도 |
| --- | --- |
| [업무 수명주기 자동 관리](10-task-lifecycle-policy.md) | 완료 조건, 후속 메일 연결, 자동 휴면·보관·재활성화 설계 |
| [실행 가능한 MVP](09-mvp-implementation.md) | 현재 코드와 목표 설계의 차이, 실행 및 검증 |
| [기본 설계](01-project-design.md) | 범위, 요구사항, 화면, 책임과 완료 기준 |
| [아키텍처와 실행 흐름](02-architecture.md) | 컴포넌트, 시퀀스, 작업 큐, 장애 복구 |
| [API 명세](03-api-specification.md) | 내부 API, 프론트 API, 오류, SSE |
| [데이터 모델](04-data-model.md) | SQLite 테이블, 관계, 무결성, 저장 규칙 |
| [우선순위 정책](05-priority-policy.md) | Agent 정책 계약, P0~P3 제안, 검토와 정렬 |
| [운영과 보안](06-operations-security.md) | 설정, 배포, 접근 제어, 관측, 복구 |
| [구현 계획과 검증](07-implementation-plan.md) | 단계, 연동 체크리스트, 수용 테스트 |
| [질문과 답장 처리](08-reply-workflow.md) | 필요 정보 질문, 초안 생성, 편집·승인·발송 계약 |
| [정상 요청과 응답 예시](examples/) | ingest, analyze, 업무 수정 JSON |

## 확정된 요구와 설계 제안

**사용자 확정 요구:** React 프론트, FastAPI Backend, FastAPI Agent, Ollama Qwen3:4b, SQLite, 메일 수신·분석·저장·업무 카드·우선순위·사용자 질문과 답변·AI 답장 초안·사용자 편집 및 승인 후 실제 전송·알림. Agent가 추출과 우선순위를 담당하며 Agent → Ollama 연결은 이미 별도로 완성되어 있다.

**이 문서의 제안:** 단일 사용자 MVP, DB 기반 영속 작업 큐, Backend worker, 동기 Agent 응답과 비동기 사용자 흐름, SSE 알림, 아래 경로의 사용자 API, 데이터 모델, 재시도 수치, 우선순위 수치와 enum. 실제 Agent 코드 및 계약은 아직 제공되지 않았으므로 일치 여부를 검증해야 한다. 제안은 이미 구현된 기능을 의미하지 않는다.

## 연동 전 확인 사항

| 항목 | v0.2 설계 기준 | 확정이 필요한 내용 |
| --- | --- | --- |
| `received_id` | 선택 문자열로 보존하고 `received_at`을 수신 시각으로 추가 | 수신 식별자인지 `received_at`의 오기인지 |
| Agent 응답 | `requests[]` 각 원소에 `item_index`, `extraction`, `priority_result` | 실제 Agent의 중첩 구조와 enum, null 허용 여부 |
| `servcie_class` | 표준 이름은 `service_class` | 기존 응답이 오타를 사용하면 adapter에서 변환 |
| 마감과 시간대 | UTC 저장, 화면 Asia/Seoul, reference_time 고정 | 메일의 시간대 부재 시 해석 규칙을 Agent와 일치시킬 것 |
| 사용자 범위 | 단일 사용자와 서비스 인증 | 다중 사용자·공유 메일함은 별도 권한 모델 필요 |
| 첨부파일 | 메타데이터만 수집 | 기존 Agent가 첨부 본문을 분석하는지 |
| 정책 | Agent가 결정, Backend는 보존·표시 | 정책 버전과 실제 결정표 |
| 메일 발신 | 사용자 승인 후 Backend가 실제 전송 | 발송 서비스, 계정, 인증, 전송 결과 조회 기능 |
| 답장 Agent 기능 | 필요 정보 판별과 초안 생성을 내부 API로 연결 | 기존 Agent에 해당 기능이 구현되어 있는지 |

미확정 계약은 `backend/agent_adapter` 경계에서 처리한다. 원본 응답과 변환 결과를 구분해 보존하며 값을 임의로 추측하거나 누락된 중요도를 기본 P3로 덮어쓰지 않는다.

## 현재 저장소와의 관계

현재 `server.py`는 Python 표준 HTTP 서버이고 `static/`은 Custom Elements 기반 데모이며 `data/workspace.db`는 전체 상태 JSON을 저장한다. 현재 front/back/server에 로컬 MVP를 구현했다. 실제 지원 범위와 목업 경계는 [MVP 구현 범위](09-mvp-implementation.md)를 따른다. 기존 데모 데이터는 백업 후 별도의 새 DB로 이관하며 `/api/state` 전체 덮어쓰기 API는 새 서비스에서 사용하지 않는다.

## 자동 관리 후속 방향

사용자가 매번 완료·보관 상태를 관리하지 않도록 완료 조건과 후속 메일을 근거로 시스템이 수명주기를 관리한다. 업무 상태와 주의 필요 여부를 분리하며, 오래된 미해결 업무는 완료가 아니라 휴면으로 다룬다. 세부 설계와 구현 순서는 [자동 관리 정책](10-task-lifecycle-policy.md)을 따른다. 자동 보관 7일·휴면 30일은 제안값이며 현재 MVP에는 적용되지 않았다.
