# API 예시 데이터

로컬 목업용 가상 데이터입니다. [API 명세](../03-api-specification.md)와 [수신 명령](../../back/README.md)을 함께 참고하세요.

1. [mail-ingest.json](mail-ingest.json)을 Backend의 POST /internal/mail-ingest로 보냅니다. 같은 외부 ID와 본문을 다시 보내면 중복으로 처리합니다.
2. [analyze-request.json](analyze-request.json)은 작업자가 정규화한 원문에 예시 ID와 기준 시각을 부여하고 등록된 업무 유형이 없는 경우를 보여 줍니다.
3. [analyze-response.json](analyze-response.json)은 위 요청을 [목업 analyze](../../server/main.py)에 전달한 결과입니다. ‘오늘’ 때문에 P1이며 마감은 기준 시각보다 3시간 뒤입니다. 원문에 적힌 오후 3시를 해석하지 않습니다.
4. [task-patch.json](task-patch.json)은 PATCH /api/tasks/{tid}로 진행 중과 P0를 함께 지정합니다. 실제 카드 ID와 현재 expected_version으로 바꿔 사용하세요. priority를 보내면 override_reason이 필요합니다.

실제 실행에서는 ID와 기준 시각을 서버가 생성하므로 예시와 달라집니다.
