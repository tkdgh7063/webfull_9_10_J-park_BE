import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../generated/prisma';

// 1. Pool 생성 (DATABASE_URL 사용)
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// 2. PrismaPg 어댑터 생성 시 'as any'를 추가하여 타입 에러 우회
// 내부적으로 Prisma가 pool의 메서드를 호출하는 방식은 동일하므로 안전합니다.
const adapter = new PrismaPg(pool as any);

// 3. 클라이언트 생성
const basePrisma = new PrismaClient({
  adapter: adapter,
  log: ['query', 'info', 'warn', 'error'],
});

// 4. 익스텐션(미들웨어) 정의
const prisma = basePrisma.$extends({
  query: {
    timerLog: {
      /**
       * timerLog 모델의 update 작업 시 사이드 이펙트 처리
       * 타이머가 종료되어 기록이 저장될 때, 해당 사용자의 총 공부 시간을 자동 갱신
       *
       * - durationSec이 없는 갱신은 원래 쿼리만 그대로 실행한다
       * - 로그 갱신과 totalTime 증가는 한 트랜잭션으로 묶어, 한쪽만 반영되지 않게 한다
       * - 새 값 전체가 아니라 저장돼 있던 값과의 차이만 더한다
       *   (같은 로그를 동시에 두 번 종료하거나 다시 고쳐도 두 배가 되지 않는다)
       */
      async update({ args, query }) {
        const { durationSec } = args.data;

        // 1. 공부 시간을 고치지 않으면 원래 요청된 쿼리만 실행
        if (typeof durationSec !== 'number') {
          return query(args);
        }

        // 2. 로그 갱신 → 해당 사용자의 totalTime 증가를 한 트랜잭션으로 처리
        //    (로그 갱신이 실패하면 예외로 롤백되어 totalTime도 늘어나지 않는다)
        return basePrisma.$transaction(async (tx) => {
          // 같은 로그를 동시에 고치는 요청이 차례로 처리되도록 행을 잠그고
          // 저장돼 있던 시간을 읽는다 (Prisma API에는 FOR UPDATE가 없어 SQL로 쓴다)
          const [before] = await tx.$queryRaw<
            { userId: number; durationSec: number }[]
          >`SELECT "userId", "durationSec" FROM "timer_logs" WHERE "id" = ${args.where.id} FOR UPDATE`;

          // 대상 로그가 없으면 여기서 예외가 난다
          const updated = await tx.timerLog.update(args);

          // 3. User 모델의 totalTime 필드를 DB 수준에서 증가시킴
          await tx.user.update({
            where: { id: before.userId },
            data: {
              totalTime: {
                increment: durationSec - before.durationSec,
              },
            },
          });

          return updated;
        });
      },
    },
  },
});

export default prisma;
