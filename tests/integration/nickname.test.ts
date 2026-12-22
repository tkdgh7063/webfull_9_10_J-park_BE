import jwt from 'jsonwebtoken';
import request from 'supertest';

import app from '../../src/app';
import prisma from '../../src/config/prisma';

/**
 * PATCH /users/profile 의 닉네임 값
 */
describe('닉네임 검증', () => {
  const ORIGINAL = '원래 닉네임';
  let userId: number;
  let token: string;

  beforeEach(async () => {
    const user = await prisma.user.create({ data: { nickname: ORIGINAL } });
    userId = user.id;
    token = jwt.sign({ id: userId }, process.env.JWT_SECRET!, {
      expiresIn: '10m',
    });
  });

  afterEach(async () => {
    await prisma.user.delete({ where: { id: userId } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const updateNickname = (body?: object) => {
    const req = request(app)
      .patch('/users/profile')
      .set('Cookie', [`token=${token}`]);
    return body ? req.send(body) : req;
  };

  const getNickname = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).nickname;

  it.each([
    ['공백만 있는 값', '   '],
    ['31자', 'a'.repeat(31)],
    ['숫자', 123],
    ['배열', ['닉네임']],
    ['객체', { a: 1 }],
  ])('%s이면 400이고 닉네임은 그대로다', async (_, name) => {
    const res = await updateNickname({ name });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_NICKNAME');
    expect(await getNickname()).toBe(ORIGINAL);
  });

  it('본문이 없으면 400이다', async () => {
    const res = await updateNickname();

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it.each([
    ['앞뒤 공백은 빼고 저장한다', '  새 닉네임 ', '새 닉네임'],
    ['30자까지 쓸 수 있다', '가'.repeat(30), '가'.repeat(30)],
  ])('%s', async (_, name, saved) => {
    const res = await updateNickname({ name });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ nickname: saved });
    expect(await getNickname()).toBe(saved);
  });
});
