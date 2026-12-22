import { CookieOptions, NextFunction, Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import jwt from 'jsonwebtoken';

import prisma from '../config/prisma';
import { AppError } from '../errors/app.error';
import { ApiResponse } from '../types/response';
import { generateRandomUsername } from '../utils/nickname.util';

export const authCookieOptions: CookieOptions = {
  sameSite: 'none',
  secure: true,
  httpOnly: true,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

/**
 * 인증 쿠키 삭제
 *
 * 만들 때와 같은 속성을 줘야 한다. SameSite를 빼면 Lax로 취급돼서,
 * 다른 도메인의 프론트가 받은 응답에서는 브라우저가 삭제를 무시한다
 */
export const clearAuthCookie = (res: Response) => {
  res.clearCookie('token', authCookieOptions);
};

/**
 * 인증 미들웨어 (익명 사용자 자동 생성 포함)
 *
 * 동작 방식:
 * 1. 쿠키에 토큰이 없으면 → 익명 사용자 생성 후 JWT 발급
 * 2. 토큰이 있으면 → JWT 검증 후 사용자 조회 (3일안에 토큰이 만료될 경우 7일로 갱신)
 * 3. req.user에 사용자 정보 주입 후 다음 로직으로 이동
 *
 * 실패했을 때:
 * - 토큰이 잘못됐거나 그 사용자가 없으면 → 401, 쿠키 삭제
 * - DB 오류처럼 서버 문제면 → 500, 쿠키는 그대로 둔다
 *   (익명 사용자는 쿠키를 잃으면 자기 기록으로 돌아올 방법이 없다)
 */
export const authUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void | Response<ApiResponse>> => {
  try {
    let { token } = req.cookies;

    //토큰이 없는경우 (첫 방문자) -> 익명 사용자 생성
    if (!token) {
      const randomUsername = generateRandomUsername();

      const newUser = await prisma.user.create({
        data: {
          nickname: randomUsername,
          updatedAt: new Date(),
        },
      });
      /**
       * JWT 생성
       * payload: 사용자 id
       */
      token = jwt.sign(
        { id: newUser.id, type: 'anonymous' },
        process.env.JWT_SECRET as string,
        {
          expiresIn: '7d',
        },
      );

      //쿠키에 토큰 저장
      res.cookie('token', token, authCookieOptions);

      req.user = { userId: newUser.id, isLoggedIn: false };
    } else {
      /**
       * 토큰이 있는 경우
       * → JWT 검증
       */
      const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as {
        id: number;
        type: string;
        exp: number; // 토큰의 만료 시간(초)
      };

      // 사용자 검증 단계
      const user = await prisma.user.findUnique({
        where: { id: decoded.id },
        select: { id: true },
      });
      if (!user) {
        throw new AppError('UNAUTHORIZED');
      }

      const currentTime = Math.floor(Date.now() / 1000);

      if (decoded.exp - currentTime < 3 * 24 * 60 * 60) {
        const newToken = jwt.sign(
          { id: decoded.id, type: decoded.type },
          process.env.JWT_SECRET as string,
          { expiresIn: '7d' },
        );

        res.cookie('token', newToken, authCookieOptions);
      }

      req.user = {
        userId: decoded.id,
        isLoggedIn: decoded.type === 'authorized' ? true : false,
      };
    }

    return next();
  } catch (err) {
    console.error('Authenticate Error: ', err);

    let appError = new AppError('INTERNAL_SERVER_ERROR');
    if (err instanceof AppError) {
      appError = err;
    } else if (err instanceof jwt.JsonWebTokenError) {
      // 서명 불일치, 만료, 형식 오류
      appError = new AppError('UNAUTHORIZED');
    }

    //토큰 문제 발생 시에만 쿠키 제거
    if (appError.statusCode === StatusCodes.UNAUTHORIZED) {
      clearAuthCookie(res);
    }

    return res.status(appError.statusCode).json({
      success: false,
      error: {
        code: appError.code,
        message: appError.message,
      },
    } as ApiResponse);
  }
};
