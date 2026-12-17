# O'Navi 우선순위와 정렬

## 현재 적용하는 규칙

[목업](../server/main.py)의 정책 버전은 `mock-not-production-v1`입니다. 제목이나 본문에 [공지]가 들어가면 업무를 만들지 않습니다. 그 외에는 본문의 빈 줄을 제외하고 앞에서 최대 10줄을 처리합니다. 다음 조건을 위에서부터 적용합니다.

| 조건 | 우선순위 |
| --- | --- |
| 제목 또는 본문에 ‘장애’가 있음 | 메일 전체 P0 |
| 해당 줄에 ‘오늘’이 있음 | P1, 마감은 분석 기준 시각에서 3시간 뒤 |
| 해당 줄에 ‘알려’, ‘답장’, ‘확인’, ‘정보’, ‘회신’ 중 하나가 있음 | P3 |
| 그 밖의 요청 | P2 |

장애 메일이라도 ‘오늘’이 있는 줄에는 마감을 기록합니다. 장애가 없고 빠른 회신 키워드가 있으면 P1도 quick_win이 될 수 있습니다. 이 값은 답장 가능 여부와 별개입니다. 직접 등록하는 업무의 API 기본값은 P2입니다.

## 화면 처리 순서

[칸반 정렬](../front/src/TaskSort.jsx)에서 **우선순위 높은 순**은 P0부터 P3까지, 저장한 board_position, 이른 마감, 카드 ID 순으로 비교합니다. 순번과 마감이 비어 있으면 각 비교에서 뒤로 갑니다. 진행 중과 회신 대기는 같은 열 안에서 순번을 공유합니다.

- 같은 열에서 카드 위쪽 또는 아래쪽으로 끌면 대상 카드 구간의 앞뒤에 배치합니다. 다른 열로 끌면 상태를 변경합니다.
- 카드의 구간 선택은 새 구간 맨 위로, 드래그 중 열 상단의 구간에 놓으면 맨 아래로 이동합니다. 순번 버튼에서 휠 또는 슬라이더로 숨겨진 업무까지 포함해 조정할 수 있습니다.
- 구간 변경은 적용 우선순위와 변경 사유에 반영합니다. 구간 안에서 순서를 바꿔도 분석 결과를 다시 계산하지 않습니다. 현재 구현에는 세부 점수 계산기가 없습니다.
- 다른 정렬과 캘린더 일별 정렬은 [사용 가이드](11-user-guide.md)를 참고하세요.

## 후속 정책 제안

아래 영향도·긴급도 결정표는 외부 Agent 연동 검토용입니다. 현재 목업과 화면 정렬에는 적용하지 않습니다. 특히 아래 4시간 기준은 현재 앱의 마감 임박 알림 기준인 3시간과 다릅니다.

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

이 표는 제안 정책을 검증할 때 사용할 기대값입니다. 외부 Agent를 연결할 때는 해당 policy_version에 맞춰 기대값을 정합니다.

## 빠른 처리와 답장 자동화의 구분

quick_win은 빠른 처리 후보를 표시하고 reply_mode는 답장 방식을 정합니다. [업무 어시스턴트의 답장 처리](08-reply-workflow.md)에서 질문과 초안을 함께 확인합니다. 초안 생성만으로 우선순위가 바뀌지 않습니다.
