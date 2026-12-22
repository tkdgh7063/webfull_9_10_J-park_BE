import jwt from 'jsonwebtoken';
import request from 'supertest';

import app from '../../src/app';
import prisma from '../../src/config/prisma';

/**
 * GET /users/kakao/finish
 * - 카카오 API(fetch)만 가짜로 바꾸고 사용자·목표는 실제 DB에 만든다
 */
describe('카카오 로그인', () => {
  const run = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const emailOf = (name: string) => `${name}_${run}@kakao.test`;

  /** 목표를 하나 가진 사용자를 만든다. email이 없으면 익명 사용자다 */
  const createUserWithGoal = async (email: string | null) => {
    const user = await prisma.user.create({
      data: { nickname: `KAKAO_TEST_${run}`, email },
    });
    const category = await prisma.category.create({
      data: { name: '테스트', unit: '쪽', userId: user.id },
    });
    await prisma.goal.create({
      data: {
        userId: user.id,
        categoryId: category.id,
        title: '테스트 목표',
        startDate: new Date('2026-03-01'),
        endDate: new Date('2026-03-31'),
        targetValue: 100,
        quota: 10,
      },
    });
    return user.id;
  };

  /** 이미 가진 토큰(userId)으로 카카오 로그인 콜백을 부르고, 새로 받은 토큰의 사용자를 돌려준다 */
  const loginWithKakao = async (
    userId: number,
    type: 'anonymous' | 'authorized',
    kakaoEmail: string,
  ) => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ access_token: 'kakao-token' }))
      .mockResolvedValueOnce(
        Response.json({
          kakao_account: {
            is_email_valid: true,
            is_email_verified: true,
            email: kakaoEmail,
          },
        }),
      );

    const token = jwt.sign({ id: userId, type }, process.env.JWT_SECRET!, {
      expiresIn: '7d',
    });
    const res = await request(app)
      .get('/users/kakao/finish?code=code&state=state')
      .set('Cookie', [`token=${token}`, 'kakao_state=state']);

    expect(res.status).toBe(200);

    const cookies = res.headers['set-cookie'] as unknown as string[];
    const newToken = cookies
      .map((cookie) => /^token=([^;]+)/.exec(cookie)?.[1])
      .find(Boolean);
    return jwt.verify(newToken!, process.env.JWT_SECRET!) as {
      id: number;
      type: string;
    };
  };

  const findUser = (id: number) =>
    prisma.user.findUnique({
      where: { id },
      select: { email: true, _count: { select: { goals: true } } },
    });

  afterEach(async () => {
    jest.restoreAllMocks();
    // 목표와 카테고리는 cascade로 함께 지워진다
    await prisma.user.deleteMany({
      where: {
        OR: [
          { nickname: `KAKAO_TEST_${run}` },
          { email: { endsWith: `_${run}@kakao.test` } },
        ],
      },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('익명 사용자가 로그인할 때', () => {
    it('처음 보는 카카오 계정이면 익명 계정이 그대로 승격된다', async () => {
      const anonymousId = await createUserWithGoal(null);

      const token = await loginWithKakao(
        anonymousId,
        'anonymous',
        emailOf('new'),
      );

      expect(token).toMatchObject({ id: anonymousId, type: 'authorized' });
      expect(await findUser(anonymousId)).toEqual({
        email: emailOf('new'),
        _count: { goals: 1 },
      });
    });

    it('기존 회원의 카카오 계정이면 익명 계정만 정리한다', async () => {
      const memberId = await createUserWithGoal(emailOf('member'));
      const anonymousId = await createUserWithGoal(null);

      const token = await loginWithKakao(
        anonymousId,
        'anonymous',
        emailOf('member'),
      );

      expect(token.id).toBe(memberId);
      expect(await findUser(anonymousId)).toBeNull();
      expect(await findUser(memberId)).toEqual({
        email: emailOf('member'),
        _count: { goals: 1 },
      });
    });
  });

  describe('이미 로그인한 회원 A가 다시 로그인할 때', () => {
    it('다른 회원 B의 카카오 계정이면 B로 바뀌고 A는 지워지지 않는다', async () => {
      const a = await createUserWithGoal(emailOf('a'));
      const b = await createUserWithGoal(emailOf('b'));

      const token = await loginWithKakao(a, 'authorized', emailOf('b'));

      expect(token.id).toBe(b);
      expect(await findUser(a)).toEqual({
        email: emailOf('a'),
        _count: { goals: 1 },
      });
    });

    it('처음 보는 카카오 계정 C면 새 사용자를 만들고 A의 이메일은 바꾸지 않는다', async () => {
      const a = await createUserWithGoal(emailOf('a'));

      const token = await loginWithKakao(a, 'authorized', emailOf('c'));

      expect(token.id).not.toBe(a);
      expect(await findUser(token.id)).toEqual({
        email: emailOf('c'),
        _count: { goals: 0 },
      });
      expect(await findUser(a)).toEqual({
        email: emailOf('a'),
        _count: { goals: 1 },
      });
    });

    it('같은 카카오 계정이면 그대로 유지된다', async () => {
      const a = await createUserWithGoal(emailOf('a'));

      const token = await loginWithKakao(a, 'authorized', emailOf('a'));

      expect(token.id).toBe(a);
      expect(await findUser(a)).toEqual({
        email: emailOf('a'),
        _count: { goals: 1 },
      });
    });
  });

  it('토큰은 익명이어도 DB에서 이미 승격된 계정이면 회원으로 다룬다', async () => {
    const a = await createUserWithGoal(emailOf('a'));
    const b = await createUserWithGoal(emailOf('b'));

    // 승격되기 전에 발급된 익명 토큰
    const token = await loginWithKakao(a, 'anonymous', emailOf('b'));

    expect(token.id).toBe(b);
    expect(await findUser(a)).toEqual({
      email: emailOf('a'),
      _count: { goals: 1 },
    });
  });
});
