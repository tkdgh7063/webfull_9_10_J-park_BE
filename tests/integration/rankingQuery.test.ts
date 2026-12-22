import jwt from 'jsonwebtoken';
import request from 'supertest';

import app from '../../src/app';
import prisma from '../../src/config/prisma';
import * as rankingService from '../../src/services/ranking.service';

/**
 * GET /rankings 의 page·limit 값
 * - 값을 확인하지 않으면 limit=-5가 Prisma의 take: -5로 넘어가,
 *   맨 아래 5명이 1~5위로 나온다
 */
describe('랭킹 쿼리 값', () => {
  let userId: number;
  let token: string;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { nickname: `RANK_QUERY_${Date.now()}` },
    });
    userId = user.id;
    token = jwt.sign({ id: userId }, process.env.JWT_SECRET!, {
      expiresIn: '10m',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it.each([
    // 쿼리, 실제로 조회하는 page, limit
    ['', 1, 30],
    ['?page=2&limit=10', 2, 10],
    ['?limit=-5', 1, 30],
    ['?page=-1', 1, 30],
    ['?page=1.5&limit=2.5', 1, 30],
    ['?page=a&limit=b', 1, 30],
    ['?page=0&limit=0', 1, 30],
    ['?limit=Infinity', 1, 30],
    ['?limit=100', 1, 100],
    ['?limit=100000', 1, 100],
  ])('/rankings%s 는 %i쪽 %i명을 조회한다', async (query, page, limit) => {
    const getUserRankings = jest.spyOn(rankingService, 'getUserRankings');

    const res = await request(app)
      .get(`/rankings${query}`)
      .set('Cookie', [`token=${token}`]);

    expect(res.status).toBe(200);
    expect(getUserRankings).toHaveBeenCalledWith(page, limit);
  });
});
