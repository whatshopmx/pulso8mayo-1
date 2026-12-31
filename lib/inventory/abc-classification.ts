/**
 * Clasificación ABC de 3 niveles para conteos cíclicos en grupos QSR (3–15 sucursales).
 *
 * Evita la fatiga de contar todo el almacén cada semana (conteos "maquillados"):
 * - `A_CRITICAL` (Top 5–10 SKUs de mayor impacto en costo): conteo DIARIO al cierre (Gerente de turno).
 * - `B_HIGH_TURN` (Clase A/B de alto giro — hasta ~80% acumulado de costo): conteo SEMANAL (Gerente de sucursal).
 * - `C_GENERAL` (Resto del almacén: abarrotes lentos, químicos, suministros): conteo MENSUAL (Gerente + Auditoría).
 */

export type AbcCountClass = "A_CRITICAL" | "B_HIGH_TURN" | "C_GENERAL";
export type CountCadence = "DAILY" | "WEEKLY" | "MONTHLY";

export const MAX_DAILY_CRITICAL_SKUS = 10;

export const ABC_CADENCE_POLICY: Record<
  AbcCountClass,
  {
    cadence: CountCadence;
    label: string;
    responsibleRole: string;
  }
> = {
  A_CRITICAL: {
    cadence: "DAILY",
    label: "Críticos (Top 5–10)",
    responsibleRole: "Gerente de turno",
  },
  B_HIGH_TURN: {
    cadence: "WEEKLY",
    label: "Alto giro (Clase A/B)",
    responsibleRole: "Gerente de sucursal",
  },
  C_GENERAL: {
    cadence: "MONTHLY",
    label: "Inventario general (Clase C)",
    responsibleRole: "Gerente + Auditoría/Operaciones",
  },
};

export interface AbcClassifiableItem {
  id: string;
  name: string;
  /** Consumo/gasto valorizado del período en centavos (o costo unitario × consumo). */
  periodCostCents: number;
  /** Compatibilidad con la bandera 80/20 existente (`inventory_items.is_high_value`). */
  isHighValue?: boolean | null;
  /** Override explícito si operación fijó la clase manualmente. */
  explicitClass?: AbcCountClass | null;
}

export interface ClassifiedAbcItem<T extends AbcClassifiableItem = AbcClassifiableItem> {
  item: T;
  abcClass: AbcCountClass;
  cadence: CountCadence;
  cumulativeCostSharePct: number;
}

/**
 * Clasifica un catálogo de insumos en `A_CRITICAL` (Top N críticos diarios),
 * `B_HIGH_TURN` (hasta 80% del costo acumulado o `isHighValue=true`) y
 * `C_GENERAL` (resto del almacén).
 */
export function classifyInventoryAbc<T extends AbcClassifiableItem>(
  items: readonly T[],
  options: { maxDailyCritical?: number; highTurnCumulativePct?: number } = {},
): ClassifiedAbcItem<T>[] {
  const maxDaily = options.maxDailyCritical ?? MAX_DAILY_CRITICAL_SKUS;
  const highTurnCutoff = options.highTurnCumulativePct ?? 80;

  const sorted = [...items].sort((a, b) => b.periodCostCents - a.periodCostCents);
  const totalCost = sorted.reduce((acc, item) => acc + Math.max(0, item.periodCostCents), 0);

  let cumulative = 0;
  let dailyAssigned = 0;

  return sorted.map((item) => {
    const cost = Math.max(0, item.periodCostCents);
    cumulative += cost;
    const sharePct = totalCost > 0 ? Math.round((cumulative / totalCost) * 1000) / 10 : 0;

    let abcClass: AbcCountClass;
    if (item.explicitClass) {
      abcClass = item.explicitClass;
      if (abcClass === "A_CRITICAL") dailyAssigned++;
    } else if (cost > 0 && dailyAssigned < maxDaily && sharePct <= 60) {
      abcClass = "A_CRITICAL";
      dailyAssigned++;
    } else if (cost > 0 && (sharePct <= highTurnCutoff || item.isHighValue)) {
      abcClass = "B_HIGH_TURN";
    } else if (item.isHighValue) {
      abcClass = "B_HIGH_TURN";
    } else {
      abcClass = "C_GENERAL";
    }

    return {
      item,
      abcClass,
      cadence: ABC_CADENCE_POLICY[abcClass].cadence,
      cumulativeCostSharePct: sharePct,
    };
  });
}

/**
 * Filtra los SKUs que deben contarse según la cadencia operativa:
 * - `DAILY`: sólo `A_CRITICAL`
 * - `WEEKLY`: `A_CRITICAL` + `B_HIGH_TURN`
 * - `MONTHLY`: todo el almacén (`A_CRITICAL` + `B_HIGH_TURN` + `C_GENERAL`)
 */
export function filterItemsForCountCadence<T extends AbcClassifiableItem>(
  classified: readonly ClassifiedAbcItem<T>[],
  cadence: CountCadence,
): ClassifiedAbcItem<T>[] {
  if (cadence === "MONTHLY") return [...classified];
  if (cadence === "WEEKLY") {
    return classified.filter((c) => c.abcClass === "A_CRITICAL" || c.abcClass === "B_HIGH_TURN");
  }
  return classified.filter((c) => c.abcClass === "A_CRITICAL");
}
