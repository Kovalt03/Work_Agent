# React frontend

React + Vite 기반의 O'Navi 업무 보드다. [사용 가이드](../docs/11-user-guide.md)에서 칸반·캘린더, 필터 초기화, 백로그 통계와 답장 처리 순서를 확인할 수 있다. 개발 서버는 `/api`를 Backend 8000 포트로 프록시한다.

```sh
npm ci --prefix front
npm run dev --prefix front
```

업무 보드, 백로그, 메일함, 업무 어시스턴트의 답장 도우미, 알림을 제공한다. 테스트 메일 추가에서 시나리오를 선택하거나 제목·본문을 수정할 수 있다. Agent 목업은 문장 의미 추론이 아니라 키워드와 줄 단위로 처리한다.

SSE로 결과 알림을 수신하고 5초 polling을 병행하여 연결 중단과 작업 중간 상태를 갱신한다. 승인 전 체크박스로 수신자·본문·연결 업무를 확인한다. 발송 성공 후 완료할 업무를 선택한다. 수정된 초안을 저장하지 않으면 승인할 수 없다.

```sh
npm run build --prefix front
```

생성 결과는 `front/dist/`다. 배포 시 `/api` reverse proxy가 필요하며 현재 Backend는 local 모드만 지원한다. Google Fonts를 사용하되 네트워크가 없으면 로컬 sans-serif로 대체한다.
