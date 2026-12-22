import prisma from '../config/prisma';
import { calculateDaysRemaining, toStartOfDay } from '../utils/goal.util';
import { calculateRisk, calculateStats } from '../utils/simulation.util';

const getAllGoalWithLogs = async (userId: number) => {
  return await prisma.goal.findMany({
    where: {
      userId,
      status: 'active',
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

type GoalWithLogs = Awaited<ReturnType<typeof getAllGoalWithLogs>>[number];

/**
 * 목표 하나의 위험도
 *
 * 오늘은 아직 끝나지 않은 하루라서
 * - 평균과 편차는 어제까지의 기록으로만 구한다
 *   (오늘 기록은 목록을 열기만 해도 0으로 만들어진다)
 * - 남은 날에는 오늘을 넣는다
 * - 오늘 이미 한 양은 오늘 하루치에서 쓴 것으로 본다
 */
const calculateGoalRisk = (goal: GoalWithLogs) => {
  const remainingValue = Math.max(0, goal.targetValue - goal.currentValue);
  if (remainingValue === 0) return 0;

  const today = toStartOfDay(new Date());
  const pastLogs = goal.goalLogs.filter((log) => log.achievedAt < today);
  const todayLog = goal.goalLogs.find((log) => log.achievedAt >= today);

  const { mean, stdDev } = calculateStats(pastLogs, goal.quota);
  const remainingDays =
    goal.endDate < today ? 0 : calculateDaysRemaining(goal.endDate) + 1;

  // 하루 평균 10쪽인 사람이 오늘 5쪽을 했으면 오늘 더 할 양은 5쪽이다.
  // 아래 계산은 오늘을 하루(10쪽)로 세므로, 이미 쓴 5쪽을 남은 양에 되돌려 맞춘다
  const doneToday = Math.max(0, todayLog?.actualValue ?? 0);
  const usedToday = Math.min(doneToday, mean);

  return calculateRisk(mean, stdDev, remainingValue + usedToday, remainingDays);
};

export const getRiskByUserId = async (userId: number) => {
  let riskScore = 0;
  let riskLevel = 0;
  const goals = await getAllGoalWithLogs(userId);

  if (goals && goals.length > 0) {
    const riskScores = goals.map((goal) => calculateGoalRisk(goal));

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
