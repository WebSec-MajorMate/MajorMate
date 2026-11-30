# 1:1 DM 채팅

## 구현 범위

- PC 목록·대화 분할 화면, 모바일 목록/대화 전환, 닉네임 검색 및 같은 두 사용자의 방 재사용.
- 텍스트 말풍선, 날짜·한국 시간 표시, Enter 전송/Shift+Enter 줄바꿈, 한글 조합 중 전송 방지.
- SSE 자동 수신, 방 미리보기·정렬, 미확인 개수, 읽음 처리.
- 최신 50개 및 이전 페이지 추가, 스크롤 유지, 새 메시지 이동 버튼.
- 전송 중/실패/재전송, 사용자·방별 sessionStorage 초안 및 미확정 전송 보관.
- UUID 고유 인덱스로 중복 저장 방지. 재연결 시 마지막 동기화 순번 이후를 100개씩 복구.

익명/실명 모드, 첨부, 입력 중·접속 표시, 반응, 전송 취소, 앱 전체 알림, 저장 본문 암호화는 포함하지 않는다.

## 실행

```powershell
npm.cmd ci
npm.cmd run dev
```

기존 `.env.local`의 `MONGODB_URI`, `AUTH_SECRET`을 사용한다. Atlas 또는 replica set 및 인덱스 생성 권한이 필요하다. 추가 실시간 서비스 키나 Redis는 필요하지 않다.

## 자동 갱신과 제한

서버가 약 2초마다 DB를 확인하고 변경된 스냅샷을 SSE로 전달한다. DB change stream이나 WebSocket 즉시 push 방식은 아니다. 브라우저는 fetch 스트림으로 SSE를 읽는다. EventSource와 달리 HTTP 429와 Retry-After를 확인하여 오류를 안내하고 대기 후 재연결할 수 있다.

스트림은 약 24초 후 종료되고 정상적으로 재연결한다. 숨겨진 탭/오프라인에서는 연결을 닫는다. 각 연결의 DB 조회 비용은 여전히 존재하며 실제 Vercel 배포의 부하·비용·응답 버퍼링 검증은 별도 필요하다.

### 서버 간 공유되는 사용자별 제한

| 대상 | 초기 제한 |
| --- | --- |
| 동시 SSE 연결 | 5개 |
| SSE 연결 시도 | 분당 30회 |
| 메시지 전송 | 분당 30회 |
| 새 대화 시작 | 분당 10회 |
| 읽음 요청 | 분당 60회 |
| 메시지 목록·페이지·복구 API | 분당 120회 |

- `src/lib/chat-limits.ts`가 MongoDB `chatguards` 컬렉션에 사용자별 제한 상태를 저장한다. 인스턴스 내부 메모리 카운터를 사용하지 않는다.
- 조건부 원자적 갱신으로 슬롯과 고정 60초 요청 구간을 관리한다. 서버 시간 `$$NOW`로 유효기간을 판단한다. 구간 경계에서는 연속된 두 구간의 요청이 몰릴 수 있으며, 이는 sliding-window 제한이 아니다.
- 연결마다 임의 토큰과 45초 임대를 기록한다. 정상 종료·취소·초기 조회 실패 시 해당 토큰만 해제한다. 프로세스가 종료돼 해제하지 못하면 다음 획득에서 만료된 임대를 제거한다.
- 문서의 TTL 인덱스는 유휴 데이터 정리용이다. TTL 삭제 시점에 슬롯 회수를 의존하지 않는다. 임대가 활성인 동안 문서 만료는 120초 이후다.
- 메시지 전송 제한은 새 API와 기존 Server Action에 모두 적용한다. 같은 UUID의 재시도도 요청 횟수에 포함된다.
- 제한 초과는 429 및 Retry-After를 반환한다. 연결 초과는 5초, 요청 구간 초과는 보수적으로 60초 후 재시도한다. 구형 Server Action은 같은 제한 오류 문구를 반환한다.
- 제한 저장소가 실패하면 요청을 통과시키지 않고 오류를 반환한다. 인증, JSON 형식·크기, Zod 검증은 별도로 적용한다.

## 순서·읽음·미확인 개수

- 메시지의 `sequence`는 방별 순번이다. 방 문서의 `lastSequence` 증가와 메시지 삽입·미리보기 갱신이 같은 트랜잭션으로 커밋된다.
- 같은 방의 전송은 방 문서의 쓰기 충돌로 직렬화한다. 별도 순번 예약 후 나중에 메시지만 커밋하지 않는다. 롤백하면 순번 증가도 취소된다.
- 정렬·페이지·복구·읽음은 모두 순번을 사용하고 ObjectId 크기에 의존하지 않는다. 새 API와 구형 Server Action이 같은 발급 함수를 사용한다.
- 읽음은 동기화가 끝난 경계 이하에서 React가 DOM에 반영한 수신 메시지까지 처리한다. 내 전송 성공 응답만으로 읽음 경계가 앞서가지 않는다.
- `readSequences`는 숫자 워터마크이며 $max로 역행을 방지한다. `Message.isRead`를 응답에 포함해 이전 읽음 상태도 유지한다.
- 읽음 응답 후 미확인 개수를 무조건 0으로 변경하지 않는다. 목록을 재조회하고, 조회 대기 중 새 SSE 목록·전송 결과·다른 조회가 반영됐다면 이전 결과를 버린다. 따라서 늦은 읽음 응답이 새 메시지 배지를 지우지 않는다.

### 기존 데이터

방 최초 조회·전송에서 참여 권한을 확인하고 기존 메시지를 한 번만 순번으로 변환한다. 방 문서를 잠근 트랜잭션에서 `createdAt`, 동률일 때 `_id`로 기존 순서를 확정하고 `orderVersion=1`을 기록한다. 기록하지 않았던 과거의 실제 커밋 순서는 소급 복원할 수 없다. 본문·ID·개별 읽음 플래그는 유지한다. 기존 ObjectId 기반 `readThrough`는 더 이상 사용하지 않는다.

개발 서버는 모델 캐시 갱신을 위해 재시작하고 열린 구버전 화면은 새로고침한다. 순번 없는 쓰기를 하는 구버전 서버와 혼용하지 않는다. 매우 큰 기존 방은 요청 내 변환의 실행 시간·트랜잭션 크기를 검토해 사전 마이그레이션을 준비한다.

## API·보안

- GET `/api/messages`: 내 방 목록. `roomId`로 대화, 숫자 `before`로 과거 페이지, 숫자 `after`로 복구(100개 및 hasMore).
- POST `/api/messages`: `{ roomId, content, clientMessageId }`.
- POST `/api/messages/read`: `{ roomId, through }`. through는 실제 본인이 받은 메시지의 양의 정수 순번.
- GET `/api/messages/stream?roomId=...`: 목록·선택 방 snapshot 이벤트. roomId 생략 시 목록만 전달.
- 모든 API에 세션 확인 및 필요한 방 참여자 조건 적용. 발신자는 세션, 수신자는 방에서 결정.
- Zod 입력 검증, POST의 Origin/Host 및 JSON 검사, 16KiB 요청 제한, 2,000자 본문 제한, JSX 텍스트 출력.
- 개인 데이터 응답은 private/no-store. SSE에 no-transform 및 X-Accel-Buffering: no 적용.

## 검증

```powershell
npm.cmd run test:messages
npm.cmd run lint
npm.cmd run build
npm.cmd run test:messages:integration
```

통합 테스트는 localhost 전용 임시 MongoDB replica set과 별도 프로덕션 서버(3101)를 띄우고 종료 시 정리한다. 외부 Atlas 및 기존 계정은 변경하지 않는다. 첫 실행에 MongoDB 바이너리 다운로드가 필요하다. `node tests/chat-local.cjs --ui`는 테스트 후 로컬 서버를 유지하며 Ctrl+C로 종료한다.

검증 대상:

- 인증·참여자·CSRF·중복 전송, 과거 페이지와 100개 이상 복구.
- SSE 지연 → 내 전송 응답 → 미수신 메시지 미읽음 유지 → 복구/DOM 반영 후 읽음.
- 별도 프로세스의 지연 커밋, 역순 ObjectId, 롤백, 최신 50개 밖 복구, 동시 기존 데이터 변환.
- 지연된 읽음 응답 및 목록 조회 도중 신규 메시지 도착 시 배지 유지.
- 동시 6개 스트림에서 정확히 5개 허용, 별도 Node 프로세스의 동일 제한 확인.
- 취소 후 슬롯 재사용, 해제 없이 종료된 프로세스의 임대 만료 회수, 실제 24초 정상 종료 후 재연결.
- API와 구형 Server Action의 공유 전송 제한 및 구간 만료, 429/Retry-After와 브라우저 SSE 재시도 대기.

실제 배포 부하 및 브라우저별 시각·모바일 조작 검증은 자동 테스트와 구분하여 수행한다.

## PR #7과 package.json 통합

확인 기준 PR #7 `1393e99`는 아직 dev에 미병합이다. 한 PR을 먼저 dev에 병합한 후 남은 브랜치에서 최신 dev를 병합하여 package.json 충돌을 해결한다. 한쪽 파일을 통째로 선택하지 않는다. 이 브랜치에서 상대 기능을 미리 병합하거나 존재하지 않는 커뮤니티 명령을 활성화하지 않는다.

두 기능이 함께 존재할 때 유지할 scripts 병합안:

```json
{
  "dev": "next dev --webpack --hostname 0.0.0.0",
  "build": "next build",
  "start": "next start",
  "lint": "eslint",
  "typecheck": "tsc --noEmit",
  "test": "node --test --test-isolation=none tests/community.test.cjs tests/messages.test.cjs tests/chat.test.cjs",
  "test:messages": "node --test tests/messages.test.cjs tests/chat.test.cjs",
  "test:messages:integration": "node tests/chat-local.cjs",
  "test:community:db": "node --test --test-isolation=none tests/community.integration.test.cjs",
  "test:community:http": "node --test --test-isolation=none tests/community.http.test.cjs",
  "seed:community:demo": "node scripts/seed-community-demo.cjs"
}
```

커뮤니티 의존성과 채팅 테스트용 devDependency `mongodb-memory-server`를 모두 유지한다. 최종 package.json 기준 lockfile을 갱신한 뒤 npm ci·양쪽 테스트·빌드를 수행한다. DB 테스트는 지정한 일회용/로컬 DB에만 실행한다.
