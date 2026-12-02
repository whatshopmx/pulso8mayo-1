import { describe, expect, it } from "vitest";
import { resetSeedRandom, seedDate, seedRandom, seedWorkday } from "../../scripts/seed-scenarios";
import { createDemoContext, DEMO_SCENARIOS } from '../../scripts/seed-demo-contract';

describe("escenarios estables del demo", () => {
  it.each([
    ['2026-12-02T05:59:59Z', '2026-12-01'], ['2026-12-02T06:00:00Z', '2026-12-02'],
    ['2027-01-01T05:59:59Z', '2026-12-31'], ['2027-01-01T06:00:00Z', '2027-01-01'],
    ['2026-11-01T18:00:00Z', '2026-11-01'],
  ])('el instante %s pertenece al día civil %s', (instant, date) => {
    const context = createDemoContext(instant);
    expect(context.businessDate).toBe(date);
    expect(Object.isFrozen(context)).toBe(true);
    expect(createDemoContext(instant)).toEqual(context);
  });
  it('rechaza relojes inválidos y no conserva referencias Date mutables', () => {
    expect(() => createDemoContext('invalid')).toThrow('Reloj demo inválido');
    const date = new Date('2026-12-02T18:00:00Z'); const context = createDemoContext(date);
    date.setFullYear(2040);
    expect(context.now).toBe('2026-12-02T18:00:00.000Z');
  });
  it('no depende de la zona del proceso', () => {
    const original = process.env.TZ;
    try {
      const dates = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'].map(zone => {
        process.env.TZ = zone;
        return createDemoContext('2027-01-01T05:59:59Z').businessDate;
      });
      expect(dates).toEqual(['2026-12-31', '2026-12-31', '2026-12-31']);
    } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
  });
  it('declara los tres escenarios con hechos y responsabilidades sin credenciales', () => {
    expect(DEMO_SCENARIOS.map(s => s.expectedOutcome)).toEqual(['HEALTHY', 'PENDING_REVIEW', 'CORRECTED']);
    for (const scenario of DEMO_SCENARIOS) {
      expect(Object.isFrozen(scenario.facts)).toBe(true);
      expect(scenario.facts.length).toBeGreaterThan(0);
      expect(scenario.operatorRole).not.toBe(scenario.reviewerRole);
    }
    expect(JSON.stringify(DEMO_SCENARIOS)).not.toMatch(/password|token|DATABASE_URL/i);
  });
  it("usa el día civil de CDMX al cruzar medianoche UTC", () => {
    expect(seedDate(1, new Date("2026-10-30T02:00:00Z")).toISOString()).toBe("2026-10-30T12:00:00.000Z");
  });
  it("conserva incidencias de lunes a sábado para cualquier día de ejecución", () => {
    for (let day = 1; day <= 7; day++) {
      const now = new Date(`2026-11-0${day}T18:00:00Z`);
      const dates = [2, 3, 5, 10].map((n) => seedWorkday(n, now));
      expect(new Set(dates).size).toBe(4);
      for (const date of dates) {
        expect(new Date(`${date}T12:00:00Z`).getUTCDay()).not.toBe(0);
        expect(date < now.toISOString().slice(0, 10)).toBe(true);
      }
    }
  });
  it("repite cantidades tras reset sin acoplar las fases", () => {
    resetSeedRandom();
    const first = [seedRandom("inventory"), seedRandom("inventory")];
    resetSeedRandom();
    seedRandom("labor");
    expect([seedRandom("inventory"), seedRandom("inventory")]).toEqual(first);
  });
});
