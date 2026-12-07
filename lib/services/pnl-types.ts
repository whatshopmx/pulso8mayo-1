// P&L Fase 3.1 — Contrato de salida con procedencia por renglón.
//
// Este módulo NO tiene dependencias de runtime (ni `db`, ni servicios): es el
// contrato compartido entre `pnl-service` (servidor) y `pnl-branch-table`
// (cliente), para que la UI pueda importar los tipos sin arrastrar Drizzle al
// bundle del navegador.
//
// Regla de diseño (docs/plan-pnl-real.md §3): un P&L parcialmente real solo es
// seguro de mostrar si cada renglón declara de dónde salió. Un número inventado
// etiquetado es aceptable; sin etiquetar, no.

import type {
  CommissionAmountSource,
  CommissionReconciliationStatus,
} from "./commission-types";

/**
 * Procedencia de un renglón del P&L.
 *
 * - `MEASURED`       — calculado con los datos capturados del cliente.
 * - `DERIVED`        — calculado con datos del cliente pero por una vía
 *                      indirecta o sesgada (p. ej. food cost desde compras en
 *                      lugar de consumo, o nómina desde plantilla contratada en
 *                      lugar de asistencia real).
 * - `ESTIMATED`      — dato del cliente multiplicado por un parámetro que él
 *                      configuró pero que el sistema no midió (la tarifa de
 *                      comisión por canal). Es más débil que `DERIVED` —el
 *                      insumo clave no se observó en ningún lado— y más fuerte
 *                      que `SECTOR_DEFAULT`, porque la tasa es la suya y no una
 *                      constante de la industria.
 * - `SECTOR_DEFAULT` — constante sectorial aplicada sobre ventas. NO son datos
 *                      del cliente. Siempre debe ir marcado en la UI.
 * - `NO_DATA`        — no hay insumos para calcularlo. La UI muestra guion,
 *                      **nunca cero** (un cero se lee como "no gastamos nada").
 */
export type LineSource = "MEASURED" | "DERIVED" | "ESTIMATED" | "SECTOR_DEFAULT" | "NO_DATA";

/** Orden de confianza, de mejor a peor. Se usa para calcular `weakestLine`. */
const SOURCE_RANK: Record<LineSource, number> = {
  MEASURED: 0,
  DERIVED: 1,
  ESTIMATED: 2,
  SECTOR_DEFAULT: 3,
  NO_DATA: 4,
};

/** Devuelve la procedencia menos confiable del conjunto. */
export function weakestOf(...sources: LineSource[]): LineSource {
  return sources.reduce(
    (worst, s) => (SOURCE_RANK[s] > SOURCE_RANK[worst] ? s : worst),
    "MEASURED" as LineSource,
  );
}

/** `true` si el renglón se puede presentar como un número firme. */
export function isFirm(source: LineSource): boolean {
  return source === "MEASURED";
}

export interface PnLLine {
  cents: number;
  /**
   * Porcentaje sobre ventas netas.
   *
   * `null` cuando no hay ventas en el período (o el renglón es `NO_DATA`):
   * un 0% con ventas en cero es tan falso como el 28.5% que este plan corrige.
   * La UI debe renderizar `null` como guion.
   */
  percentOfSales: number | null;
  source: LineSource;
  /** Cobertura de ESTE renglón, no global (0-100). */
  coveragePercent: number;
  /** Explicación en español del método: "12 de 14 turnos capturados". */
  note: string;
  /** FIN-06.a: procedencia del importe de comisión separada de la conciliación. */
  amountSource?: CommissionAmountSource;
  /** FIN-06.a: estado de conciliación separado de la procedencia. */
  reconciliationStatus?: CommissionReconciliationStatus;
  amountSourceLabel?: string;
  reconciliationStatusLabel?: string;
  documentedZero?: boolean;
  reportedCents?: number;
  reconciledCents?: number;
  estimatedCents?: number;
  discrepancyCents?: number;
}

export interface BranchPnL {
  branchId: string;
  branchName: string;
  sales: PnLLine;
  foodCost: PnLLine;
  /** Merma, separada del food cost (decisión P2 del plan). */
  waste: PnLLine;
  labor: PnLLine;
  operatingExpenses: PnLLine;
  /**
   * Órdenes de servicio cerradas/facturadas (`destination = 'SERVICE_ORDER'`)
   * del período, valorizadas en neto (subtotal CFDI sin IVA, fallback total)
   * y excluyendo cualquier factura respaldada por un gasto operativo para
   * evitar doble conteo.
   *
   * Opcional para compatibilidad con `pnl_snapshots` congelados previamente.
   */
  serviceOrders?: PnLLine;
  /**
   * Salidas de caja chica del período (A4.2 / F7).
   *
   * Renglón propio y **no** filas duplicadas en `operating_expenses`: meterlas
   * a la tabla de gastos las metería también a la cola de autorización, que es
   * exactamente lo que la caja chica existe para evitar. Se agrega desde
   * `petty_cash_transactions` por sucursal y período.
   *
   * Hasta A4.2 ningún archivo del repo fuera de su propio servicio leía esa
   * tabla, así que la utilidad operativa venía sobreestimada exactamente en el
   * monto de la caja chica sin que ninguna pantalla lo advirtiera. En un QSR es
   * el hielo, el gas de emergencia, el plomero y el taxi del insumo que faltó:
   * en 15 sucursales deja de ser menudencia.
   *
   * Opcional por el mismo motivo que `commissions`: los `pnl_snapshots`
   * congelados antes de esta fase no tienen el renglón, y escribirles un cero
   * afirmaría que ese período no tuvo caja chica.
   */
  pettyCash?: PnLLine;
  /**
   * Comisiones de canal (Fase 4): TPV y agregadores.
   *
   * Opcional en el tipo, no por descuido: `pnl_snapshots.lines` guarda un
   * `BranchPnL` serializado, y los snapshots congelados antes de esta fase no
   * tienen el renglón. Marcarlo obligatorio haría que releer el histórico
   * mintiera sobre lo que ese período sabía de sí mismo.
   */
  commissions?: PnLLine;
  /** Desglose del renglón anterior. Ausente en snapshots anteriores a Fase 4. */
  commissionsByChannel?: CommissionBreakdownItem[];
  operatingProfit: PnLLine;
  /**
   * El renglón más débil del P&L. Si no es `MEASURED`, el margen operativo
   * NO es confiable y la UI debe marcarlo como aproximado.
   */
  weakestLine: LineSource;
  /**
   * Base sobre la que se calcularon los porcentajes (A3.2).
   *
   * Opcional por la misma razón que `commissions`: los `pnl_snapshots`
   * congelados antes de A3.2 se calcularon sobre la venta CON IVA y no lo
   * sabían. Marcarlo obligatorio haría que releer el histórico afirmara una
   * base que ese período nunca usó. Cuando falta, la pantalla debe leerlo como
   * "base bruta, anterior al cambio" y no como "no aplica".
   */
  salesBase?: {
    kind: "NET_MEASURED" | "NET_DERIVED" | "GROSS_DECLARED";
    baseCents: number;
    grossCents: number;
    taxCents: number;
    cutsWithTax: number;
    cutsCount: number;
    note: string;
  };
  /**
   * Carga patronal (IMSS/Infonavit/provisiones + ISN) aplicada al renglón `labor`
   * cuando el inquilino configuró el factor en `tenant_operating_config`.
   * Opcional para compatibilidad con `pnl_snapshots` congelados previamente.
   */
  laborBurden?: {
    grossCents: number;
    burdenCents: number;
    factorPercent: number | null;
    stateTaxPercent: number | null;
    totalPercent: number | null;
    applied: boolean;
    note: string;
  };
}

/**
 * Gastos corporativos (sin sucursal asignada, `branch_id IS NULL`) del período.
 * Solo se incluyen en la vista consolidada de grupo; nunca se atribuyen a una
 * sucursal individual.
 */
export interface CorporatePnLOverhead {
  operatingExpensesCents: number;
  expenseCount: number;
  note: string;
}

/** Una línea del desglose de comisiones por canal, para el tooltip de la tabla. */
export interface CommissionBreakdownItem {
  /** Llave del canal (`tpv`, `rappi`, …). La etiqueta la resuelve `commission-types`. */
  channel: string;
  cents: number;
  /** Tarifa aplicada en bps, o `null` si el rango abarcó varias vigencias. */
  rateBps: number | null;
  /** `true` si el importe salió de una comisión confirmada/conciliada y no de una tarifa. */
  measured: boolean;
  /** FIN-06.a: procedencia y estado de conciliación separados y coherentes con API. */
  amountSource?: CommissionAmountSource;
  reconciliationStatus?: CommissionReconciliationStatus;
  amountSourceLabel?: string;
  reconciliationStatusLabel?: string;
  documentedZero?: boolean;
  reportedCents?: number;
  reconciledCents?: number;
  estimatedCents?: number;
  discrepancyCents?: number;
}

/**
 * FIN-06.a: traduce el estado de comisiones de una sucursal al `LineSource` del P&L
 * sin marcar como `MEASURED` (firme) un importe únicamente reportado o discrepante.
 */
export function pnlLineSourceForCommission(
  commission:
    | {
        source: "MEASURED" | "ESTIMATED" | "NO_DATA";
        reconciliationStatus: CommissionReconciliationStatus;
        documentedZero: boolean;
        uncoveredSalesCents?: number;
        coveragePercent?: number;
      }
    | undefined,
): LineSource {
  if (!commission || commission.source === "NO_DATA") return "NO_DATA";
  if (commission.source === "ESTIMATED") return "ESTIMATED";
  if (
    (commission.uncoveredSalesCents ?? 0) > 0 ||
    (typeof commission.coveragePercent === "number" && commission.coveragePercent < 100)
  ) {
    return "DERIVED";
  }
  if (
    commission.reconciliationStatus === "CONFIRMED" ||
    (commission.documentedZero && commission.reconciliationStatus === "NOT_APPLICABLE")
  ) {
    return "MEASURED";
  }
  return "DERIVED";
}

/** Constantes sectoriales HORECA. Solo se usan como último recurso, etiquetadas. */
export const SECTOR_FOOD_COST_PERCENT = 28.5;
export const SECTOR_LABOR_COST_PERCENT = 26.2;

/** Construye un renglón `NO_DATA` consistente. */
export function noDataLine(note: string): PnLLine {
  return { cents: 0, percentOfSales: null, source: "NO_DATA", coveragePercent: 0, note };
}

/** Construye un renglón calculando el % sobre ventas (null si no hay ventas). */
export function line(
  cents: number,
  totalSalesCents: number,
  source: LineSource,
  coveragePercent: number,
  note: string,
): PnLLine {
  return {
    cents,
    percentOfSales:
      totalSalesCents > 0 ? Number(((cents / totalSalesCents) * 100).toFixed(1)) : null,
    source,
    coveragePercent: Math.max(0, Math.min(100, Math.round(coveragePercent))),
    note,
  };
}
