# Orbit 우선순위 정책 계약과 초안

## 적용 범위

요청 추출 → 업무 분류 → 영향도 평가 → 시급성 평가 → 처리특성 분석 → P0~P3 결정 → 처리 순서의 흐름을 따른다. ITIL의 영향도·긴급도, Kanban 서비스 클래스, GTD의 빠른 처리 원칙을 참고하되 아래 결정표와 수치는 **이 프로젝트를 위한 제안**이다. 해당 방법론의 공식 규칙이나 기존 Agent의 구현을 재현한다고 주장하지 않는다.

기존 Agent의 실제 정책이 우선이다. 연동 시 이 문서와 차이가 있으면 policy_version을 기준으로 계약을 확정한다. Backend는 Agent의 priority_result를 보존하고 사용자 override만 별도로 적용한다.

## 입력 해석 제안

| 항목 | 제안 기준 |
| --- | --- |
| importance high | 조직 또는 여러 사용자의 핵심 서비스·중대한 업무 결과에 영향 |
| importance medium | 팀 단위 진행·일정에 영향 |
| importance low | 개인 수준, 우회 가능, 제한적인 영향 |
| importance unknown | 영향 범위 판단 근거 부족 |
| situation_urgency high | 지금 대응하지 않으면 피해가 빠르게 커짐 |
| situation_urgency medium | 지연 비용이 있으나 단시간 대기 가능 |
| situation_urgency low | 즉시 처리할 사유 없음 |
| incident_confirmed | 실제 장애 사실이 명시되면 true, 단순 장애 가능성만 있으면 null |

보낸 사람의 직급이나 “긴급”이라는 단어만으로 영향도 high 또는 장애 확인을 결정하지 않는다. impact_confidence < 0.6, importance/urgency unknown, 날짜 해석 불명확, 직접 근거 부재이면 needs_review=true를 제안한다. 이 임계값 역시 Agent와 합의할 값이다.

## 마감 긴급도 제안

`delta = due_at - reference_time`이다. 달력 시간 기준이며 업무일·공휴일 계산은 MVP에 포함하지 않는다.

| 조건 | deadline_urgency | 마감에 따른 urgency |
| --- | --- | --- |
| due_type=none, due_at=null | none | low |
| 마감 해석 불명확, due_at=null | unknown | unknown |
| delta < 0 | overdue | high |
| 0 <= delta <= 4시간 | imminent | high |
| 4시간 < delta <= 24시간 | soon | medium |
| delta > 24시간 | normal | low |

overdue는 due_at이 있고 delta<0인 경우에만 true다. 마감 시각과 정확히 같은 순간은 imminent다. due_at=null이면 overdue=false이지만 unknown과 none은 구별한다. urgency는 situation_urgency와 마감 urgency 중 더 높은 값을 사용한다. unknown은 알려진 값을 낮추지 않으며 둘 다 unknown이면 최종 urgency=unknown으로 남긴다.

날짜만 있는 명시적 마감은 제안상 해당 메일 시간대의 23:59:59로 해석하고 시간대가 없으면 Asia/Seoul을 사용한다. inferred 또는 애매한 상대 날짜는 검토 대상으로 표시한다. 실제 Agent와 동일한 규칙을 사용해야 한다.

## P0~P3 결정표 제안

P0는 `incident_confirmed=true AND importance=high AND situation_urgency=high`를 모두 만족하는 확인된 중대 장애로 제한한다. 마감 초과만으로 P0가 되지 않는다. 나머지는 아래 표를 사용한다.

| 영향도 / 최종 urgency | high | medium | low |
| --- | --- | --- | --- |
| high | P1 | P1 | P2 |
| medium | P1 | P2 | P2 |
| low | P2 | P2 | P3 |

unknown은 **이 초안의 Agent 계산 내부에서만** medium을 임시 적용하고 needs_review=true로 표시한다. 추출 필드의 unknown 값은 유지하며 reason_code에 UNKNOWN_INPUT을 추가한다. Backend가 누락 응답을 이 규칙으로 보정하는 것은 허용하지 않는다.

## 서비스 클래스와 quick_win 제안

서비스 클래스는 우선순위와 별개의 처리 방식이다. 아래 순서로 먼저 충족하는 조건을 적용한다.

1. P0 또는 확인된 장애이면서 urgency=high: expedite.
2. due_type이 explicit/relative이고 due_at이 존재: fixed_date.
3. 긴급하지 않은 예방·개선 업무로 분류되고 고정 마감 없음: intangible.
4. 나머지: standard.

예방·개선 여부는 확정된 업무 분류 사전에 매핑한다. 분류 사전이 없으면 intangible을 자동 추측하지 않는다. quick_win은 estimated_duration이 1~2분인 단순 실행 업무(task_type=action)일 때 true를 제안한다. 0 또는 null은 false다. quick_win 때문에 P0/P1을 건너뛰지 않는다. bottleneck은 동일 우선순위 내 처리 순서에 반영하며 영향도와 중복 가산하지 않는다.

## 화면 처리 순서

열린 업무(todo/in_progress/waiting)의 기본 정렬은 다음 튜플이다. done/cancelled는 기본 목록에서 제외하고 상태 필터로 조회한다.

`effective_priority ASC → service_class(expedite, fixed_date, standard, intangible) → current_overdue DESC → effective_due_at ASC NULLS LAST → bottleneck(true 우선) → quick_win(true 우선) → created_at ASC → id ASC`

P0가 가장 높다. current_overdue는 현재 시각과 사용자 마감 적용값으로 계산한 UI 지표다. Agent의 overdue·deadline_urgency·priority는 reference_time 시점의 snapshot이며 시간이 흘렀다고 Backend가 재계산하지 않는다. 화면에서 “분석 당시 판단”과 “현재 마감 경과”를 구분한다. 업무 우선순위를 자동 재평가하려면 별도 재분석 정책이 필요하며 MVP 자동 스케줄에는 포함하지 않는다.

## 사유 코드 제안

CONFIRMED_MAJOR_INCIDENT, HIGH_IMPACT, HIGH_SITUATION_URGENCY, DEADLINE_OVERDUE, DEADLINE_IMMINENT, FIXED_DEADLINE, BLOCKING_OTHER_WORK, QUICK_WIN, LOW_CONFIDENCE, UNKNOWN_INPUT, AMBIGUOUS_DUE_DATE, MISSING_EVIDENCE를 사용한다. 실제 Agent가 추가 코드를 반환할 수 있으며 Backend는 알 수 없는 코드를 버리지 않는다. 사람이 읽는 사유와 근거 문장은 별도로 보존한다.

## 정책 검증 예시

| 사례 | 기대 결과 |
| --- | --- |
| 확인된 전사 장애, 영향 high, 상황 high | P0, expedite |
| 영향 low, 상황 low, 마감 1시간 후 | P2, fixed_date, imminent |
| 영향 medium, 상황 low, 마감 없음, 2분 업무 | P2, standard, quick_win=true |
| 영향 low, 상황 low, 마감 없음 | P3 |
| 영향 unknown, urgency unknown | P2 임시값, needs_review=true |
| 마감이 reference_time과 같음 | overdue=false, imminent |
| 업무 요청이 없는 안내 메일 | requests=[], 정상 분석 완료 |

이 예시는 제안 정책의 테스트 oracle이다. 기존 Agent의 실제 policy_version을 확정하면 기대값을 그 버전으로 교체한다.

## 빠른 처리와 답장 자동화의 구분

quick_win은 기존 정책의 빠른 처리 후보이며 reply_mode는 답장으로 업무를 처리할 수 있는지를 나타낸다. 답장 초안이 자동 생성되어도 우선순위 P0~P3는 유지한다. UI는 우선순위 목록과 함께 답변 대기·초안 승인 대기 목록을 제공하여 사용자가 짧은 조작으로 간단한 업무를 끝낼 수 있게 한다. 초안 생성 가능 여부는 사용자 질문·답변과 연계하며 상세 흐름은 [답장 설계](08-reply-workflow.md)를 따른다.
