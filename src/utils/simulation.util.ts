import { GoalLog } from '../generated/prisma';

export function calculateStats(logs: GoalLog[], quota: number) {
  if (logs.length === 0) return { mean: quota, stdDev: quota * 0.5 };

  const values = logs.map((log) => log.actualValue || 0);
  const n = values.length;

  // 평균 (mean)
  const total = values.reduce((sum, cur) => sum + cur, 0);
  const mean = total / n;

  // 개수가 1개이면 표준편차를 구할 수 없음
  if (n == 1) return { mean, stdDev: mean * 0.5 };

  // 표준 편차 (standard deviation)
  // 분산(variance) = (측정값 - 평균)^2의 평균
  const sumOfSqaures = values.reduce(
    (sum, val) => sum + Math.pow(val - mean, 2),
    0,
  );
  const variance = sumOfSqaures / n;
  const stdDev = Math.sqrt(variance);

  return { mean, stdDev };
}

/**
 * 박스-뮬러 변환을 사용하여 정규분포를 따르는 난수 생성
 * @param mean 분포의 평균
 * @param stdDev 분포의 표준편차
 * @returns 정규분포를 따르는 무작위 난수
 */
function generateRandom(mean: number, stdDev: number): number {
  const u1 = Math.random();
  const u2 = Math.random();
  const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);

  return z0 * stdDev + mean;
}

/**
 * 상보 오차 함수 erfc(x)
 * - Chebyshev 근사 (Numerical Recipes `erfcc`), 모든 x에서 상대 오차 1.2e-7 미만
 * - 꼬리 쪽(아주 작은 확률)에서도 정확도가 유지되도록 erf 대신 erfc를 직접 근사한다
 */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t *
                                  (1.48851587 +
                                    t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

/** 표준정규분포 누적분포함수 Φ(z) */
export function normalCdf(z: number): number {
  return 0.5 * erfc(-z / Math.SQRT2);
}

/**
 * 마감 실패 위험도(0~100) - 정확식
 *
 * 하루 수행량을 서로 독립인 N(mean, stdDev²)로 가정하면
 * 남은 n일 동안의 합은 정확히 N(n·mean, n·stdDev²)를 따른다.
 * 따라서 실패 확률 P(합 < 남은 양) = Φ((남은 양 − n·mean) / (stdDev·√n)).
 *
 * 몬테카를로 시뮬레이션(simulateRisk)과 같은 모델·같은 답이지만
 * - 계산량이 반복 수·남은 일수와 무관한 O(1)이라 이벤트 루프를 막지 않고
 * - 난수가 없어 같은 입력에 항상 같은 점수를 돌려준다.
 */
export function calculateRisk(
  mean: number,
  stdDev: number,
  remainingValue: number,
  remainingDays: number,
): number {
  if (remainingDays <= 0) return remainingValue > 0 ? 100 : 0; // 남은 날이 없는데 양이 남음 (100)
  if (remainingValue <= 0) return 0; // 남은 양이 없음 (0)

  const expectedTotal = remainingDays * mean;

  // 편차가 없으면 결과가 확정적이다 (시뮬레이션도 매번 같은 합을 낸다)
  if (!(stdDev > 0)) return expectedTotal >= remainingValue ? 0 : 100;

  const z =
    (remainingValue - expectedTotal) / (stdDev * Math.sqrt(remainingDays));
  return normalCdf(z) * 100;
}

/**
 * 마감 실패 위험도(0~100) - 몬테카를로 시뮬레이션 (기존 구현)
 *
 * 서비스에서는 더 이상 호출하지 않는다. 정확식(calculateRisk)이 같은 값을 내는지
 * 테스트로 대조하고, 나중에 정규분포가 아닌 모델(음수 절단, 요일별 패턴 등)로
 * 바꿀 때 출발점으로 쓰기 위해 남겨 둔다. 그런 모델로 바꾸면 계산이 다시
 * CPU를 오래 쓰므로 worker_threads 분리·반복 수 상한·캐시를 함께 검토해야 한다.
 */
export function simulateRisk(
  mean: number,
  stdDev: number,
  remainingValue: number,
  remainingDays: number,
  iter: number = 10000,
) {
  if (remainingDays <= 0) return remainingValue > 0 ? 100 : 0; // 남은 날이 없는데 양이 남음 (100)
  if (remainingValue <= 0) return 0; // 남은 양이 없음 (0)

  let successCnt = 0;

  for (let i = 0; i < iter; i++) {
    let simulatedTotal = 0;
    for (let day = 0; day < remainingDays; day++) {
      simulatedTotal += generateRandom(mean, stdDev);
    }

    if (simulatedTotal >= remainingValue) {
      successCnt += 1;
    }
  }

  const successProb = successCnt / iter;
  return (1 - successProb) * 100;
}
