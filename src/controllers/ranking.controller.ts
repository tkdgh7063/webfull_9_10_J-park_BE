import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';

import { AppError } from '../errors/app.error';
import { ApiResponse } from '../types/response';

import {
  getMyRank,
  getTopRanks,
  getUserRankings,
} from '../services/ranking.service';
import { RankResult } from '../types/ranking.type';

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

/** 쿼리 값을 1 이상의 정수로 바꾼다. 그렇게 볼 수 없는 값이면 기본값을 쓴다 */
const toPositiveInt = (value: unknown, defaultValue: number) => {
  const number = Number(value);

  return Number.isSafeInteger(number) && number > 0 ? number : defaultValue;
};

export const getRanks = async (
  req: Request,
  res: Response<ApiResponse<RankResult>>,
) => {
  const userId = req.user!.userId;
  const page = toPositiveInt(req.query.page, 1);
  const limit = Math.min(
    toPositiveInt(req.query.limit, DEFAULT_LIMIT),
    MAX_LIMIT,
  );

  try {
    const [myRanking, topThree, rankingList] = await Promise.all([
      getMyRank(userId),
      getTopRanks(),
      getUserRankings(page, limit),
    ]);

    return res.status(StatusCodes.OK).json({
      success: true,
      message: '전체 랭킹',
      data: {
        myRanking,
        topRankings: topThree,
        ranks: rankingList,
      },
    });
  } catch (err) {
    console.error(`Get Ranks Error: ${err}`);

    const appError =
      err instanceof AppError ? err : new AppError('INTERNAL_SERVER_ERROR');

    return res.status(appError.statusCode).json({
      success: false,
      error: {
        code: appError.code,
        message: appError.message,
      },
    });
  }
};
