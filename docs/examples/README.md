# API 예시 데이터

문서의 제안 계약을 설명하는 가상 데이터이며 실제 Agent에서 수집한 응답이 아니다. model 태그와 버전 문자열도 실제 환경에서 확인해야 한다.

- [mail-ingest.json](mail-ingest.json): 테스트 메일 서버 → Backend 입력.
- [analyze-request.json](analyze-request.json): Backend worker → Agent 입력.
- [analyze-response.json](analyze-response.json): 정규화한 전체 Agent 응답.
- [task-patch.json](task-patch.json): 사용자 업무 수정 입력.

예시는 UTC 00:00를 한국 시각 오전 9시로 해석하고, 같은 날 오후 3시를 UTC 06:00로 표현한다. JSON 유효성과 문서 간 식별자 일치는 확인하되 실제 서버 호출 성공을 의미하지 않는다.
