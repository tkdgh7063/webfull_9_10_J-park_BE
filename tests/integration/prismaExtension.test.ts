import prisma from '../../src/config/prisma';

/**
 * src/config/prisma.ts 의 timerLog.update Extension
 * - 타이머 종료(durationSec 갱신) 시 users.totalTime 을 함께 올린다
 */
describe('Prisma Extension: timerLog.update → users.totalTime', () => {
  let userId: number;
  let goalId: number;
  let goalLogId: number;
  let timerLogId: number;

  beforeEach(async () => {
    const user = await prisma.user.create({
      data: { nickname: `EXT_TEST_${Date.now()}` },
    });
    userId = user.id;

    const category = await prisma.category.create({
      data: { name: '테스트', unit: '쪽', userId },
    });

    const goal = await prisma.goal.create({
      data: {
        userId,
        categoryId: category.id,
        title: '테스트 목표',
        startDate: new Date('2026-03-01'),
        endDate: new Date('2026-03-31'),
        targetValue: 100,
        quota: 10,
      },
    });
    goalId = goal.id;

    const goalLog = await prisma.goalLog.create({
      data: {
        goalId,
        userId,
        achievedAt: new Date('2026-03-10'),
        targetValue: 10,
        actualValue: 0,
        timeSpent: 0,
      },
    });
    goalLogId = goalLog.id;

    const timerLog = await prisma.timerLog.create({
      data: {
        userId,
        goalId,
        goalLogId,
        startTime: new Date('2026-03-10T00:00:00Z'),
      },
    });
    timerLogId = timerLog.id;
  });

  afterEach(async () => {
    await prisma.user.delete({ where: { id: userId } }); // cascade
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const getTotalTime = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).totalTime;

  it('durationSec을 갱신하면 로그 저장과 totalTime 증가가 함께 반영된다', async () => {
    const endTime = new Date('2026-03-10T00:30:00Z');

    const updated = await prisma.timerLog.update({
      where: { id: timerLogId },
      data: { endTime, durationSec: 1800 },
    });

    expect(updated.durationSec).toBe(1800);
    expect(updated.endTime).toEqual(endTime);
    expect(await getTotalTime()).toBe(1800);
  });

  it('durationSec 없는 갱신도 실제로 DB에 반영된다 (이전에는 쿼리가 실행되지 않음)', async () => {
    const endTime = new Date('2026-03-10T00:10:00Z');

    const updated = await prisma.timerLog.update({
      where: { id: timerLogId },
      data: { endTime },
    });

    expect(updated).toBeDefined();
    expect(updated.endTime).toEqual(endTime);

    const saved = await prisma.timerLog.findUniqueOrThrow({
      where: { id: timerLogId },
    });
    expect(saved.endTime).toEqual(endTime);
    expect(await getTotalTime()).toBe(0);
  });

  it('로그 갱신이 실패하면 totalTime도 늘어나지 않는다 (한 트랜잭션)', async () => {
    // 존재하지 않는 goalLogId로 바꾸려 하면 외래 키 위반으로 timerLog 갱신이 실패한다
    await expect(
      prisma.timerLog.update({
        where: { id: timerLogId },
        data: { durationSec: 600, goalLogId: 2147483647 },
      }),
    ).rejects.toThrow();

    expect(await getTotalTime()).toBe(0);
    const saved = await prisma.timerLog.findUniqueOrThrow({
      where: { id: timerLogId },
    });
    expect(saved.durationSec).toBe(0);
  });

  it('같은 로그의 durationSec을 다시 고치면 차이만 반영한다', async () => {
    const save = (durationSec: number) =>
      prisma.timerLog.update({
        where: { id: timerLogId },
        data: { durationSec },
      });

    await save(1800);
    await save(1800); // 같은 값으로 다시 저장
    expect(await getTotalTime()).toBe(1800);

    await save(2000);
    expect(await getTotalTime()).toBe(2000);

    await save(0); // 잘못 잰 기록을 0으로 되돌림
    expect(await getTotalTime()).toBe(0);
  });

  it('같은 로그를 동시에 여러 번 종료해도 한 번만 더해진다', async () => {
    const endTime = new Date('2026-03-10T00:30:00Z');

    await Promise.all(
      Array.from({ length: 10 }, () =>
        prisma.timerLog.update({
          where: { id: timerLogId },
          data: { endTime, durationSec: 1800 },
        }),
      ),
    );

    expect(await getTotalTime()).toBe(1800);
  });

  it('id를 고르지 않은 select로 갱신해도 totalTime이 반영된다', async () => {
    const updated = await prisma.timerLog.update({
      where: { id: timerLogId },
      data: { durationSec: 1800 },
      select: { durationSec: true },
    });

    expect(updated).toEqual({ durationSec: 1800 });
    expect(await getTotalTime()).toBe(1800);
  });

  it('대상 로그가 없으면 실패하고 totalTime은 그대로다', async () => {
    await expect(
      prisma.timerLog.update({
        where: { id: 2147483647 },
        data: { durationSec: 600 },
      }),
    ).rejects.toThrow();

    expect(await getTotalTime()).toBe(0);
  });
});
