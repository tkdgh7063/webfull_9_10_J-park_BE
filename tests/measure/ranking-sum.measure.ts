/**
 * 누적 컬럼(users.totalTime) vs 기록 SUM(timer_logs.durationSec) 조회 시간 측정
 *
 * 랭킹·내 정보 API가 읽는 값을 두 방식으로 구해 같은 DB에서 비교한다.
 * - 누적: 타이머 종료 때 Prisma Extension이 increment로 올려 둔 users."totalTime"을 읽음 (현재 코드)
 * - SUM : 조회할 때마다 timer_logs를 사용자별로 합산 (누적 컬럼이 없다면 필요한 쿼리)
 *
 * ⚠️ 측정 전용 DB를 쓴다. 시작할 때 users·categories·goals·goal_logs·timer_logs를 TRUNCATE한다.
 *    DB 이름에 "measure"가 들어 있지 않으면 실행을 거부한다.
 *
 * 실행:
 *   MEASURE_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/lampfire_measure \
 *     npx prisma migrate deploy   # (DIRECT_URL에 같은 값)
 *   MEASURE_DATABASE_URL=... npx ts-node --transpile-only tests/measure/ranking-sum.measure.ts
 *   MEASURE_SCALES="1000x100,10000x100" 로 사용자 수 x 사용자당 타이머 기록 수를 바꿀 수 있다.
 */
import { Client } from 'pg';
import { performance } from 'node:perf_hooks';

const url = process.env.MEASURE_DATABASE_URL;
if (!url || !new URL(url).pathname.includes('measure')) {
  console.error(
    'MEASURE_DATABASE_URL(이름에 "measure"가 들어간 측정 전용 DB)을 지정하세요.',
  );
  process.exit(1);
}
const SCALES = (process.env.MEASURE_SCALES ?? '1000x100,10000x100,10000x300')
  .split(',')
  .map((s) => s.split('x').map(Number) as [number, number]);
const REPS = Number(process.env.MEASURE_REPS ?? 50);

const db = new Client({ connectionString: url });

const seed = async (users: number, logsPerUser: number) => {
  await db.query(
    'TRUNCATE timer_logs, goal_logs, goals, categories, users RESTART IDENTITY CASCADE',
  );
  await db.query(
    `INSERT INTO users (nickname, "updatedAt") SELECT 'u' || g, now() FROM generate_series(1, $1) g`,
    [users],
  );
  await db.query(
    `INSERT INTO categories (name, "updatedAt") VALUES ('measure', now())`,
  );
  await db.query(
    `INSERT INTO goals ("userId", "categoryId", title, "startDate", "endDate", "targetValue", quota, "updatedAt")
     SELECT id, 1, 'g', now(), now() + interval '30 days', 100, 10, now() FROM users`,
  );
  await db.query(
    `INSERT INTO goal_logs ("achievedAt", "targetValue", "actualValue", "timeSpent", "goalId", "userId")
     SELECT now(), 10, 10, 0, id, "userId" FROM goals`,
  );
  // 사용자마다 logsPerUser건, 1~120분 사이 임의 길이. 정렬 순서가 고르게 섞이도록 random() 사용
  await db.query(
    `INSERT INTO timer_logs ("startTime", "endTime", "durationSec", "userId", "goalId", "goalLogId")
     SELECT now(), now(), (60 + floor(random() * 7140))::int, gl."userId", gl."goalId", gl.id
     FROM goal_logs gl CROSS JOIN generate_series(1, $1)`,
    [logsPerUser],
  );
  // 누적 컬럼을 기록 합계와 일치시킨다 (Extension이 increment로 유지하는 값과 같은 상태)
  await db.query(
    `UPDATE users u SET "totalTime" = s.total
     FROM (SELECT "userId", SUM("durationSec")::int AS total FROM timer_logs GROUP BY "userId") s
     WHERE u.id = s."userId"`,
  );
  await db.query('VACUUM ANALYZE users');
  await db.query('VACUUM ANALYZE timer_logs');
};

// 현재 코드(ranking.service.ts, user.service.ts)의 Prisma 쿼리와 같은 의미의 SQL
const queries = (me: number) => ({
  '내 총 공부 시간 (/users/me)': {
    cumulative: [`SELECT "totalTime" FROM users WHERE id = $1`, [me]],
    sum: [
      `SELECT COALESCE(SUM("durationSec"), 0) AS total FROM timer_logs WHERE "userId" = $1`,
      [me],
    ],
  },
  'TOP 3 (/rankings)': {
    cumulative: [
      `SELECT id, nickname, "totalTime" FROM users ORDER BY "totalTime" DESC, id ASC LIMIT 3`,
      [],
    ],
    sum: [
      `SELECT u.id, u.nickname, s.total FROM (SELECT "userId", SUM("durationSec") AS total FROM timer_logs GROUP BY "userId") s
       JOIN users u ON u.id = s."userId" ORDER BY s.total DESC, u.id ASC LIMIT 3`,
      [],
    ],
  },
  '랭킹 목록 page 5, limit 20': {
    cumulative: [
      `SELECT id, nickname, "totalTime" FROM users ORDER BY "totalTime" DESC, id ASC LIMIT 20 OFFSET 80`,
      [],
    ],
    sum: [
      `SELECT u.id, u.nickname, s.total FROM (SELECT "userId", SUM("durationSec") AS total FROM timer_logs GROUP BY "userId") s
       JOIN users u ON u.id = s."userId" ORDER BY s.total DESC, u.id ASC LIMIT 20 OFFSET 80`,
      [],
    ],
  },
  '내 순위 (myRanking)': {
    cumulative: [
      `SELECT COUNT(*) + 1 AS rank FROM users
       WHERE "totalTime" > (SELECT "totalTime" FROM users WHERE id = $1)
          OR ("totalTime" = (SELECT "totalTime" FROM users WHERE id = $1) AND id < $1)`,
      [me],
    ],
    sum: [
      `WITH s AS (SELECT "userId", SUM("durationSec") AS total FROM timer_logs GROUP BY "userId"),
            m AS (SELECT total FROM s WHERE "userId" = $1)
       SELECT COUNT(*) + 1 AS rank FROM s, m WHERE s.total > m.total OR (s.total = m.total AND s."userId" < $1)`,
      [me],
    ],
  },
});

const pct = (a: number[], p: number) =>
  [...a].sort((x, y) => x - y)[
    Math.min(a.length - 1, Math.floor(a.length * p))
  ];
const measure = async (sql: string, params: unknown[]) => {
  for (let i = 0; i < 5; i++) await db.query(sql, params); // 워밍업 (버퍼 캐시·플랜)
  const t: number[] = [];
  for (let i = 0; i < REPS; i++) {
    const s = performance.now();
    await db.query(sql, params);
    t.push(performance.now() - s);
  }
  const plan = await db.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, params);
  const root = plan.rows[0]['QUERY PLAN'][0];
  const scans =
    JSON.stringify(root.Plan).match(/"Node Type":"[^"]*Scan[^"]*"/g) ?? [];
  return {
    p50: pct(t, 0.5),
    p95: pct(t, 0.95),
    exec: root['Execution Time'] as number,
    scans: [
      ...new Set(scans.map((s) => s.split(':')[1].replaceAll('"', ''))),
    ].join(', '),
  };
};

const main = async () => {
  await db.connect();
  const ver = (await db.query('SHOW server_version')).rows[0].server_version;
  console.log(
    `PostgreSQL ${ver}, Node ${process.version}, 반복 ${REPS}회(워밍업 5회), 왕복 시간은 localhost 연결 포함\n`,
  );
  for (const [users, logsPerUser] of SCALES) {
    const s = performance.now();
    await seed(users, logsPerUser);
    const rows = (await db.query('SELECT COUNT(*) FROM timer_logs')).rows[0]
      .count;
    // 검증: 누적 컬럼과 SUM이 같은 값인지
    const mismatch = (
      await db.query(
        `SELECT COUNT(*) FROM users u LEFT JOIN (SELECT "userId", SUM("durationSec") t FROM timer_logs GROUP BY "userId") s ON s."userId" = u.id WHERE u."totalTime" <> COALESCE(s.t, 0)`,
      )
    ).rows[0].count;
    console.log(
      `### 사용자 ${users.toLocaleString()}명 × 1인당 기록 ${logsPerUser}건 = timer_logs ${Number(rows).toLocaleString()}행 (시드 ${((performance.now() - s) / 1000).toFixed(1)}s, 불일치 ${mismatch}명)\n`,
    );
    console.log(
      '| 조회 | 누적 컬럼 p50 / p95 (ms) | 기록 SUM p50 / p95 (ms) | DB 실행 시간 누적 / SUM (ms) | 스캔 누적 / SUM |',
    );
    console.log('| --- | --- | --- | --- | --- |');
    const me = Math.ceil(users / 2);
    for (const [name, q] of Object.entries(queries(me))) {
      const c = await measure(...(q.cumulative as [string, unknown[]]));
      const m = await measure(...(q.sum as [string, unknown[]]));
      console.log(
        `| ${name} | ${c.p50.toFixed(2)} / ${c.p95.toFixed(2)} | ${m.p50.toFixed(2)} / ${m.p95.toFixed(2)} | ${c.exec.toFixed(2)} / ${m.exec.toFixed(2)} | ${c.scans} / ${m.scans} |`,
      );
    }
    console.log('');
  }
  await db.end();
};

main().catch(async (e) => {
  console.error(e);
  await db.end();
  process.exit(1);
});
