import {
  DeleteObjectCommand,
  DeleteObjectCommandInput,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import jwt from 'jsonwebtoken';
import request from 'supertest';

import app from '../../src/app';
import prisma from '../../src/config/prisma';
import { s3 } from '../../src/config/s3Storage';

/**
 * PATCH /users/profile (이미지)
 * - S3로 나가는 요청만 가짜로 바꾸고 DB는 실제로 쓴다
 * - tests/setup.ts에서 uuid를 고정해 새 파일의 키는 항상 profiles/test-uuid.png다
 */
describe('프로필 이미지 교체', () => {
  const OLD_KEY = 'profiles/old.png';
  const NEW_KEY = 'profiles/test-uuid.png';
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );

  let userId: number;
  let token: string;
  /** S3에 삭제를 요청한 키와, 그 순간 DB가 가리키던 키 */
  let deletions: { deleted?: string; dbPointsTo: string | null }[];

  const getImageKey = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } }))
      .profileImageUrl;

  const mockS3 = ({ failDelete = false } = {}) => {
    const send = async (command: unknown) => {
      if (command instanceof PutObjectCommand) return { ETag: 'etag' };
      if (command instanceof DeleteObjectCommand) {
        const deleted = (command.input as DeleteObjectCommandInput).Key;
        deletions.push({ deleted, dbPointsTo: await getImageKey() });
        if (failDelete) throw new Error('AccessDenied');
        return {};
      }
      throw new Error('예상하지 못한 S3 요청');
    };
    jest.spyOn(s3, 'send').mockImplementation(send as never);
  };

  const uploadImage = () =>
    request(app)
      .patch('/users/profile')
      .set('Cookie', [`token=${token}`])
      .attach('image', png, 'me.png');

  beforeEach(async () => {
    const user = await prisma.user.create({
      data: { nickname: `IMAGE_TEST_${Date.now()}`, profileImageUrl: OLD_KEY },
    });
    userId = user.id;
    token = jwt.sign({ id: userId }, process.env.JWT_SECRET!, {
      expiresIn: '10m',
    });
    deletions = [];
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.user.delete({ where: { id: userId } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('DB가 새 이미지를 가리킨 뒤에 옛 이미지를 지운다', async () => {
    mockS3();

    const res = await uploadImage();

    expect(res.status).toBe(200);
    expect(res.body.data.profileImageUrl).toMatch(/profiles\/test-uuid\.png$/);
    expect(await getImageKey()).toBe(NEW_KEY);
    expect(deletions).toEqual([{ deleted: OLD_KEY, dbPointsTo: NEW_KEY }]);
  });

  it('DB 저장이 실패하면 옛 이미지를 지우지 않는다', async () => {
    mockS3();
    jest
      .spyOn(prisma.user, 'update')
      .mockRejectedValueOnce(new Error('DB Error'));

    const res = await uploadImage();

    expect(res.status).toBe(500);
    expect(await getImageKey()).toBe(OLD_KEY);
    expect(deletions).toEqual([]);
  });

  it('옛 이미지를 지우지 못해도 사진은 바뀐다', async () => {
    mockS3({ failDelete: true });

    const res = await uploadImage();

    expect(res.status).toBe(200);
    expect(await getImageKey()).toBe(NEW_KEY);
  });

  it('처음 등록할 때는 지울 이미지가 없다', async () => {
    mockS3();
    await prisma.user.update({
      where: { id: userId },
      data: { profileImageUrl: null },
    });

    const res = await uploadImage();

    expect(res.status).toBe(200);
    expect(await getImageKey()).toBe(NEW_KEY);
    expect(deletions).toEqual([]);
  });
});
