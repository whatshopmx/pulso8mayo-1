import { describe, expect, it } from "vitest";
import {
  DEFAULT_CYCLIC_COUNT_CONFIG,
  computeConsumptionCostCents,
  isCadenceDueOnDate,
  isCadenceScheduledOnDate,
  planCyclicCounts,
  resolveCadencePeriod,
  type CyclicCountLookbackItem,
} from "@/lib/inventory/cyclic-count-planner";

// Calendario de referencia (UTC):
// lunes 2027-01-04, martes 05, miércoles 06, jueves 07, viernes 08, domingo 10,
// lunes 11; febrero 2027 empieza lunes 01 y termina domingo 28.
const MON = "2027-01-04";
const TUE = "2027-01-05";
const WED = "2027-01-06";
const THU = "2027-01-07";
const FRI = "2027-01-08";
const SUN = "2027-01-10";
const NEXT_MON = "2027-01-11";

function item(
  id: string,
  overrides: Partial<CyclicCountLookbackItem> = {},
): CyclicCountLookbackItem {
  return {
    id,
    name: id,
    consumedQuantity: 10,
    unitCostCents: 1_000,
    ...overrides,
  };
}

describe("INV-CTL-06: planificador puro de conteos cíclicos", () => {
  describe("calendario y catch-up de período", () => {
    it("expone los defaults operativos A diario, B lun/jue, C semanal", () => {
      expect(DEFAULT_CYCLIC_COUNT_CONFIG).toMatchObject({
        enabled: true,
        classACadence: "DAILY",
        classBCadence: "TWICE_WEEKLY",
        classCCadence: "WEEKLY",
        lookbackDays: 30,
        maxDailyCritical: 10,
      });
    });

    it("DAILY programa todos los días y su período es sólo ese día", () => {
      expect(resolveCadencePeriod("DAILY", TUE)).toEqual({
        cadence: "DAILY",
        periodStart: TUE,
        periodEnd: TUE,
        scheduledDate: TUE,
      });
      expect(isCadenceScheduledOnDate("DAILY", TUE)).toBe(true);
      expect(isCadenceScheduledOnDate("DAILY", SUN)).toBe(true);
    });

    it("TWICE_WEEKLY programa lunes y jueves con catch-up por bloque", () => {
      expect(isCadenceScheduledOnDate("TWICE_WEEKLY", MON)).toBe(true);
      expect(isCadenceScheduledOnDate("TWICE_WEEKLY", THU)).toBe(true);
      expect(isCadenceScheduledOnDate("TWICE_WEEKLY", TUE)).toBe(false);
      expect(isCadenceScheduledOnDate("TWICE_WEEKLY", WED)).toBe(false);
      expect(isCadenceScheduledOnDate("TWICE_WEEKLY", FRI)).toBe(false);

      expect(resolveCadencePeriod("TWICE_WEEKLY", TUE)).toEqual({
        cadence: "TWICE_WEEKLY",
        periodStart: MON,
        periodEnd: WED,
        scheduledDate: MON,
      });
      expect(resolveCadencePeriod("TWICE_WEEKLY", THU)).toEqual({
        cadence: "TWICE_WEEKLY",
        periodStart: THU,
        periodEnd: SUN,
        scheduledDate: THU,
      });
      expect(resolveCadencePeriod("TWICE_WEEKLY", FRI)).toEqual({
        cadence: "TWICE_WEEKLY",
        periodStart: THU,
        periodEnd: SUN,
        scheduledDate: THU,
      });

      // Bloque lun-mié cubierto por corrida del lunes; el jueves vuelve a deber.
      expect(isCadenceDueOnDate("TWICE_WEEKLY", TUE, [MON])).toBe(false);
      expect(isCadenceDueOnDate("TWICE_WEEKLY", THU, [MON])).toBe(true);
      // Bloque jue-dom cubierto por corrida del viernes (catch-up).
      expect(isCadenceDueOnDate("TWICE_WEEKLY", SUN, [FRI])).toBe(false);
      expect(isCadenceDueOnDate("TWICE_WEEKLY", NEXT_MON, [FRI])).toBe(true);
    });

    it("WEEKLY programa lunes con catch-up dentro de la semana ISO", () => {
      expect(isCadenceScheduledOnDate("WEEKLY", MON)).toBe(true);
      expect(isCadenceScheduledOnDate("WEEKLY", TUE)).toBe(false);
      expect(resolveCadencePeriod("WEEKLY", SUN)).toEqual({
        cadence: "WEEKLY",
        periodStart: MON,
        periodEnd: SUN,
        scheduledDate: MON,
      });
      expect(isCadenceDueOnDate("WEEKLY", TUE, [])).toBe(true);
      expect(isCadenceDueOnDate("WEEKLY", WED, [MON])).toBe(false);
      // Una corrida de la semana anterior no cubre la actual.
      expect(isCadenceDueOnDate("WEEKLY", MON, ["2027-01-03"])).toBe(true);
      expect(isCadenceDueOnDate("WEEKLY", NEXT_MON, [SUN])).toBe(true);
    });

    it("MONTHLY programa día 1 con catch-up dentro del mes calendario", () => {
      expect(isCadenceScheduledOnDate("MONTHLY", "2027-01-01")).toBe(true);
      expect(isCadenceScheduledOnDate("MONTHLY", "2027-01-02")).toBe(false);
      expect(resolveCadencePeriod("MONTHLY", TUE)).toEqual({
        cadence: "MONTHLY",
        periodStart: "2027-01-01",
        periodEnd: "2027-01-31",
        scheduledDate: "2027-01-01",
      });
      expect(resolveCadencePeriod("MONTHLY", "2027-02-15")).toEqual({
        cadence: "MONTHLY",
        periodStart: "2027-02-01",
        periodEnd: "2027-02-28",
        scheduledDate: "2027-02-01",
      });
      expect(isCadenceDueOnDate("MONTHLY", TUE, [])).toBe(true);
      expect(isCadenceDueOnDate("MONTHLY", TUE, ["2027-01-01"])).toBe(false);
      // Corrida del mes anterior no cubre el nuevo mes.
      expect(isCadenceDueOnDate("MONTHLY", "2027-02-01", ["2027-01-31"])).toBe(true);
    });

    it("OFF nunca programa y las corridas futuras no cubren el día evaluado", () => {
      expect(isCadenceScheduledOnDate("OFF", MON)).toBe(false);
      expect(isCadenceDueOnDate("OFF", MON, [])).toBe(false);
      // Una corrida posterior a businessDate no debe ocultar el conteo de hoy.
      expect(isCadenceDueOnDate("WEEKLY", MON, [FRI])).toBe(true);
    });

    it("acepta fechas de corrida como Date y rechaza fechas inválidas", () => {
      expect(
        isCadenceDueOnDate("DAILY", TUE, [new Date("2027-01-05T15:30:00Z")]),
      ).toBe(false);
      expect(() => resolveCadencePeriod("DAILY", "2027-02-30")).toThrow();
      expect(() => isCadenceScheduledOnDate("WEEKLY", "04-01-2027")).toThrow();
    });
  });

  describe("costo de consumo y clasificación ABC", () => {
    it("valoriza consumo × costo unitario en centavos con redondeo", () => {
      expect(computeConsumptionCostCents(12.5, 1_000)).toBe(12_500);
      expect(computeConsumptionCostCents(0.333, 1_000)).toBe(333);
      expect(computeConsumptionCostCents(1.555, 1_000)).toBe(1_555);
      expect(computeConsumptionCostCents(-5, 1_000)).toBe(0);
      expect(computeConsumptionCostCents(Number.NaN, 1_000)).toBe(0);
      expect(computeConsumptionCostCents(5, Number.NaN)).toBe(0);
    });

    it("clasifica por costo de consumo del lookback, no por costo unitario aislado", () => {
      const plan = planCyclicCounts({
        businessDate: MON,
        items: [
          // Caro pero sin consumo: no es crítico diario.
          item("caro-sin-consumo", { consumedQuantity: 0, unitCostCents: 5_000_000 }),
          // Barato pero de alto consumo valorizado.
          item("pollo", { consumedQuantity: 100, unitCostCents: 1_000 }),
          // Consumo medio.
          item("queso", { consumedQuantity: 100, unitCostCents: 400 }),
          item("aceite", { consumedQuantity: 100, unitCostCents: 300 }),
          // Consumo bajo: cola del almacén.
          item("cloro", { consumedQuantity: 100, unitCostCents: 100 }),
        ],
      });

      const byId = new Map(plan.items.map((i) => [i.itemId, i]));
      // Costos: pollo 100k (55.6% acumulado), queso 40k (77.8%), aceite 30k,
      // cloro 10k, caro 0. El costo unitario aislado no decide la clase.
      expect(byId.get("pollo")).toMatchObject({
        abcClass: "A_CRITICAL",
        consumptionCostCents: 100_000,
      });
      expect(byId.get("queso")).toMatchObject({ abcClass: "B_HIGH_TURN" });
      expect(byId.get("aceite")).toMatchObject({ abcClass: "C_GENERAL" });
      expect(byId.get("caro-sin-consumo")).toMatchObject({
        abcClass: "C_GENERAL",
        consumptionCostCents: 0,
        unitCostCents: 5_000_000,
      });
      expect(byId.get("cloro")).toMatchObject({ abcClass: "C_GENERAL" });
    });

    it("respeta maxDailyCritical de forma determinista por id", () => {
      const items = ["d", "b", "a", "c", "e"].map((id) =>
        item(id, { consumedQuantity: 10, unitCostCents: 1_000 }),
      );
      const first = planCyclicCounts({
        businessDate: MON,
        items,
        config: { maxDailyCritical: 2 },
      });
      const second = planCyclicCounts({
        businessDate: MON,
        items: [...items].reverse(),
        config: { maxDailyCritical: 2 },
      });

      const critical = first.items
        .filter((i) => i.abcClass === "A_CRITICAL")
        .map((i) => i.itemId)
        .sort();
      // Cinco ítems de igual costo: sólo los dos primeros por id son A.
      expect(critical).toEqual(["a", "b"]);
      expect(second).toEqual(first);
      expect(first.dueItemIds).toEqual(second.dueItemIds);
    });

    it("es determinista ante el mismo insumo en distinto orden", () => {
      const items = [
        item("uno", { consumedQuantity: 10, unitCostCents: 500 }),
        item("dos", { consumedQuantity: 30, unitCostCents: 100 }),
        item("tres", { consumedQuantity: 0, unitCostCents: 9_999 }),
      ];
      const a = planCyclicCounts({ businessDate: TUE, items });
      const b = planCyclicCounts({ businessDate: TUE, items: [...items].reverse() });
      expect(a).toEqual(b);
    });
  });

  describe("plan diario, razones y configuración", () => {
    const catalog = [
      item("a-item", { explicitClass: "A_CRITICAL", consumedQuantity: 100, unitCostCents: 100 }),
      item("b-item", { explicitClass: "B_HIGH_TURN", consumedQuantity: 50, unitCostCents: 100 }),
      item("c-item", { explicitClass: "C_GENERAL", consumedQuantity: 10, unitCostCents: 100 }),
    ];

    it("en lunes programa A, B y C como SCHEDULED", () => {
      const plan = planCyclicCounts({ businessDate: MON, items: catalog });
      const byId = new Map(plan.items.map((i) => [i.itemId, i]));
      expect(byId.get("a-item")).toMatchObject({ due: true, reason: "SCHEDULED" });
      expect(byId.get("b-item")).toMatchObject({ due: true, reason: "SCHEDULED" });
      expect(byId.get("c-item")).toMatchObject({ due: true, reason: "SCHEDULED" });
      expect(plan.dueItemIds.sort()).toEqual(["a-item", "b-item", "c-item"]);
    });

    it("en martes A es SCHEDULED y B/C son CATCH_UP; corrida del lunes los cubre", () => {
      const withoutRun = planCyclicCounts({ businessDate: TUE, items: catalog });
      const byId = new Map(withoutRun.items.map((i) => [i.itemId, i]));
      expect(byId.get("a-item")).toMatchObject({ due: true, reason: "SCHEDULED" });
      expect(byId.get("b-item")).toMatchObject({ due: true, reason: "CATCH_UP" });
      expect(byId.get("c-item")).toMatchObject({ due: true, reason: "CATCH_UP" });

      const withRun = planCyclicCounts({
        businessDate: TUE,
        items: catalog,
        existingRunDates: [MON],
      });
      const after = new Map(withRun.items.map((i) => [i.itemId, i]));
      expect(after.get("a-item")).toMatchObject({ due: true, reason: "SCHEDULED" });
      expect(after.get("b-item")).toMatchObject({ due: false, reason: "NOT_DUE" });
      expect(after.get("c-item")).toMatchObject({ due: false, reason: "NOT_DUE" });
      expect(withRun.dueItemIds).toEqual(["a-item"]);
    });

    it("en jueves B vuelve a estar programado aunque haya corrida del lunes", () => {
      const plan = planCyclicCounts({
        businessDate: THU,
        items: catalog,
        existingRunDates: [MON],
      });
      const byId = new Map(plan.items.map((i) => [i.itemId, i]));
      expect(byId.get("a-item")).toMatchObject({ due: true, reason: "SCHEDULED" });
      expect(byId.get("b-item")).toMatchObject({ due: true, reason: "SCHEDULED" });
      expect(byId.get("c-item")).toMatchObject({ due: false, reason: "NOT_DUE" });
    });

    it("cadencia OFF deja el ítem fuera con razón OFF", () => {
      const plan = planCyclicCounts({
        businessDate: MON,
        items: catalog,
        config: { classCCadence: "OFF" },
      });
      const c = plan.items.find((i) => i.itemId === "c-item")!;
      expect(c).toMatchObject({ cadence: "OFF", due: false, reason: "OFF" });
      expect(plan.dueItemIds).not.toContain("c-item");
    });

    it("configuración disabled deja todos los ítems en DISABLED sin debidos", () => {
      const plan = planCyclicCounts({
        businessDate: MON,
        items: catalog,
        existingRunDates: [MON],
        config: { enabled: false },
      });
      expect(plan.items).toHaveLength(3);
      for (const planned of plan.items) {
        expect(planned).toMatchObject({ due: false, reason: "DISABLED", cadence: "OFF" });
      }
      expect(plan.dueItems).toEqual([]);
      expect(plan.dueItemIds).toEqual([]);
    });

    it("configuración personalizada MONTHLY usa catch-up del mes y razón SCHEDULED el día 1", () => {
      const config = {
        classACadence: "MONTHLY" as const,
        classBCadence: "OFF" as const,
        classCCadence: "OFF" as const,
      };
      const midMonth = planCyclicCounts({ businessDate: TUE, items: catalog, config });
      expect(midMonth.items.find((i) => i.itemId === "a-item")).toMatchObject({
        due: true,
        reason: "CATCH_UP",
      });
      const firstDay = planCyclicCounts({
        businessDate: "2027-02-01",
        items: catalog,
        config,
      });
      expect(firstDay.items.find((i) => i.itemId === "a-item")).toMatchObject({
        due: true,
        reason: "SCHEDULED",
      });
      const covered = planCyclicCounts({
        businessDate: TUE,
        items: catalog,
        existingRunDates: ["2027-01-01"],
        config,
      });
      expect(covered.items.find((i) => i.itemId === "a-item")).toMatchObject({
        due: false,
        reason: "NOT_DUE",
      });
    });

    it("conserva sku y nombres en el plan y expone el catálogo completo", () => {
      const plan = planCyclicCounts({
        businessDate: MON,
        items: [item("x", { name: "Pollo", sku: "SKU-01" })],
      });
      expect(plan.businessDate).toBe(MON);
      expect(plan.items[0]).toMatchObject({ itemId: "x", name: "Pollo", sku: "SKU-01" });
      expect(plan.dueItems).toEqual(plan.items.filter((i) => i.due));
    });
  });
});
