import {
  calculateRisk,
  normalCdf,
  simulateRisk,
} from '../../src/utils/simulation.util';

describe('simulation.util', () => {
  describe('normalCdf', () => {
    it.each([
      [0, 0.5],
      [1, 0.8413447461],
      [-1, 0.1586552539],
      [1.96, 0.9750021049],
      [-3, 0.001349898],
    ])('Φ(%p) ≈ %p', (z, expected) => {
      expect(normalCdf(z)).toBeCloseTo(expected, 6);
    });
  });

  describe('calculateRisk (정확식)', () => {
    it('남은 양이 기대 합과 같으면 위험도 50', () => {
      // 평균 10 × 30일 = 300
      expect(calculateRisk(10, 5, 300, 30)).toBeCloseTo(50, 4);
    });

    it('정규분포 합의 CDF와 같은 값을 낸다', () => {
      // z = (324 - 300) / (5·√30) ≈ 0.8764 → Φ ≈ 0.8096
      expect(calculateRisk(10, 5, 324, 30)).toBeCloseTo(80.96, 1);
    });

    it('같은 입력에 항상 같은 값을 돌려준다', () => {
      const a = calculateRisk(10, 5, 310, 30);
      const b = calculateRisk(10, 5, 310, 30);
      expect(a).toBe(b);
    });

    it('경계 조건은 기존 시뮬레이션과 같다', () => {
      expect(calculateRisk(10, 5, 100, 0)).toBe(100);
      expect(calculateRisk(10, 5, 0, 0)).toBe(0);
      expect(calculateRisk(10, 5, 0, 30)).toBe(0);
    });

    it('표준편차가 0이면 확정적으로 0 또는 100', () => {
      expect(calculateRisk(10, 0, 300, 30)).toBe(0);
      expect(calculateRisk(10, 0, 301, 30)).toBe(100);
      expect(simulateRisk(10, 0, 300, 30, 100)).toBe(0);
      expect(simulateRisk(10, 0, 301, 30, 100)).toBe(100);
    });

    it('남은 일수가 커도 계산량이 늘지 않는다 (1년 목표)', () => {
      const start = performance.now();
      for (let i = 0; i < 10000; i++) calculateRisk(10, 5, 3650, 365);
      // 시뮬레이션은 1년 목표 1회에 약 120ms. 정확식은 1만 회도 수 ms
      expect(performance.now() - start).toBeLessThan(100);
    });
  });

  describe('simulateRisk와 대조', () => {
    it.each([
      [10, 5, 300, 30],
      [10, 5, 324, 30],
      [8, 3, 250, 30],
      [20, 10, 100, 7],
    ])(
      '평균 %p, 표준편차 %p, 남은 양 %p, 남은 %p일: 10만 회 시뮬레이션과 1.5%p 이내',
      (mean, sd, remaining, days) => {
        const exact = calculateRisk(mean, sd, remaining, days);
        const simulated = simulateRisk(mean, sd, remaining, days, 100000);
        // 10만 회 표준오차는 최대 0.16%p → 1.5%p는 약 9σ라 무작위로 실패하지 않는다
        expect(Math.abs(exact - simulated)).toBeLessThan(1.5);
      },
    );
  });
});
