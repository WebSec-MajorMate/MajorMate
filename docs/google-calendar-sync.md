# 팀 Google Calendar 단방향 동기화 MVP

## 동작과 경계

MajorMate가 일정 원본이다. `/calendar`의 스터디 필터에서 자신이 그룹장인 스터디 하나를 선택하고 ‘이 스터디 연결하기’를 누른다. 그룹장 계정당 연결할 수 있는 스터디는 하나다. OAuth 동의 후 앱이 새 보조 캘린더를 만들고 기존 일정 전체를 대기열에 넣는다. 개인 기본 캘린더나 기존 캘린더를 선택하지 않는다. 선택하지 않은 스터디는 전송하지 않는다.

Google Calendar의 새 보조 캘린더 기본 비공개 설정을 사용하며 앱은 ACL/공유 권한을 만들지 않는다. 개인·Workspace 계정의 실제 공유 설정은 소유자가 Google에서 확인해야 한다. 이벤트는 캘린더의 읽기 공유를 따르는 `visibility: default`로 저장한다. 승인된 팀원에게만 Google 설정에서 **일정 세부정보 보기** 권한으로 직접 공유한다. 공개/도메인 전체 공유를 켜지 않는다. 팀원 탈퇴·강퇴 시 앱 권한 변경만으로 Google 권한이 회수되지 않으므로 그룹장이 수동 회수해야 한다.

Google에서 수정한 내용은 가져오지 않으며 다음 원본 수정/재시도로 덮일 수 있다. Google에서 임의로 일정을 삭제하거나 캘린더를 삭제하지 않는 것이 운영 전제다. `.ics`와 ‘Google Calendar에 복사’는 그대로 남는다. 별도 복사본은 자동 갱신·삭제 대상이 아니다.

## 전송·실패·재시도

원본 등록/수정/삭제와 최신 전송 작업을 같은 MongoDB 트랜잭션에 저장한다. Google HTTP 호출은 커밋 후에만 수행한다. Google 장애가 원본 저장을 취소하지 않는다. 삭제 작업은 원본이 사라져도 일정 ID와 DELETE 작업을 유지한다. 화면에서 전송 대기/실패 건수를 새로고침할 수 있다.

저장 후 자동으로 최대 5개 작업을 전송하며, 나머지는 그룹장의 ‘대기·실패 전송 재시도’로 처리한다. 서버리스 종료 시 별도 상주 작업자·cron이 없어도 작업은 남는다. **무인 지속 재시도나 즉시 반영 SLA는 이번 MVP 범위가 아니다.** 초기 일정이 5개보다 많으면 대기 건수가 0이 될 때까지 재시도한다. 한 작업 실패가 다음 작업 전송을 막지 않는다.

일정 ObjectId의 SHA-256 hex를 Google 이벤트 ID로 사용한다. 갱신 시 PUT → 404이면 지정 ID로 POST → 충돌이면 PUT으로 복구한다. 응답 유실 후 재시도해도 같은 ID를 사용한다. DELETE의 404/410은 완료로 취급한다. 작업 revision 조건으로 전송 중 발생한 원본 변경을 잘못 완료 처리하지 않는다. DB에 공유되는 연결별 lease로 중복 전송/연결 해제를 직렬화한다. HTTP 호출에는 8초 제한, 실행당 5개 제한이 있다.

연결된 스터디는 삭제 전에 명시적으로 연결 해제해야 한다. 이 동작은 일괄 삭제로 원격 삭제 대기열이 조용히 사라지는 것을 방지한다. 필요하면 먼저 개별 일정을 삭제하고 전송 대기가 0인지 확인한 뒤 해제한다.

## 연결 해제와 복구

연결 해제는 서버의 암호화된 refresh token과 해당 연결의 대기열을 지우고 이후 전송을 중지한다. **Google 캘린더·기존 일정·공유 권한은 남는다. 미전송 삭제도 더 이상 보내지 않는다.** 소유자가 Google에서 별도로 정리해야 한다. Google 계정의 앱 접근 권한도 직접 제거할 수 있다. 앱에서 Google 권한 철회를 자동 호출하지 않는다.

다시 연결하면 새 보조 캘린더를 만든다. 이전 캘린더와 공유 권한을 재사용하지 않는다. OAuth 처리 중 서버가 종료되면 2분 뒤 연결 해제로 초기화할 수 있다. 캘린더 생성 응답 유실 또는 생성 직후 DB 실패는 생성 여부를 확정할 수 없으므로 자동으로 캘린더 생성을 재시도하지 않는다. Google에서 남은 MajorMate 캘린더를 확인·정리한 뒤 명시적으로 다시 연결한다. 캘린더 자체 생성의 exactly-once는 보장하지 않으며, 일정 전송의 안정된 ID와는 별개다.

## 실제 설정 절차 (아직 수행하지 않음)

1. 별도 Google Cloud 프로젝트에서 Calendar API를 활성화한다. OAuth 동의 화면에 앱 이름·지원 이메일·개인정보 처리 안내를 설정하고 테스트 사용자에 그룹장 계정을 추가한다.
2. OAuth 클라이언트 유형은 웹 애플리케이션으로 만든다. 요청 범위는 `https://www.googleapis.com/auth/calendar.app.created` 하나다. 전체 Calendar/이벤트/ACL 권한을 추가하지 않는다. 외부 앱 공개 전에는 Google의 검증·게시 정책을 별도로 확인한다. 테스트 상태 토큰의 만료 정책도 확인한다.
3. 고정 HTTPS 서비스 주소의 `/api/calendar/google/callback`을 승인된 리디렉션 URI로 **정확하게** 등록한다. 예: `https://demo.example.com/api/calendar/google/callback`. HTTP localhost는 이 구현에서 허용하지 않는다. 로컬 실연동이 필요하면 검증된 HTTPS 개발 주소를 별도 등록한다. 프록시 환경에서도 request origin이 등록한 HTTPS origin과 일치해야 한다.
4. 서버에 `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REDIRECT_URI`, `GOOGLE_CALENDAR_TOKEN_KEY`를 설정한다. 키는 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 등으로 생성한 64자 hex다. 키와 토큰을 저장소·브라우저·로그에 넣지 않는다. `NEXT_PUBLIC_` 접두사를 쓰지 않는다. 키는 AUTH_SECRET과 분리하고 안전하게 백업한다. 키를 바꾸면 기존 연결을 해제·재연결해야 한다.
5. MongoDB replica set/Atlas 트랜잭션 지원과 모델의 unique/TTL 인덱스 생성을 확인한다. `GoogleCalendarConnection.owner`, `.study` unique, `GoogleCalendarJob(connection,eventId)` unique, state digest unique 및 expiresAt TTL을 배포 절차에서 생성한다. autoIndex를 끄는 환경에서는 관리자가 명시적으로 생성해야 한다. TTL 삭제 지연과 무관하게 state 만료는 쿼리에서 검사한다.
6. 그룹장 로그인 → 캘린더에서 소유 스터디 한 개 선택 → 연결 → 정확한 계정·권한 동의 → 대기 0까지 재시도 → Google 생성/수정/삭제 확인 → 승인된 팀원에게 읽기 전용으로 수동 공유한다. 비소유자 조작 거부, 동의 취소, 권한 철회, 오류 후 재시도와 연결 해제도 별도 확인한다.

## 보안 및 검증

state는 10분 유효·일회용이며 세션 사용자/스터디와 결합한다. 브라우저에는 Secure/HttpOnly/SameSite=Lax cookie를 사용하고 callback에서 cookie/state를 비교한다. PKCE S256을 함께 사용한다. callback 전후 소유권과 작업 시 소유권을 재검사한다. POST는 등록 origin과 요청 origin을 일치시킨다. 콜백은 설정한 URI만 사용하며 외부 오류·토큰·내부 예외를 응답에 포함하지 않는다. 응답은 private/no-store, 콜백은 no-referrer다.

refresh token과 PKCE verifier는 서버에서 AES-256-GCM과 별도 AAD 바인딩으로 암호화한다. access token은 실행 중 메모리에만 유지한다. token 필드는 기본 조회에서 제외한다. 최소한의 스터디 일정 제목/설명/장소/시간만 전송하며 멤버 목록·이메일·attendees는 보내지 않는다.

`npm run test:google-calendar`는 실제 Google 호출을 대체한 HTTP 모의 응답과 127.0.0.1 임시 MongoDB replica set을 사용한다. 실제 Cloud 프로젝트/계정 연결, 실제 캘린더 생성·공유, 배포 환경 네트워크·Google 검증 정책은 미검증이다.

공식 문서: [최소 권한](https://developers.google.com/workspace/calendar/api/auth), [서버 OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [보조 캘린더 생성](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/insert), [지정 ID 이벤트 생성](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert).
