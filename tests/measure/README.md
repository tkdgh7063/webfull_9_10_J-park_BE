# 측정 스크립트

프로젝트 종료 후 개인 포크에서 추가한 측정용 스크립트다. 서비스 코드는 바꾸지 않는다.

## ranking-sum.measure.ts

랭킹·내 정보 API가 읽는 "총 공부 시간"을 두 방식으로 구해 조회 시간을 비교한다.

- 누적 컬럼: 타이머 종료 때 Prisma Extension(`src/config/prisma.ts`)이 `increment`로 올려 둔 `users."totalTime"` (현재 코드)
- 기록 SUM: 조회할 때마다 `timer_logs."durationSec"`을 사용자별로 합산

측정 전용 DB가 필요하다. 시작할 때 users·categories·goals·goal_logs·timer_logs를 **TRUNCATE**하므로, DB 이름에 `measure`가 없으면 실행을 거부한다.

```bash
createdb lampfire_measure
DIRECT_URL=postgresql://postgres:postgres@localhost:5432/lampfire_measure npx prisma migrate deploy
MEASURE_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/lampfire_measure \
  npx ts-node --transpile-only tests/measure/ranking-sum.measure.ts
```

환경 변수: `MEASURE_SCALES`(기본 `1000x100,10000x100,10000x300`, 사용자 수 x 1인당 타이머 기록 수), `MEASURE_REPS`(기본 50).
