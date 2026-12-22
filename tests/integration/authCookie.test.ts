import jwt from 'jsonwebtoken';
import request, { Response } from 'supertest';

import app from '../../src/app';
import prisma from '../../src/config/prisma';

/**
 * 인증 미들웨어가 실패했을 때 token 쿠키를 다루는 방식
 * - 익명 사용자는 이 쿠키가 자기 기록으로 돌아올 유일한 방법이라,
 *   토큰이 정말 잘못됐을 때만 지워야 한다
 */
describe('인증 실패와 token 쿠키', () => {
  let userId: number;

  const sign = (id: number, secret = process.env.JWT_SECRET!, exp = 600) =>
    jwt.sign({ id, type: 'anonymous' }, secret, { expiresIn: exp });

  const getMe = (token?: string) => {
    const req = request(app).get('/users/me');
    return token ? req.set('Cookie', [`token=${token}`]) : req;
  };

  const findTokenCookie = (res: Response) => {
    const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
    return cookies.find((cookie) => cookie.startsWith('token='));
  };

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { nickname: `AUTH_TEST_${Date.now()}` },
    });
    userId = user.id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  describe('토큰이 잘못됐으면 401로 답하고 쿠키를 지운다', () => {
    it.each([
      ['토큰의 사용자가 DB에 없음', () => sign(2147483647)],
      ['다른 비밀키로 서명된 토큰', () => sign(userId, 'other-secret')],
      ['만료된 토큰', () => sign(userId, undefined, -1)],
      ['형식이 깨진 토큰', () => 'broken'],
    ])('%s', async (_, createToken) => {
      const res = await getMe(createToken());

      expect(res.status).toBe(401);
      expect(res.body.error).toEqual({
        code: 'UNAUTHORIZED',
        message: '유효하지 않은 토큰입니다.',
      });

      // SameSite=None; Secure가 없으면 다른 도메인의 프론트에서는
      // 브라우저가 이 헤더를 무시해 쿠키가 남는다
      const cookie = findTokenCookie(res);
      expect(cookie).toMatch(/^token=;/);
      expect(cookie).toContain('Expires=Thu, 01 Jan 1970');
      expect(cookie).toContain('SameSite=None');
      expect(cookie).toContain('Secure');
    });
  });

  describe('서버 문제면 500으로 답하고 쿠키는 건드리지 않는다', () => {
    it('토큰은 정상인데 사용자 조회가 실패', async () => {
      jest
        .spyOn(prisma.user, 'findUnique')
        .mockRejectedValueOnce(new Error('DB Error'));

      const res = await getMe(sign(userId));

      expect(res.status).toBe(500);
      expect(res.body.error).toEqual({
        code: 'INTERNAL_SERVER_ERROR',
        message: '서버 오류가 발생했습니다.',
      });
      expect(findTokenCookie(res)).toBeUndefined();

      // DB가 돌아오면 같은 쿠키로 계속 쓸 수 있다
      const retry = await getMe(sign(userId));
      expect(retry.status).toBe(200);
      expect(retry.body.data.userId).toBe(userId);
    });

    it('첫 방문에서 익명 사용자 생성이 실패', async () => {
      jest
        .spyOn(prisma.user, 'create')
        .mockRejectedValueOnce(new Error('DB Error'));

      const res = await getMe();

      expect(res.status).toBe(500);
      expect(findTokenCookie(res)).toBeUndefined();
    });
  });

  it('로그아웃도 같은 속성으로 쿠키를 지운다', async () => {
    const token = jwt.sign(
      { id: userId, type: 'authorized' },
      process.env.JWT_SECRET!,
      { expiresIn: '7d' },
    );

    const res = await request(app)
      .post('/users/logout')
      .set('Cookie', [`token=${token}`]);

    expect(res.status).toBe(200);
    const cookie = findTokenCookie(res);
    expect(cookie).toMatch(/^token=;/);
    expect(cookie).toContain('SameSite=None');
    expect(cookie).toContain('Secure');
  });
});
