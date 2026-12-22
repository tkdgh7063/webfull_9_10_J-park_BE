import prisma from '../config/prisma';
import { calculateDaysRemaining, toStartOfDay } from '../utils/goal.util';
import { calculateRisk, calculateStats } from '../utils/simulation.util';

const getAllGoalWithLogs = async (userId: number) => {
  const now = new Date();

  return await prisma.goal.findMany({
    where: {
      userId,
      status: 'active',
      // status는 마감이 지나도 'active'로 남으므로 기간도 확인한다
      // (오늘 할 목표 목록과 같은 기준: 이미 시작했고 마감일이 오늘이거나 그 뒤)
      startDate: { lte: now },
      endDate: { gte: toStartOfDay(now) },
    },
    include: {
      goalLogs: {
        orderBy: {
          achievedAt: 'desc',
        },
      },
    },
  });
};

export const getRiskByUserId = async (userId: number) => {
  let riskScore = 0;
  let riskLevel = 0;
  const goals = await getAllGoalWithLogs(userId);

  if (goals && goals.length > 0) {
    const riskScores = goals.map((goal) => {
      const { mean, stdDev } = calculateStats(goal.goalLogs, goal.quota);

      const remainingValue = Math.max(0, goal.targetValue - goal.currentValue);
      const remainingDays = calculateDaysRemaining(goal.endDate);

      return calculateRisk(mean, stdDev, remainingValue, remainingDays);
    });

    riskScore = Math.round(
      riskScores.reduce((sum, score) => sum + score, 0) / riskScores.length,
    );

    if (riskScore >= 70) {
      riskLevel = 2; // 위험
    } else if (riskScore >= 30) {
      riskLevel = 1; // 주의
    } else {
      riskLevel = 0; // 안전
    }
  }

  return { riskScore, riskLevel };
};
