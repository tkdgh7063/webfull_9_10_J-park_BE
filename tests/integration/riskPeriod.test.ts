import jwt from 'jsonwebtoken';
import request from 'supertest';

import app from '../../src/app';
import prisma from '../../src/config/prisma';
import { addDays, toStartOfDay } from '../../src/utils/goal.util';

/**
 * GET /risks 는 오늘 기준으로 진행 중인 목표만 평균에 넣는다
 */
describe('위험도에 들어가는 목표', () => {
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

  /** 시작일과 마감일은 오늘에서 며칠 떨어졌는지로 준다 */
  const createGoal = (goal: {
    start: number;
    end: number;
    currentValue: number;
  }) =>
    prisma.goal.create({
      data: {
        userId,
        categoryId,
        title: '100쪽 읽기',
        startDate: addDays(today, goal.start),
        endDate: addDays(today, goal.end),
        targetValue: 100,
        quota: 10,
        currentValue: goal.currentValue,
      },
    });

  // 내일이 마감인데 90쪽이 남았다. 하루 10쪽으로는 끝낼 수 없다
  const createRiskyGoal = () =>
    createGoal({ start: -8, end: 1, currentValue: 10 });

  const getRisk = async () => {
    const res = await request(app)
      .get('/risks')
      .set('Cookie', [`token=${token}`]);
    expect(res.status).toBe(200);
    return res.body.data;
  };

  it('예전에 끝낸 목표가 지금 목표의 위험도를 낮추지 않는다', async () => {
    await createRiskyGoal();
    await createGoal({ start: -40, end: -31, currentValue: 100 });
    await createGoal({ start: -30, end: -21, currentValue: 100 });
    await createGoal({ start: -20, end: -11, currentValue: 100 });

    expect(await getRisk()).toEqual({ score: 100, level: 2 });
  });

  it('마감이 지난 목표는 못 끝냈어도 위험도에 남지 않는다', async () => {
    await createGoal({ start: -40, end: -31, currentValue: 40 });

    expect(await getRisk()).toEqual({ score: 0, level: 0 });
  });

  it('아직 시작하지 않은 목표는 넣지 않는다', async () => {
    await createRiskyGoal();
    await createGoal({ start: 1, end: 30, currentValue: 0 });

    expect(await getRisk()).toEqual({ score: 100, level: 2 });
  });

  it('오늘 시작하거나 오늘이 마감인 목표는 넣는다', async () => {
    await createGoal({ start: 0, end: 0, currentValue: 0 });

    const { score } = await getRisk();
    expect(score).toBeGreaterThan(0);
  });
});
