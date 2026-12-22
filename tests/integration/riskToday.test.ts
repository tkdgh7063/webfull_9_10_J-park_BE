import jwt from 'jsonwebtoken';
import request from 'supertest';

import app from '../../src/app';
import prisma from '../../src/config/prisma';
import { addDays, toStartOfDay } from '../../src/utils/goal.util';

/**
 * GET /risks 가 "오늘"을 다루는 방식
 * - 하루 10쪽씩 계획대로 하는 사람은 하루 중 언제 봐도 50이어야 한다
 *   (남은 양 = 남은 날 × 하루 평균이면 실패 확률이 절반)
 */
describe('위험도와 오늘', () => {
  const today = toStartOfDay(new Date());
  let userId: number;
  let categoryId: number;
  let token: string;

  beforeEach(async () => {
    const user = await prisma.user.create({
      data: { nickname: `RISK_TEST_${Date.now()}` },
    });
    userId = user.id;

    const category = await prisma.category.create({
      data: { name: '테스트', unit: '쪽', userId },
    });
    categoryId = category.id;

    token = jwt.sign({ id: userId }, process.env.JWT_SECRET!, {
      expiresIn: '10m',
    });
  });

  afterEach(async () => {
    await prisma.user.delete({ where: { id: userId } }); // cascade
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  /** 하루 10쪽짜리 10일 목표. pastAmounts는 어제부터 거꾸로 센 하루 수행량이다 */
  const createGoal = async (pastAmounts: number[]) => {
    const goal = await prisma.goal.create({
      data: {
        userId,
        categoryId,
        title: '100쪽 읽기',
        startDate: addDays(today, -pastAmounts.length),
        endDate: addDays(today, 9 - pastAmounts.length),
        targetValue: 100,
        quota: 10,
        currentValue: pastAmounts.reduce((sum, amount) => sum + amount, 0),
      },
    });
    await prisma.goalLog.createMany({
      data: pastAmounts.map((actualValue, i) => ({
        goalId: goal.id,
        userId,
        achievedAt: addDays(today, -1 - i),
        targetValue: 10,
        actualValue,
        timeSpent: 0,
      })),
    });
    return goal.id;
  };

  /** 오늘 amount쪽을 한 상태로 만든다 */
  const studyToday = async (goalId: number, amount: number) => {
    await prisma.goalLog.upsert({
      where: { goalId_achievedAt: { goalId, achievedAt: today } },
      update: { actualValue: amount },
      create: {
        goalId,
        userId,
        achievedAt: today,
        targetValue: 10,
        actualValue: amount,
        timeSpent: 0,
      },
    });
    await prisma.goal.update({
      where: { id: goalId },
      data: { currentValue: { increment: amount } },
    });
  };

  const get = (path: string) =>
    request(app)
      .get(path)
      .set('Cookie', [`token=${token}`]);

  const getScore = async () => {
    const res = await get('/risks');
    expect(res.status).toBe(200);
    return res.body.data.score;
  };

  // 합 90쪽, 평균 10쪽
  const nineDaysOnPlan = [10, 8, 12, 8, 12, 8, 12, 8, 12];

  it('막 만든 목표는 50이고, 오늘 목록을 열어도 그대로다', async () => {
    await createGoal([]);
    expect(await getScore()).toBe(50);

    // 오늘 목록을 열면 오늘 기록이 0으로 만들어진다
    const res = await get('/goals/today');
    expect(res.body.data.todayGoals).toHaveLength(1);
    expect(await prisma.goalLog.count({ where: { userId } })).toBe(1);

    expect(await getScore()).toBe(50);
  });

  it('마감 당일 아침에도 오늘 할 수 있는 양을 센다', async () => {
    await createGoal(nineDaysOnPlan);

    expect(await getScore()).toBe(50);
  });

  it('오늘 이미 한 양만큼 오늘 더 할 수 있는 양을 줄인다', async () => {
    const goalId = await createGoal(nineDaysOnPlan);

    // 10쪽 중 5쪽을 했다. 오늘 10쪽을 더 할 수 있다고 보면 0에 가까워진다
    await studyToday(goalId, 5);

    expect(await getScore()).toBe(50);
  });

  it('오늘 평소보다 더 하면 위험도가 내려간다', async () => {
    const goalId = await createGoal([10, 8, 12, 8, 12]);
    const before = await getScore();

    await studyToday(goalId, 15);

    expect(before).toBe(50);
    expect(await getScore()).toBeLessThan(30);
  });

  it('마감 당일에 남은 양을 다 하면 0이다', async () => {
    const goalId = await createGoal(nineDaysOnPlan);

    await studyToday(goalId, 10);

    expect(await getScore()).toBe(0);
  });
});
