import { describe, it, expect } from "vitest";
import { AISeveranceCalculator } from "@/lib/services/ai-severance-calculator";

describe("AISeveranceCalculator legal resignation vs dismissal & ISR Art. 95 (Task 25)", () => {
  it("voluntary resignation <15 years pays proportional benefits only (no 90d indemnity, no seniority premium)", () => {
    const res = AISeveranceCalculator.calculateSeverance({
      dailyIntegratedSalaryMXN: 500,
      tenureYears: 3,
      isAiReplacement: false,
      terminationType: "VOLUNTARY_RESIGNATION",
      unpaidVacationDays: 6,
      proportionalAguinaldoDays: 10,
      minimumWageMxn: 278.8,
    });

    expect(res.constitutionalIndemnityMXN).toBe(0);
    expect(res.seniorityPremiumMXN).toBe(0);
    expect(res.unpaidVacationMXN).toBe(3000);
    expect(res.vacationPremiumMXN).toBe(750);
    expect(res.proportionalAguinaldoMXN).toBe(5000);
    expect(res.totalSeveranceMXN).toBe(8750);
  });

  it("voluntary resignation >=15 years includes seniority premium (Art. 162-III LFT) without 90d indemnity", () => {
    const res = AISeveranceCalculator.calculateSeverance({
      dailyIntegratedSalaryMXN: 800,
      tenureYears: 15,
      isAiReplacement: false,
      terminationType: "VOLUNTARY_RESIGNATION",
      minimumWageMxn: 278.8,
    });

    expect(res.constitutionalIndemnityMXN).toBe(0);
    expect(res.seniorityPremiumMXN).toBeGreaterThan(0);
  });

  it("unjustified dismissal computes 90d indemnity, seniority premium, and ISR Art. 95 above 90 UMA exemption", () => {
    const res = AISeveranceCalculator.calculateSeverance({
      dailyIntegratedSalaryMXN: 1000,
      tenureYears: 2,
      isAiReplacement: false,
      terminationType: "UNJUSTIFIED_DISMISSAL",
      minimumWageMxn: 278.8,
      umaDailyMxn: 113.14,
    });

    expect(res.constitutionalIndemnityMXN).toBe(90000);
    expect(res.seniorityPremiumMXN).toBeGreaterThan(0);
    // 2 years * 90 UMAs * 113.14 = 20,365.20 exempt -> taxable > 0 -> ISR withheld > 0
    expect(res.separationExemptMXN).toBeCloseTo(20365.2, 1);
    expect(res.isrWithheldMXN).toBeGreaterThan(0);
    expect(res.netSeveranceMXN).toBeLessThan(res.totalSeveranceMXN);
  });
});
