/**
 * INV-CTL-06 — Planificador puro de conteos cíclicos ABC.
 *
 * Sin acceso a base de datos ni reloj implícito: recibe la fecha de negocio,
 * los insumos con su consumo valorizado del lookback y las fechas de corridas
 * existentes de la sucursal. Misma entrada ⇒ mismo plan.
 *
 * Calendario determinista (fechas `YYYY-MM-DD`, aritmética UTC):
 * - `DAILY`: todos los días.
 * - `TWICE_WEEKLY`: lunes y jueves (ISO). Catch-up por bloque lunes-miércoles
 *   y jueves-domingo.
 * - `WEEKLY`: lunes fijo. Catch-up durante toda la semana ISO si la sucursal
 *   aún no tiene corrida en esa semana.
 * - `MONTHLY`: día 1 fijo. Catch-up durante todo el mes si la sucursal aún no
 *   tiene corrida en ese mes.
 * - `OFF`: nunca.
 *
 * Una corrida de la sucursal dentro del período cubre la cadencia de ese
 * período (una sola corrida diaria agrupa todos los SKU debidos).
 */
import {
  classifyInventoryAbc,
  type AbcCountClass,
} from "./abc-classification";

export const CYCLIC_COUNT_CADENCES = [
  "DAILY",
  "TWICE_WEEKLY",
  "WEEKLY",
  "MONTHLY",
  "OFF",
] as const;

export type CyclicCadence = (typeof CYCLIC_COUNT_CADENCES)[number];

export const CYCLIC_COUNT_CADENCE_SET: ReadonlySet<string> = new Set(CYCLIC_COUNT_CADENCES);

export interface CyclicCountPlannerConfig {
  enabled: boolean;
  classACadence: CyclicCadence;
  classBCadence: CyclicCadence;
  classCCadence: CyclicCadence;
  lookbackDays: number;
  maxDailyCritical: number;
}

export const DEFAULT_CYCLIC_COUNT_CONFIG: Readonly<CyclicCountPlannerConfig> = Object.freeze({
  enabled: true,
  classACadence: "DAILY",
  classBCadence: "TWICE_WEEKLY",
  classCCadence: "WEEKLY",
  lookbackDays: 30,
  maxDailyCritical: 10,
});

export interface CyclicCountLookbackItem {
  id: string;
  name: string;
  sku?: string | null;
  /** Consumo total del lookback en unidades base (magnitud positiva). */
  consumedQuantity: number;
  /** Costo unitario en centavos (misma unidad que el consumo). */
  unitCostCents: number;
  isHighValue?: boolean | null;
  explicitClass?: AbcCountClass | null;
}

export type CyclicCountDueReason =
  | "SCHEDULED"
  | "CATCH_UP"
  | "NOT_DUE"
  | "OFF"
  | "DISABLED";

export interface CyclicCountPlannedItem {
  itemId: string;
  name: string;
  sku: string | null;
  abcClass: AbcCountClass;
  cadence: CyclicCadence;
  due: boolean;
  reason: CyclicCountDueReason;
  consumedQuantity: number;
  unitCostCents: number;
  consumptionCostCents: number;
  cumulativeCostSharePct: number;
}

export interface CyclicCountPlan {
  businessDate: string;
  config: CyclicCountPlannerConfig;
  items: CyclicCountPlannedItem[];
  dueItems: CyclicCountPlannedItem[];
  dueItemIds: string[];
}

export interface CadencePeriod {
  cadence: Exclude<CyclicCadence, "OFF">;
  periodStart: string;
  periodEnd: string;
  scheduledDate: string;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIsoDate(date: string): Date {
  const match = ISO_DATE_RE.exec(date);
  if (!match) throw new Error(`Fecha inválida (esperado YYYY-MM-DD): ${date}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`Fecha inválida (esperado YYYY-MM-DD): ${date}`);
  }
  return parsed;
}

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const d = parseIsoDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return formatIsoDate(d);
}

/** 1 = lunes … 7 = domingo. */
function isoWeekday(date: string): number {
  const weekday = parseIsoDate(date).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

function weekStart(date: string): string {
  return addDays(date, -(isoWeekday(date) - 1));
}

function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function monthEnd(date: string): string {
  const start = parseIsoDate(monthStart(date));
  const nextMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return addDays(formatIsoDate(nextMonth), -1);
}

/**
 * Período de calendario al que pertenece `businessDate` para una cadencia.
 * El inicio del período es el día programado (ancla); los días posteriores del
 * período son ventana de catch-up.
 */
export function resolveCadencePeriod(
  cadence: Exclude<CyclicCadence, "OFF">,
  businessDate: string,
): CadencePeriod {
  parseIsoDate(businessDate);

  if (cadence === "DAILY") {
    return {
      cadence,
      periodStart: businessDate,
      periodEnd: businessDate,
      scheduledDate: businessDate,
    };
  }

  if (cadence === "TWICE_WEEKLY") {
    const monday = weekStart(businessDate);
    const weekday = isoWeekday(businessDate);
    if (weekday <= 3) {
      return {
        cadence,
        periodStart: monday,
        periodEnd: addDays(monday, 2),
        scheduledDate: monday,
      };
    }
    const thursday = addDays(monday, 3);
    return {
      cadence,
      periodStart: thursday,
      periodEnd: addDays(monday, 6),
      scheduledDate: thursday,
    };
  }

  if (cadence === "WEEKLY") {
    const monday = weekStart(businessDate);
    return {
      cadence,
      periodStart: monday,
      periodEnd: addDays(monday, 6),
      scheduledDate: monday,
    };
  }

  return {
    cadence: "MONTHLY",
    periodStart: monthStart(businessDate),
    periodEnd: monthEnd(businessDate),
    scheduledDate: monthStart(businessDate),
  };
}

/** ¿El día exacto es uno de los días programados por la cadencia? */
export function isCadenceScheduledOnDate(
  cadence: CyclicCadence,
  businessDate: string,
): boolean {
  if (cadence === "OFF") return false;
  parseIsoDate(businessDate);
  if (cadence === "DAILY") return true;
  if (cadence === "TWICE_WEEKLY") {
    const weekday = isoWeekday(businessDate);
    return weekday === 1 || weekday === 4;
  }
  if (cadence === "WEEKLY") return isoWeekday(businessDate) === 1;
  return parseIsoDate(businessDate).getUTCDate() === 1;
}

function normalizeRunDate(value: string | Date): string {
  if (value instanceof Date) return formatIsoDate(value);
  return String(value).slice(0, 10);
}

/**
 * ¿La cadencia debe incluirse en el conteo de `businessDate`?
 * `existingRunDates` son las fechas de negocio con corrida previa de la
 * sucursal (una corrida satisface la cadencia de su período).
 */
export function isCadenceDueOnDate(
  cadence: CyclicCadence,
  businessDate: string,
  existingRunDates: readonly (string | Date)[] = [],
): boolean {
  if (cadence === "OFF") return false;
  const period = resolveCadencePeriod(cadence, businessDate);
  const covered = existingRunDates.some((raw) => {
    const runDate = normalizeRunDate(raw);
    return (
      runDate >= period.periodStart &&
      runDate <= period.periodEnd &&
      runDate <= businessDate
    );
  });
  return !covered;
}

export function computeConsumptionCostCents(
  consumedQuantity: number,
  unitCostCents: number,
): number {
  const qty = Number.isFinite(consumedQuantity) ? Math.max(0, consumedQuantity) : 0;
  const unit = Number.isFinite(unitCostCents) ? Math.max(0, unitCostCents) : 0;
  return Math.round(qty * unit);
}

function cadenceForClass(
  config: CyclicCountPlannerConfig,
  abcClass: AbcCountClass,
): CyclicCadence {
  if (abcClass === "A_CRITICAL") return config.classACadence;
  if (abcClass === "B_HIGH_TURN") return config.classBCadence;
  return config.classCCadence;
}

/**
 * Calcula el plan de conteo cíclico para una sucursal y fecha de negocio.
 *
 * La clasificación ABC usa el costo de consumo del lookback
 * (`consumo × costo unitario`), no el costo unitario aislado. El tope
 * `maxDailyCritical` limita cuántos SKU reciben `A_CRITICAL` sin override.
 */
export function planCyclicCounts(params: {
  businessDate: string;
  items: readonly CyclicCountLookbackItem[];
  existingRunDates?: readonly (string | Date)[];
  config?: Partial<CyclicCountPlannerConfig> | null;
}): CyclicCountPlan {
  const config: CyclicCountPlannerConfig = {
    ...DEFAULT_CYCLIC_COUNT_CONFIG,
    ...(params.config ?? {}),
  };
  parseIsoDate(params.businessDate);
  const existingRunDates = params.existingRunDates ?? [];

  const prepared = params.items
    .map((item) => {
      const consumedQuantity =
        Number.isFinite(item.consumedQuantity) && item.consumedQuantity > 0
          ? item.consumedQuantity
          : 0;
      const unitCostCents =
        Number.isFinite(item.unitCostCents) && item.unitCostCents > 0
          ? item.unitCostCents
          : 0;
      return {
        item,
        consumedQuantity,
        unitCostCents,
        periodCostCents: computeConsumptionCostCents(consumedQuantity, unitCostCents),
      };
    })
    // Desempate estable por id para que el tope de críticos sea determinista.
    .sort(
      (a, b) =>
        b.periodCostCents - a.periodCostCents || a.item.id.localeCompare(b.item.id),
    );

  const classified = classifyInventoryAbc(
    prepared.map((entry) => ({
      id: entry.item.id,
      name: entry.item.name,
      periodCostCents: entry.periodCostCents,
      isHighValue: entry.item.isHighValue ?? false,
      explicitClass: entry.item.explicitClass ?? null,
    })),
    { maxDailyCritical: config.maxDailyCritical },
  );

  const preparedByItemId = new Map(prepared.map((entry) => [entry.item.id, entry]));
  const items: CyclicCountPlannedItem[] = classified.map((entry) => {
    const source = preparedByItemId.get(entry.item.id)!;
    const cadence = config.enabled ? cadenceForClass(config, entry.abcClass) : "OFF";

    let due = false;
    let reason: CyclicCountDueReason;
    if (!config.enabled) {
      reason = "DISABLED";
    } else if (cadence === "OFF") {
      reason = "OFF";
    } else if (isCadenceDueOnDate(cadence, params.businessDate, existingRunDates)) {
      due = true;
      reason = isCadenceScheduledOnDate(cadence, params.businessDate)
        ? "SCHEDULED"
        : "CATCH_UP";
    } else {
      reason = "NOT_DUE";
    }

    return {
      itemId: source.item.id,
      name: source.item.name,
      sku: source.item.sku ?? null,
      abcClass: entry.abcClass,
      cadence,
      due,
      reason,
      consumedQuantity: source.consumedQuantity,
      unitCostCents: source.unitCostCents,
      consumptionCostCents: source.periodCostCents,
      cumulativeCostSharePct: entry.cumulativeCostSharePct,
    };
  });

  const dueItems = items.filter((item) => item.due);
  return {
    businessDate: params.businessDate,
    config,
    items,
    dueItems,
    dueItemIds: dueItems.map((item) => item.itemId),
  };
}
