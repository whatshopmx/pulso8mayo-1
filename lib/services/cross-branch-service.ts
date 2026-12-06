/**
 * Cross-Branch Aggregation Service
 *
 * Queries that aggregate data across all branches of a tenant for the
 * executive dashboard ("single pane of glass").
 *
 * Each public method is wrapped with unstable_cache (5 min TTL) so the
 * executive dashboard doesn't hammer the DB on every refresh.
 *
 * **C22 — dos reglas que este servicio aplica y antes no aplicaba.**
 *
 * 1. *Alcance del actor*. Las agregaciones de grupo se piden con `companyId` y
 *    nada más, así que cualquier sesión con empresa leía todas las sucursales
 *    de esa empresa: un gerente veía ventas, food cost y nómina de sucursales
 *    que no son suyas. Cuando el llamador pasa `ctx`, la lista de sucursales
 *    pasa por `branchVisibilityFilter` (`lib/rbac/branch-visibility.ts`) antes
 *    de agregar. Sin `ctx` el comportamiento es el de siempre, y lo conservan
 *    a propósito los trabajos programados (Inngest) y los motores de
 *    inteligencia, donde el número del grupo es justo lo que se quiere calcular.
 * 2. *Separación de redes*. `tenantType` decide si el consolidado se mide como
 *    una sola red o como dos —red propia y red de franquicias—, según
 *    `segmentaRed` (`lib/company/tenant-network-policy.ts`). Los promedios de
 *    grupo no cambian; lo que se añade es medirlos y comparar dentro de cada
 *    red, y que cada hallazgo diga a qué red pertenece.
 *
 * La caché lleva el alcance en la clave. Una clave por empresa con dos alcances
 * distintos serviría el ranking de un gerente al dueño: por eso la huella del
 * conjunto visible forma parte de la clave, y no sólo el `companyId`.
 */

import { db } from "@/lib/db";
import {
  branches,
  workflowInstances,
  workflowAssignments,
  incidents,
  inventoryWaste,
  shiftSessions,
  employeeDocuments,
  dailySalesCuts,
  temperatureLogs,
} from "@/lib/db/schema";
import { eq, and, gte, lte, sql, inArray } from "drizzle-orm";
import { isStoreBranch } from "@/lib/db/schema/core";
import { unstable_cache } from "next/cache";
import { subDays, startOfDay, endOfDay } from "date-fns";
import type { AccessContext } from "@/lib/rbac/abac";
import { branchVisibilityFilter } from "@/lib/rbac/branch-visibility";
import {
  segmentaRed,
  idsDeSegmento,
  veredictoDeRed,
  ETIQUETA_RED,
  type AlcanceRed,
  type TipoEmpresa,
  type TipoRed,
} from "@/lib/company/tenant-network-policy";
import { getTenantOperatingConfig, getFinancialTargets } from "@/lib/services/tenant-config-service";
import { getVatRatePercent, resolveSalesBase } from "@/lib/services/sales-base";
import type { SalesBase } from "@/lib/services/sales-base";
import { getLaborBurden } from "@/lib/services/labor-burden";
import { getFoodCostByBranch } from "@/lib/services/food-cost-service";
import { getLaborCostByBranch } from "@/lib/services/labor-cost-service";
import {
  calcularCostoPorcentual,
  foodSourceToLineSource,
  laborSourceToLineSource,
} from "@/lib/services/branch-cost-metrics";
import { cierreDelPeriodo } from "@/lib/company/period-close";
import type { LineSource } from "@/lib/services/pnl-types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BranchComplianceSnapshot {
  branchId: string;
  branchName: string;
  avgScore: number;
  totalWorkflows: number;
  completedWorkflows: number;
  overdueWorkflows: number;
  completionRate: number; // 0-100
}

export interface BranchMermaSnapshot {
  branchId: string;
  branchName: string;
  totalLossCents: number;
  wasteCount: number;
  wasteByReason: Record<string, number>; // reason → totalLossCents
}

export interface BranchIncidentesSnapshot {
  branchId: string;
  branchName: string;
  activeIncidents: number;
  criticalCount: number;
  warningCount: number;
  fatalCount: number;
}

export interface BranchLaborSnapshot {
  branchId: string;
  branchName: string;
  totalSessions: number;
  avgLateMinutes: number;
  totalOvertimeMinutes: number;
  absenceCount: number; // NO_SHOW + CANCELLED
  avgWorkMinutes: number;
  activeEmployees: number; // distinct userIds
}

// --- Benchmarking types ---

export interface MetricRankingEntry {
  branchId: string;
  branchName: string;
  value: number;
}

export interface MetricRanking {
  label: string;
  unit: string;
  higherIsBetter: boolean;
  rankings: MetricRankingEntry[];
}

export interface PracticeInsight {
  branchId: string;
  branchName: string;
  type: "best" | "worst";
  summary: string;
  factors: string[];
}

export interface BenchmarkingData {
  metrics: MetricRanking[];
  bestPractices: PracticeInsight | null;
  worstPractices: PracticeInsight | null;
  qsrSummary?: {
    networkAveragePrimeCost: number | null;
    networkAverageFoodCost: number | null;
    networkAverageLaborCost: number | null;
    branches: {
      branchId: string;
      branchName: string;
      primeCostPercent: number | null;
      foodCostPercent: number | null;
      laborCostPercent: number | null;
    }[];
  };
}

// --- Tipos QSR: Prime Cost, Scorecards y Detección de Inconsistencias ---

/**
 * Calidad de un indicador de la Liga. Son tres estados distintos a propósito
 * (H06): `MEASURED` se calculó con datos del cliente, `ESTIMATED` se derivó de
 * ellos (base estimada, proxy de compras, factor de carga capturado) y
 * `MISSING` no tiene insumos. Un dato ausente **no** es cero ni un promedio
 * sectorial: la pantalla muestra ausencia.
 */
export type MetricQuality = "MEASURED" | "ESTIMATED" | "MISSING";

/** Traduce la procedencia del P&L al vocabulario de calidad de la Liga. */
export function lineSourceToQuality(source: LineSource): MetricQuality {
  if (source === "MEASURED") return "MEASURED";
  if (source === "NO_DATA") return "MISSING";
  return "ESTIMATED";
}

export interface BranchQSRScore {
  branchId: string;
  branchName: string;
  salesTotalCents: number;
  /** Centavos medidos; `0` cuando la fuente es `NO_DATA`. La calidad lo distingue. */
  foodCostCents: number;
  laborCostCents: number;
  /** `null` cuando no hay insumo o base. Nunca un porcentaje sectorial inventado. */
  foodCostPercent: number | null; // ej. 31.5%
  laborCostPercent: number | null; // ej. 24.2%
  primeCostPercent: number | null; // ej. 55.7% (Food + Labor)
  /** `null` cuando falta food o labor: sin dato no hay semáforo. */
  primeCostStatus: "HEALTHY" | "WATCH" | "CRITICAL" | null; // <target HEALTHY, ≤warn WATCH, >warn CRITICAL
  /** `null` si no hubo registros de temperatura: no es 100% por defecto. */
  nom251ComplianceRate: number | null; // 0-100%
  /** `null` si no hubo cortes de caja: no es 100% por defecto. */
  cashReconciliationRate: number | null; // 0-100%
  /** 0-100 ponderando **sólo** los indicadores disponibles; `null` si no hay ninguno. */
  compositeScore: number | null;
  rank: number;
  /** Resumen de la calidad: `MISSING` si no se midió nada, `ESTIMATED` si algo es derivado. */
  dataQuality: MetricQuality;
  /**
   * De dónde sale cada número, para que la pantalla pueda nombrar la ausencia
   * renglón por renglón en vez de esconderla bajo un único distintivo.
   */
  quality: {
    sales: MetricQuality;
    foodCost: MetricQuality;
    laborCost: MetricQuality;
    nom251: MetricQuality;
    cashReconciliation: MetricQuality;
  };
  /**
   * C29 — la base neta sobre la que se dividieron food/labor (A3.2). Sin IVA
   * capturado y sin tasa configurada, la base es la venta con IVA.
   */
  salesBaseCents?: number;
  salesBaseKind?: SalesBase["kind"];
  /** C29 — procedencia de cada renglón, con el vocabulario del P&L. */
  foodCostSource?: LineSource;
  laborCostSource?: LineSource;
  /** C29 — explicación de la base y de la carga patronal usadas. */
  costNote?: string;
}

export interface NetworkAnomalyFinding {
  id: string;
  type: "FOOD_COST_DISCREPANCY" | "LABOR_OVERRUN" | "PRIME_COST_LEAK" | "CASH_VARIANCE_OUTLIER";
  severity: "critical" | "warning" | "info";
  title: string;
  narrative: string;
  affectedBranchId: string;
  affectedBranchName: string;
  benchmarkBranchName?: string;
  variancePoints: number; // puntos porcentuales de desvío
  estimatedImpactMxn: number;
  suggestedAction: string;
  /**
   * C22 — la red a la que pertenece el hallazgo. Está cuando la red está
   * segmentada: un desvío contra las hermanas de otra red no significa lo
   * mismo que uno dentro de la propia.
   */
  red?: TipoRed;
}

/**
 * Promedios de una red. `null` cuando ninguna sucursal de la red tiene ese
 * indicador: un promedio sin observaciones no es cero.
 */
export interface PromediosRed {
  primeCost: number | null;
  foodCost: number | null;
  laborCost: number | null;
}

/** Una red del grupo: qué sucursales la forman y cómo se midieron. */
export interface SegmentoRedMedido {
  tipo: TipoRed;
  etiqueta: string;
  /** Ids de las sucursales del segmento, en el orden de la política. */
  branchIds: string[];
  sucursales: number;
  promedios: PromediosRed;
  podiumTop3: BranchQSRScore[];
  /** Hallazgos calculados **dentro** del segmento. */
  anomalias: NetworkAnomalyFinding[];
}

/** Lo que la política de tipo de empresa decidió para este grupo. */
export interface RedAgrupada {
  tipoEmpresa: TipoEmpresa;
  segmentada: boolean;
  /** Texto para la pantalla: por qué hay una red o dos. */
  veredicto: ReturnType<typeof veredictoDeRed>;
  segmentos: SegmentoRedMedido[];
  /** Capturas inconsistentes que la política dejó a la vista. */
  contradicciones: string[];
}

/**
 * Cuánto de la red ve quien pidió el ranking. `completa: false` significa que
 * las cifras son de un subconjunto y la pantalla tiene que decirlo: el
 * consolidado de un gerente no es el consolidado del grupo.
 */
export interface AlcanceDelActor {
  completa: boolean;
  visibles: number;
  total: number;
  /** Por qué no ve la red completa, o `null` si la ve. */
  motivo: string | null;
}

export interface BranchQSRRankingResult {
  periodDays: number;
  branches: BranchQSRScore[];
  podiumTop3: BranchQSRScore[];
  /** `null` si ninguna sucursal del alcance tiene el indicador. */
  networkAveragePrimeCost: number | null;
  networkAverageFoodCost: number | null;
  networkAverageLaborCost: number | null;
  /** C29 — umbrales de prime cost del inquilino con que se pintó el semáforo. */
  primeCostTargetPercent?: number;
  primeCostWarnPercent?: number;
  anomalies: NetworkAnomalyFinding[];
  /** C22 — comparación por redes y alcance de quien pidió los datos. */
  red?: RedAgrupada;
  alcance?: AlcanceDelActor;
}

// ---------------------------------------------------------------------------
// Practice inference helper (heuristic)
// ---------------------------------------------------------------------------

async function inferPractices(
  branchId: string,
  branchName: string,
  type: "best" | "worst",
  completionMap: Map<string, number>,
  rejectMap: Map<string, number>,
  lateMap: Map<string, number>,
  absenceMap: Map<string, number>,
): Promise<PracticeInsight> {
  const factors: string[] = [];
  const completion = completionMap.get(branchId) ?? 0;
  const rejects = rejectMap.get(branchId) ?? 0;
  const late = lateMap.get(branchId) ?? 0;
  const absences = absenceMap.get(branchId) ?? 0;

  if (type === "best") {
    if (completion >= 90) {
      factors.push(`${Math.round(completion)}% de workflows completados a tiempo`);
    }
    if (rejects === 0) {
      factors.push("Cero rechazos de recepción por calidad/daño");
    }
    if (late < 5) {
      factors.push(`Solo ${Math.round(late)} min de retraso promedio`);
    }
    if (absences === 0) {
      factors.push("Cero ausencias sin aviso en 30 días");
    }

    return {
      branchId,
      branchName,
      type: "best",
      summary: `🏆 ${branchName} tiene el mejor desempeño del grupo.`,
      factors:
        factors.length > 0
          ? factors
          : ["Consistencia operativa superior al promedio del grupo."],
    };
  }

  // Worst practices
  if (completion < 60) {
    factors.push(`Solo ${Math.round(completion)}% de workflows completados a tiempo`);
  }
  if (rejects > 2) {
    factors.push(`${rejects} rechazos de recepción por calidad/daño`);
  }
  if (late > 15) {
    factors.push(`${Math.round(late)} min de retraso promedio`);
  }
  if (absences > 2) {
    factors.push(`${absences} ausencias sin aviso en 30 días`);
  }

  return {
    branchId,
    branchName,
    type: "worst",
    summary:
      factors.length >= 2
        ? `⚠️ ${branchName} tiene ${factors.length} factores de riesgo que requieren atención inmediata.`
        : `⚠️ ${branchName} está por debajo del promedio del grupo.`,
    factors:
      factors.length > 0
        ? factors
        : ["Múltiples indicadores por debajo del promedio del grupo."],
  };
}

// ---------------------------------------------------------------------------
// Cache helpers
// ---------------------------------------------------------------------------

const CACHE_TTL = 300; // 5 minutes
const CACHE_TAGS = ["cross-branch"];

function cacheKey(companyId: string, method: string): string {
  return `cross-branch:${companyId}:${method}`;
}

/**
 * Huella corta y estable del conjunto de sucursales que entra en una
 * agregación.
 *
 * Va en la clave de caché porque dos actores de la misma empresa pueden ver
 * conjuntos distintos: con una clave sólo por empresa, el ranking que se calculó
 * para un gerente se le serviría al dueño. Ordena los ids para que el mismo
 * conjunto produzca siempre la misma huella y el caché siga sirviendo.
 */
function huellaDeAlcance(branchIds: readonly string[]): string {
  const ordenados = [...branchIds].sort();
  let hash = 5381;
  for (const id of ordenados) {
    for (let i = 0; i < id.length; i++) {
      hash = (hash * 33) ^ id.charCodeAt(i);
    }
    hash = (hash * 33) ^ 0x2c;
  }
  return `${ordenados.length}-${(hash >>> 0).toString(36)}`;
}

/** Cómo se calcula el conjunto de sucursales que entra en la agregación. */
export interface AlcanceRedResuelto {
  /** Filas de `branches` de la empresa, con su propiedad capturada. */
  todas: Array<{
    id: string;
    name: string;
    ownershipType: "OWNED" | "FRANCHISE";
    franchiseeUserId: string | null;
    branchType?: "STORE" | "CEDIS" | "DARK_KITCHEN";
  }>;
  /** Las que entran después del filtro de visibilidad, si el llamador dio `ctx`. */
  visibles: Array<{
    id: string;
    name: string;
    ownershipType: "OWNED" | "FRANCHISE";
    franchiseeUserId: string | null;
    branchType?: "STORE" | "CEDIS" | "DARK_KITCHEN";
  }>;
  alcance: AlcanceDelActor;
}

const MOTIVO_ALCANCE_PARCIAL =
  "Estás viendo sólo las sucursales que te corresponden: las cifras no son el consolidado del grupo.";

/**
 * Resuelve el alcance antes de cachear, y de paso decide las redes.
 *
 * Va fuera del `unstable_cache` a propósito: el filtro depende del actor y la
 * clave de caché tiene que poder distinguirlo. Leer la lista de sucursales es
 * una consulta ligera; lo caro —ventas, costos, merma— sigue cacheado.
 */
async function resolverAlcance(
  companyId: string,
  ctx?: AccessContext,
): Promise<AlcanceRedResuelto> {
  const todas = await db
    .select({
      id: branches.id,
      name: branches.name,
      ownershipType: branches.ownershipType,
      franchiseeUserId: branches.franchiseeUserId,
      branchType: branches.branchType,
    })
    .from(branches)
    .where(eq(branches.companyId, companyId));

  const filas = todas.map((b) => ({
    ...b,
    ownershipType: (b.ownershipType ?? "OWNED") as "OWNED" | "FRANCHISE",
    franchiseeUserId: b.franchiseeUserId ?? null,
    branchType: (b.branchType ?? "STORE") as "STORE" | "CEDIS" | "DARK_KITCHEN",
  }));

  if (!ctx) {
    return {
      todas: filas,
      visibles: filas,
      alcance: { completa: true, visibles: filas.length, total: filas.length, motivo: null },
    };
  }

  const permitidas = new Set(
    branchVisibilityFilter(ctx, filas.map((b) => ({
      id: b.id,
      ownershipType: b.ownershipType,
      franchiseeUserId: b.franchiseeUserId,
    }))),
  );
  const visibles = filas.filter((b) => permitidas.has(b.id));

  return {
    todas: filas,
    visibles,
    alcance: {
      completa: visibles.length === filas.length,
      visibles: visibles.length,
      total: filas.length,
      motivo: visibles.length === filas.length ? null : MOTIVO_ALCANCE_PARCIAL,
    },
  };
}

/**
 * Fallo por correr fuera de una petición de Next (scripts, Inngest, pruebas).
 */
function esFaltaDeContextoDePeticion(err: unknown): boolean {
  const mensaje = err instanceof Error ? err.message : String(err);
  return mensaje.includes("incrementalCache") || mensaje.includes("static generation store");
}

async function conCacheOEjecutarDirecto<Args extends unknown[], Result>(
  calcular: (...args: Args) => Promise<Result>,
  keyParts: string[],
  options: { revalidate: number; tags: string[] },
  ...args: Args
): Promise<Result> {
  try {
    return await unstable_cache(calcular, keyParts, options)(...args).catch((err) => {
      if (esFaltaDeContextoDePeticion(err)) return calcular(...args);
      throw err;
    });
  } catch (err) {
    if (esFaltaDeContextoDePeticion(err)) return calcular(...args);
    throw err;
  }
}

/**
 * Mide cada red por separado y devuelve los hallazgos etiquetados.
 *
 * Los promedios de red salen de los mismos scores ya calculados: no se vuelve a
 * consultar nada. El podium también se recorta dentro del segmento, porque un
 * "top 3" con dos sucursales de una red y una de otra no describe a ninguna.
 */
function medirRedes(
  alcance: AlcanceRed,
  scores: BranchQSRScore[],
  umbrales?: { primeTarget: number; primeWarn: number },
): RedAgrupada {
  const segmentos: SegmentoRedMedido[] = alcance.segmentos.map((segmento) => {
    const ids = new Set(idsDeSegmento(segmento));
    const delSegmento = scores
      .filter((s) => ids.has(s.branchId))
      .sort((a, b) => (b.compositeScore ?? -1) - (a.compositeScore ?? -1));

    return {
      tipo: segmento.tipo,
      etiqueta: segmento.etiqueta,
      branchIds: [...ids],
      sucursales: delSegmento.length,
      promedios: promediosDeRed(delSegmento),
      podiumTop3: delSegmento.filter((s) => s.compositeScore !== null).slice(0, 3),
      anomalias: detectNetworkAnomalies(delSegmento, {
        red: segmento.tipo,
        primeTarget: umbrales?.primeTarget,
        primeWarn: umbrales?.primeWarn,
      }),
    };
  });

  return {
    tipoEmpresa: alcance.tipoEmpresa,
    segmentada: alcance.segmentada,
    veredicto: veredictoDeRed(alcance),
    segmentos,
    contradicciones: alcance.contradicciones,
  };
}

/** Los mismos tres promedios del consolidado, restringidos a un conjunto. */
function promediosDeRed(scores: BranchQSRScore[]): PromediosRed {
  return {
    primeCost: promedioDeIndicador(scores.map((b) => b.primeCostPercent)),
    foodCost: promedioDeIndicador(scores.map((b) => b.foodCostPercent)),
    laborCost: promedioDeIndicador(scores.map((b) => b.laborCostPercent)),
  };
}

/**
 * Promedio sobre las observaciones que existen. Si no hay ninguna devuelve
 * `null`: promediar ceros o inventar un sectorial presentaría salud donde no
 * hay dato (H06).
 */
function promedioDeIndicador(valores: Array<number | null>): number | null {
  const observados = valores.filter((v): v is number => v !== null);
  if (observados.length === 0) return null;
  return Math.round((observados.reduce((acc, v) => acc + v, 0) / observados.length) * 10) / 10;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export const CrossBranchService = {
  // -----------------------------------------------------------------------
  // getAllBranchesCompliance
  // -----------------------------------------------------------------------

  async getAllBranchesCompliance(
    companyId: string,
  ): Promise<BranchComplianceSnapshot[]> {
    return conCacheOEjecutarDirecto(
      async (cid: string) => {
        const branchList = await db
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(eq(branches.companyId, cid));

        if (branchList.length === 0) return [];

        const branchIds = branchList.map((b) => b.id);

        // Workflow stats per branch (last 30 days)
        const thirtyDaysAgo = startOfDay(subDays(new Date(), 30));

        const stats = await db
          .select({
            branchId: workflowInstances.branchId,
            total: sql<number>`cast(count(*) as integer)`,
            completed: sql<number>`cast(count(*) filter (where ${workflowInstances.status} = 'COMPLETED') as integer)`,
            avgScore: sql<number>`coalesce(avg(${workflowInstances.score}) filter (where ${workflowInstances.status} = 'COMPLETED'), 0)`,
          })
          .from(workflowInstances)
          .where(
            and(
              inArray(workflowInstances.branchId, branchIds),
              gte(workflowInstances.createdAt, thirtyDaysAgo),
            ),
          )
          .groupBy(workflowInstances.branchId);

        // Overdue workflow counts per branch
        const overdueRows = await db
          .select({
            branchId: workflowInstances.branchId,
            count: sql<number>`cast(count(*) as integer)`,
          })
          .from(workflowAssignments)
          .innerJoin(
            workflowInstances,
            eq(workflowAssignments.instanceId, workflowInstances.id),
          )
          .where(
            and(
              eq(workflowAssignments.isOverdue, true),
              inArray(workflowInstances.branchId, branchIds),
            ),
          )
          .groupBy(workflowInstances.branchId);

        const overdueMap = new Map<string, number>();
        for (const r of overdueRows) {
          overdueMap.set(r.branchId, Number(r.count));
        }

        return branchList.map((b) => {
          const s = stats.find((x) => x.branchId === b.id);
          const total = Number(s?.total ?? 0);
          const completed = Number(s?.completed ?? 0);
          const avgScore = Math.round(Number(s?.avgScore ?? 0) * 10) / 10;
          const completionRate = total > 0 ? Math.round((completed / total) * 1000) / 10 : 0;

          return {
            branchId: b.id,
            branchName: b.name,
            avgScore,
            totalWorkflows: total,
            completedWorkflows: completed,
            overdueWorkflows: overdueMap.get(b.id) ?? 0,
            completionRate,
          };
        });
      },
      [cacheKey(companyId, "compliance")],
      { revalidate: CACHE_TTL, tags: [...CACHE_TAGS, "compliance"] },
      companyId,
    );
  },

  // -----------------------------------------------------------------------
  // getAllBranchesMerma
  // -----------------------------------------------------------------------

  async getAllBranchesMerma(companyId: string): Promise<BranchMermaSnapshot[]> {
    return conCacheOEjecutarDirecto(
      async (cid: string) => {
        const branchList = await db
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(eq(branches.companyId, cid));

        if (branchList.length === 0) return [];

        const branchIds = branchList.map((b) => b.id);

        // Waste in last 30 days
        const thirtyDaysAgo = startOfDay(subDays(new Date(), 30));

        const wasteRows = await db
          .select({
            branchId: inventoryWaste.branchId,
            reason: inventoryWaste.reason,
            totalLoss: sql<number>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
            count: sql<number>`cast(count(*) as integer)`,
          })
          .from(inventoryWaste)
          .where(
            and(
              eq(inventoryWaste.companyId, cid),
              inArray(inventoryWaste.branchId, branchIds),
              gte(inventoryWaste.recordedAt, thirtyDaysAgo),
            ),
          )
          .groupBy(inventoryWaste.branchId, inventoryWaste.reason);

        // Group by branch
        const branchMap = new Map<
          string,
          { total: number; count: number; byReason: Record<string, number> }
        >();

        for (const b of branchList) {
          branchMap.set(b.id, { total: 0, count: 0, byReason: {} });
        }

        for (const r of wasteRows) {
          const entry = branchMap.get(r.branchId);
          if (!entry) continue;
          const loss = Number(r.totalLoss);
          entry.total += loss;
          entry.count += Number(r.count);
          entry.byReason[r.reason] = (entry.byReason[r.reason] ?? 0) + loss;
        }

        return branchList.map((b) => {
          const e = branchMap.get(b.id)!;
          return {
            branchId: b.id,
            branchName: b.name,
            totalLossCents: e.total,
            wasteCount: e.count,
            wasteByReason: e.byReason,
          };
        });
      },
      [cacheKey(companyId, "merma")],
      { revalidate: CACHE_TTL, tags: [...CACHE_TAGS, "inventory"] },
      companyId,
    );
  },

  // -----------------------------------------------------------------------
  // getAllBranchesIncidentesActivos
  // -----------------------------------------------------------------------

  async getAllBranchesIncidentesActivos(
    companyId: string,
  ): Promise<BranchIncidentesSnapshot[]> {
    return conCacheOEjecutarDirecto(
      async (cid: string) => {
        const branchList = await db
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(eq(branches.companyId, cid));

        if (branchList.length === 0) return [];

        const branchIds = branchList.map((b) => b.id);

        const incidentRows = await db
          .select({
            branchId: incidents.branchId,
            severity: incidents.severity,
            count: sql<number>`cast(count(*) as integer)`,
          })
          .from(incidents)
          .where(
            and(
              inArray(incidents.branchId, branchIds),
              sql`${incidents.status} != 'RESOLVED'`,
            ),
          )
          .groupBy(incidents.branchId, incidents.severity);

        // Group by branch
        const branchMap = new Map<
          string,
          { total: number; critical: number; warning: number; fatal: number }
        >();

        for (const b of branchList) {
          branchMap.set(b.id, { total: 0, critical: 0, warning: 0, fatal: 0 });
        }

        for (const r of incidentRows) {
          const entry = branchMap.get(r.branchId);
          if (!entry) continue;
          const c = Number(r.count);
          entry.total += c;
          if (r.severity === "CRITICAL") entry.critical += c;
          else if (r.severity === "WARNING") entry.warning += c;
          else if (r.severity === "FATAL") entry.fatal += c;
        }

        return branchList.map((b) => {
          const e = branchMap.get(b.id)!;
          return {
            branchId: b.id,
            branchName: b.name,
            activeIncidents: e.total,
            criticalCount: e.critical,
            warningCount: e.warning,
            fatalCount: e.fatal,
          };
        });
      },
      [cacheKey(companyId, "incidentes")],
      { revalidate: CACHE_TTL, tags: [...CACHE_TAGS, "incidents"] },
      companyId,
    );
  },

  // -----------------------------------------------------------------------
  // getAllBranchesLaborMetrics
  // -----------------------------------------------------------------------

  async getAllBranchesLaborMetrics(
    companyId: string,
  ): Promise<BranchLaborSnapshot[]> {
    return conCacheOEjecutarDirecto(
      async (cid: string) => {
        const branchList = await db
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(eq(branches.companyId, cid));

        if (branchList.length === 0) return [];

        const branchIds = branchList.map((b) => b.id);

        // Last 30 days for sessions
        const thirtyDaysAgo = startOfDay(subDays(new Date(), 30));

        // Session stats per branch
        const sessionStats = await db
          .select({
            branchId: shiftSessions.branchId,
            totalSessions: sql<number>`cast(count(*) as integer)`,
            avgLateMinutes: sql<number>`coalesce(avg(${shiftSessions.lateMinutes}), 0)`,
            totalOvertimeMinutes: sql<number>`coalesce(sum(${shiftSessions.overtimeMinutes}), 0)`,
            absenceCount: sql<number>`cast(count(*) filter (where ${shiftSessions.status} IN ('NO_SHOW', 'CANCELLED')) as integer)`,
            avgWorkMinutes: sql<number>`coalesce(avg(${shiftSessions.totalWorkMinutes}) filter (where ${shiftSessions.totalWorkMinutes} > 0), 0)`,
            activeEmployees: sql<number>`cast(count(distinct ${shiftSessions.userId}) as integer)`,
          })
          .from(shiftSessions)
          .where(
            and(
              inArray(shiftSessions.branchId, branchIds),
              gte(shiftSessions.startedAt, thirtyDaysAgo),
            ),
          )
          .groupBy(shiftSessions.branchId);

        const statsMap = new Map(
          sessionStats.map((s) => [s.branchId, s]),
        );

        return branchList.map((b) => {
          const s = statsMap.get(b.id);
          return {
            branchId: b.id,
            branchName: b.name,
            totalSessions: Number(s?.totalSessions ?? 0),
            avgLateMinutes: Math.round(Number(s?.avgLateMinutes ?? 0) * 10) / 10,
            totalOvertimeMinutes: Number(s?.totalOvertimeMinutes ?? 0),
            absenceCount: Number(s?.absenceCount ?? 0),
            avgWorkMinutes: Math.round(Number(s?.avgWorkMinutes ?? 0)),
            activeEmployees: Number(s?.activeEmployees ?? 0),
          };
        });
      },
      [cacheKey(companyId, "labor")],
      { revalidate: CACHE_TTL, tags: [...CACHE_TAGS, "labor"] },
      companyId,
    );
  },

  // -----------------------------------------------------------------------
  // getDocumentExpirations — for alerts panel
  // -----------------------------------------------------------------------

  async getDocumentExpirations(companyId: string): Promise<
    {
      branchId: string;
      branchName: string;
      expiringCount: number;
      expiredCount: number;
    }[]
  > {
    return conCacheOEjecutarDirecto(
      async (cid: string) => {
        const branchList = await db
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(eq(branches.companyId, cid));

        if (branchList.length === 0) return [];

        const branchIds = branchList.map((b) => b.id);
        const now = new Date();
        const sevenDaysFromNow = new Date(
          now.getTime() + 7 * 24 * 60 * 60 * 1000,
        );

        const docRows = await db
          .select({
            branchId: employeeDocuments.branchId,
            expired: sql<number>`cast(count(*) filter (where ${employeeDocuments.expirationDate} <= ${now.toISOString()} AND ${employeeDocuments.isValid} = true) as integer)`,
            expiring: sql<number>`cast(count(*) filter (where ${employeeDocuments.expirationDate} > ${now.toISOString()} AND ${employeeDocuments.expirationDate} <= ${sevenDaysFromNow.toISOString()} AND ${employeeDocuments.isValid} = true) as integer)`,
          })
          .from(employeeDocuments)
          .where(
            and(
              eq(employeeDocuments.companyId, cid),
              inArray(employeeDocuments.branchId, branchIds),
              sql`${employeeDocuments.expirationDate} IS NOT NULL`,
            ),
          )
          .groupBy(employeeDocuments.branchId);

        const docMap = new Map<string, { expired: number; expiring: number }>();
        for (const r of docRows) {
          docMap.set(r.branchId ?? "", {
            expired: Number(r.expired),
            expiring: Number(r.expiring),
          });
        }

        return branchList.map((b) => {
          const d = docMap.get(b.id) ?? { expired: 0, expiring: 0 };
          return {
            branchId: b.id,
            branchName: b.name,
            expiredCount: d.expired,
            expiringCount: d.expiring,
          };
        });
      },
      [cacheKey(companyId, "doc-expirations")],
      { revalidate: CACHE_TTL, tags: [...CACHE_TAGS, "documents"] },
      companyId,
    );
  },

  // -----------------------------------------------------------------------
  // getComplianceTrend — weekly scores per branch (last 4 weeks)
  // -----------------------------------------------------------------------

  async getComplianceTrend(companyId: string): Promise<{
    weeks: string[];
    byBranch: Record<string, (number | null)[]>;
  }> {
    return conCacheOEjecutarDirecto(
      async (cid: string) => {
        const branchList = await db
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(eq(branches.companyId, cid));

        if (branchList.length === 0) return { weeks: [], byBranch: {} };

        // Build 4 weekly buckets
        const now = new Date();
        const weeks: { label: string; start: Date; end: Date }[] = [];
        for (let i = 3; i >= 0; i--) {
          const end = new Date(now);
          end.setDate(end.getDate() - i * 7);
          const start = new Date(end);
          start.setDate(start.getDate() - 6);
          weeks.push({
            label: `Sem ${4 - i}`,
            start,
            end,
          });
        }

        const byBranch: Record<string, (number | null)[]> = {};

        for (const b of branchList) {
          const scores: (number | null)[] = [];

          for (const w of weeks) {
            const rows = await db
              .select({
                avgScore: sql<number>`coalesce(avg(${workflowInstances.score}) filter (where ${workflowInstances.status} = 'COMPLETED'), 0)`,
                count: sql<number>`cast(count(*) filter (where ${workflowInstances.status} = 'COMPLETED') as integer)`,
              })
              .from(workflowInstances)
              .where(
                and(
                  eq(workflowInstances.branchId, b.id),
                  gte(workflowInstances.createdAt, w.start),
                  lte(workflowInstances.createdAt, w.end),
                ),
              );

            const r = rows[0];
            scores.push(
              r && Number(r.count) > 0
                ? Math.round(Number(r.avgScore) * 10) / 10
                : null,
            );
          }

          byBranch[b.name] = scores;
        }

        return {
          weeks: weeks.map((w) => w.label),
          byBranch,
        };
      },
      [cacheKey(companyId, "compliance-trend")],
      { revalidate: CACHE_TTL, tags: [...CACHE_TAGS, "compliance", "trend"] },
      companyId,
    );
  },

  // -----------------------------------------------------------------------
  // getBenchmarking — cross-branch rankings + best/worst practices
  // -----------------------------------------------------------------------

  async getBenchmarking(companyId: string): Promise<BenchmarkingData | null> {
    return conCacheOEjecutarDirecto(
      async (cid: string) => {
        const branchList = await db
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(eq(branches.companyId, cid));

        if (branchList.length < 2) return null;

        const branchIds = branchList.map((b) => b.id);
        const thirtyDaysAgo = startOfDay(subDays(new Date(), 30));

        // --- Compliance ---
        const compliance = await this.getAllBranchesCompliance(cid);

        // --- Merma ---
        const mermaData = await db
          .select({
            branchId: inventoryWaste.branchId,
            totalLoss: sql<number>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
          })
          .from(inventoryWaste)
          .where(
            and(
              eq(inventoryWaste.companyId, cid),
              inArray(inventoryWaste.branchId, branchIds),
              gte(inventoryWaste.recordedAt, thirtyDaysAgo),
            ),
          )
          .groupBy(inventoryWaste.branchId);

        // --- Labor ---
        const labor = await this.getAllBranchesLaborMetrics(cid);

        // --- Workflow completion rate ---
        const workflowCompletion = await db
          .select({
            branchId: workflowInstances.branchId,
            total: sql<number>`cast(count(*) as integer)`,
            completed: sql<number>`cast(count(*) filter (where ${workflowInstances.status} = 'COMPLETED') as integer)`,
          })
          .from(workflowInstances)
          .where(
            and(
              inArray(workflowInstances.branchId, branchIds),
              gte(workflowInstances.createdAt, thirtyDaysAgo),
            ),
          )
          .groupBy(workflowInstances.branchId);

        // --- Rejection rate ---
        const rejectionData = await db
          .select({
            branchId: inventoryWaste.branchId,
            rejectCount: sql<number>`cast(count(*) as integer)`,
          })
          .from(inventoryWaste)
          .where(
            and(
              eq(inventoryWaste.companyId, cid),
              inArray(inventoryWaste.branchId, branchIds),
              gte(inventoryWaste.recordedAt, thirtyDaysAgo),
              sql`${inventoryWaste.reason} IN ('QUALITY', 'DAMAGED')`,
            ),
          )
          .groupBy(inventoryWaste.branchId);

        // Build rankings
        const mermaMap = new Map<string, number>(mermaData.map((m) => [m.branchId, Number(m.totalLoss)]));
        const completionMap = new Map<string, number>(
          workflowCompletion.map((w) => [
            w.branchId,
            Number(w.total) > 0
              ? Math.round((Number(w.completed) / Number(w.total)) * 1000) / 10
              : 0,
          ]),
        );
        const rejectMap = new Map<string, number>(rejectionData.map((r) => [r.branchId, Number(r.rejectCount)]));
        const lateMap = new Map<string, number>(labor.map((l) => [l.branchId, l.avgLateMinutes]));
        const absenceMap = new Map<string, number>(labor.map((l) => [l.branchId, l.absenceCount]));

        const rank =
          (accessor: (b: (typeof branchList)[number]) => number, higherIsBetter: boolean) =>
            [...branchList]
              .map((b) => ({
                branchId: b.id,
                branchName: b.name,
                value: accessor(b),
              }))
              .sort((a, b) =>
                higherIsBetter ? b.value - a.value : a.value - b.value,
              );

        const metrics: MetricRanking[] = [
          {
            label: "Compliance Score",
            unit: "%",
            higherIsBetter: true,
            rankings: rank(
              (b) => compliance.find((c) => c.branchId === b.id)?.avgScore ?? 0,
              true,
            ),
          },
          {
            label: "Tasa de Cumplimiento de Workflows",
            unit: "%",
            higherIsBetter: true,
            rankings: rank((b) => completionMap.get(b.id) ?? 0, true),
          },
          {
            label: "Merma Total (30d)",
            unit: "MXN",
            higherIsBetter: false,
            rankings: rank((b) => mermaMap.get(b.id) ?? 0, false),
          },
          {
            label: "Rechazos de Recepción (30d)",
            unit: "rechazos",
            higherIsBetter: false,
            rankings: rank((b) => rejectMap.get(b.id) ?? 0, false),
          },
          {
            label: "Retraso Promedio",
            unit: "min",
            higherIsBetter: false,
            rankings: rank((b) => lateMap.get(b.id) ?? 0, false),
          },
          {
            label: "Ausencias (30d)",
            unit: "ausencias",
            higherIsBetter: false,
            rankings: rank((b) => absenceMap.get(b.id) ?? 0, false),
          },
        ];

        // --- Best & worst practices ---
        const bestCompliance = [...compliance].sort((a, b) => b.avgScore - a.avgScore);
        const bestBranch = bestCompliance[0];
        const worstBranch = bestCompliance[bestCompliance.length - 1];

        const bestPractices = bestBranch
          ? await inferPractices(
              bestBranch.branchId,
              bestBranch.branchName,
              "best",
              completionMap,
              rejectMap,
              lateMap,
              absenceMap,
            )
          : null;

        const worstPractices = worstBranch
          ? await inferPractices(
              worstBranch.branchId,
              worstBranch.branchName,
              "worst",
              completionMap,
              rejectMap,
              lateMap,
              absenceMap,
            )
          : null;

        // --- QSR Prime Cost & Benchmarks ---
        const qsrData = await CrossBranchService.getBranchQSRRanking(cid, 30);
        const qsrMap = new Map(qsrData.branches.map((b) => [b.branchId, b]));

        metrics.push(
          {
            label: "Prime Cost",
            unit: "%",
            higherIsBetter: false,
            rankings: rank((b) => qsrMap.get(b.id)?.primeCostPercent ?? Number.POSITIVE_INFINITY, false),
          },
          {
            label: "Food Cost",
            unit: "%",
            higherIsBetter: false,
            rankings: rank((b) => qsrMap.get(b.id)?.foodCostPercent ?? Number.POSITIVE_INFINITY, false),
          },
          {
            label: "Labor Cost",
            unit: "%",
            higherIsBetter: false,
            rankings: rank((b) => qsrMap.get(b.id)?.laborCostPercent ?? Number.POSITIVE_INFINITY, false),
          }
        );

        return {
          metrics,
          bestPractices,
          worstPractices,
          qsrSummary: {
            networkAveragePrimeCost: qsrData.networkAveragePrimeCost,
            networkAverageFoodCost: qsrData.networkAverageFoodCost,
            networkAverageLaborCost: qsrData.networkAverageLaborCost,
            branches: qsrData.branches.map((b) => ({
              branchId: b.branchId,
              branchName: b.branchName,
              primeCostPercent: b.primeCostPercent,
              foodCostPercent: b.foodCostPercent,
              laborCostPercent: b.laborCostPercent,
            })),
          },
        };
      },
      [cacheKey(companyId, "benchmarking")],
      { revalidate: CACHE_TTL, tags: [...CACHE_TAGS, "benchmarking"] },
      companyId,
    );
  },

  // -----------------------------------------------------------------------
  // getBranchRanking — Alias canónico para getBranchQSRRanking
  // -----------------------------------------------------------------------

  async getBranchRanking(
    companyId: string,
    periodDays = 30,
    ctx?: AccessContext
  ): Promise<BranchQSRRankingResult> {
    return this.getBranchQSRRanking(companyId, periodDays, ctx);
  },

  // -----------------------------------------------------------------------
  // getBranchQSRRanking — Prime Cost, Scorecard QSR y Detección de Anomalías
  // -----------------------------------------------------------------------

  /**
   * `ctx` es el actor que pide la agregación. Sin él la red es completa, que
   * es lo que quieren los trabajos programados y los motores de inteligencia;
   * con él, la red se acota a lo que ese actor puede ver y el resultado lo dice
   * en `alcance`.
   */
  async getBranchQSRRanking(
    companyId: string,
    periodDays = 30,
    ctx?: AccessContext
  ): Promise<BranchQSRRankingResult> {
    const [config, alcance] = await Promise.all([
      getTenantOperatingConfig(companyId),
      resolverAlcance(companyId, ctx),
    ]);

    const tipoEmpresa = config.tenantType;
    // QSR-INV-09 (Task 15): excluir centros CEDIS (sin ventas propias) del ranking
    // y promedios de Food Cost / Prime Cost de tiendas.
    const visible = alcance.visibles.filter(isStoreBranch);
    const red = segmentaRed(tipoEmpresa, visible);
    const huella = `${tipoEmpresa}-${alcance.alcance.completa ? "grupo" : huellaDeAlcance(visible.map((b) => b.id))}`;

    const calcular = async (cid: string, pDays: number): Promise<BranchQSRRankingResult> => {
      const branchList = visible;

        if (branchList.length === 0) {
          return {
            periodDays: pDays,
            branches: [],
            podiumTop3: [],
            networkAveragePrimeCost: null,
            networkAverageFoodCost: null,
            networkAverageLaborCost: null,
            anomalies: [],
            red: medirRedes(red, []),
            alcance: alcance.alcance,
          };
        }

        const branchIds = branchList.map((b) => b.id);
        const startDate = startOfDay(subDays(new Date(), pDays));
        const endDate = endOfDay(new Date());

        const startDay = startDate.toISOString().slice(0, 10);
        const endDay = endDate.toISOString().slice(0, 10);
        const cierre = cierreDelPeriodo(endDay);

        // C29 — los mismos insumos que el motor financiero: base neta (A3.2),
        // consumo y merma valorizados, nómina del período, carga patronal y
        // objetivos del inquilino. La procedencia viaja con cada renglón.
        const [salesRows, foodByBranch, laborByBranch, vatRatePercent, burden, targets] =
          await Promise.all([
            db
              .select({
                branchId: dailySalesCuts.branchId,
                totalSales: sql<number>`coalesce(sum(${dailySalesCuts.totalSales}), 0)`,
                taxSum: sql<number>`coalesce(sum(${dailySalesCuts.taxAmount}), 0)`,
                cutsWithTax: sql<number>`cast(count(${dailySalesCuts.taxAmount}) as integer)`,
                totalCuts: sql<number>`cast(count(*) as integer)`,
                balancedCuts: sql<number>`cast(count(*) filter (where abs(coalesce(${dailySalesCuts.cashSales}, 0) - coalesce(${dailySalesCuts.cashCountedCents}, ${dailySalesCuts.cashSales}, 0)) <= 5000) as integer)`,
              })
              .from(dailySalesCuts)
              .where(
                and(
                  eq(dailySalesCuts.companyId, cid),
                  inArray(dailySalesCuts.branchId, branchIds),
                  gte(dailySalesCuts.businessDate, startDay),
                  lte(dailySalesCuts.businessDate, endDay)
                )
              )
              .groupBy(dailySalesCuts.branchId),
            getFoodCostByBranch(cid, startDay, endDay),
            getLaborCostByBranch(cid, startDay, endDay),
            getVatRatePercent(cid, cierre),
            getLaborBurden(cid, cierre),
            getFinancialTargets(cid),
          ]);

        const salesMap = new Map<
          string,
          {
            totalSales: number;
            taxSum: number;
            cutsWithTax: number;
            totalCuts: number;
            balancedCuts: number;
          }
        >();
        for (const row of salesRows) {
          salesMap.set(row.branchId, {
            totalSales: Number(row.totalSales),
            taxSum: Number(row.taxSum),
            cutsWithTax: Number(row.cutsWithTax),
            totalCuts: Number(row.totalCuts),
            balancedCuts: Number(row.balancedCuts),
          });
        }

        // C29 — los numeradores vienen de los mismos servicios que el motor
        // financiero; la lista trae todas las sucursales de la empresa.
        const foodCostMap = new Map(
          foodByBranch.filter((f) => branchIds.includes(f.branchId)).map((f) => [f.branchId, f])
        );
        const laborCostMap = new Map(
          laborByBranch.filter((l) => branchIds.includes(l.branchId)).map((l) => [l.branchId, l])
        );

        // El umbral de prime cost sale de los objetivos del inquilino: con los
        // defaults, 58/67 en vez de las constantes 60/65 de antes.
        const primeTarget = targets.foodCostTargetPercent + targets.laborCostTargetPercent;
        const primeWarn = targets.foodCostWarnPercent + targets.laborCostWarnPercent;

        // 4. Cumplimiento NOM-251 de temperaturas
        const tempRows = await db
          .select({
            branchId: temperatureLogs.branchId,
            total: sql<number>`cast(count(*) as integer)`,
            compliant: sql<number>`cast(count(*) filter (where ${temperatureLogs.isCompliant} = true) as integer)`,
          })
          .from(temperatureLogs)
          .where(
            and(
              inArray(temperatureLogs.branchId, branchIds),
              gte(temperatureLogs.timestamp, startDate),
              lte(temperatureLogs.timestamp, endDate)
            )
          )
          .groupBy(temperatureLogs.branchId);

        const tempMap = new Map<string, number>();
        for (const r of tempRows) {
          const tot = Number(r.total);
          const comp = Number(r.compliant);
          if (tot > 0) tempMap.set(r.branchId, (comp / tot) * 100);
        }

        // 5. Consolidación de cada sucursal
        const rawBranches: Omit<BranchQSRScore, "rank">[] = branchList.map((b) => {
          const salesData = salesMap.get(b.id) ?? {
            totalSales: 0,
            taxSum: 0,
            cutsWithTax: 0,
            totalCuts: 0,
            balancedCuts: 0,
          };
          const salesTotal = salesData.totalSales;

          const salesBase = resolveSalesBase({
            grossCents: salesTotal,
            taxCents: salesData.taxSum,
            cutsWithTax: salesData.cutsWithTax,
            cutsCount: salesData.totalCuts,
            vatRatePercent,
          });

          const food = foodCostMap.get(b.id);
          const labor = laborCostMap.get(b.id);
          const costo = calcularCostoPorcentual({
            baseCents: salesBase.baseCents,
            salesBaseKind: salesBase.kind,
            foodCostCents: (food?.foodCostCents ?? 0) + (food?.wasteCents ?? 0),
            laborCostCents: labor?.totalCostCents ?? 0,
            foodSource: foodSourceToLineSource(
              food?.source ?? "NO_DATA",
              food?.usedCostFallback ?? false
            ),
            laborSource: laborSourceToLineSource(labor?.source ?? "NO_DATA"),
            burden,
            targets,
          });

          // C30 — nada se sustituye: si falta el insumo, el renglón vale `null`
          // y su calidad es `MISSING`. Un 31.5% sectorial presentado como propio
          // es exactamente lo que H06 mandó retirar.
          const foodCostPercent = costo.foodPercent;
          const laborCostPercent = costo.laborPercent;
          const primeCostPercent =
            foodCostPercent === null || laborCostPercent === null
              ? null
              : Math.round((foodCostPercent + laborCostPercent) * 10) / 10;

          const primeCostStatus: BranchQSRScore["primeCostStatus"] =
            primeCostPercent === null
              ? null
              : primeCostPercent < primeTarget
                ? "HEALTHY"
                : primeCostPercent <= primeWarn
                  ? "WATCH"
                  : "CRITICAL";

          const temperatura = tempMap.get(b.id);
          const nom251Rate = temperatura === undefined ? null : Math.round(temperatura * 10) / 10;

          const cashReconciliationRate =
            salesData.totalCuts > 0
              ? Math.round((salesData.balancedCuts / salesData.totalCuts) * 1000) / 10
              : null;

          // Calidad por renglón: de dónde sale cada número.
          const salesQuality: MetricQuality = salesData.totalCuts > 0 ? "MEASURED" : "MISSING";
          const foodQuality = lineSourceToQuality(costo.foodSource);
          const laborQuality = lineSourceToQuality(costo.laborSource);
          const nom251Quality: MetricQuality = nom251Rate === null ? "MISSING" : "MEASURED";
          const cashQuality: MetricQuality =
            cashReconciliationRate === null ? "MISSING" : "MEASURED";
          const calidades = [salesQuality, foodQuality, laborQuality, nom251Quality, cashQuality];
          const dataQuality: MetricQuality = calidades.every((q) => q === "MEASURED")
            ? "MEASURED"
            : calidades.every((q) => q === "MISSING")
              ? "MISSING"
              : "ESTIMATED";

          // Composite Score (0-100): cada componente entra sólo si existe y los
          // pesos se renormalizan. Si no hay ninguno, no hay score que inventar.
          const componentes: Array<{ valor: number; peso: number }> = [];
          if (salesQuality !== "MISSING") {
            componentes.push({ valor: salesTotal > 0 ? 90 : 0, peso: 0.3 });
          }
          if (primeCostPercent !== null) {
            componentes.push({
              valor: Math.max(0, Math.min(100, 100 - (primeCostPercent - 50) * 3)),
              peso: 0.3,
            });
          }
          if (nom251Rate !== null) componentes.push({ valor: nom251Rate, peso: 0.2 });
          if (cashReconciliationRate !== null) {
            componentes.push({ valor: cashReconciliationRate, peso: 0.2 });
          }
          const pesoDisponible = componentes.reduce((acc, c) => acc + c.peso, 0);
          const composite =
            pesoDisponible > 0
              ? Math.round(
                  (componentes.reduce((acc, c) => acc + c.valor * c.peso, 0) / pesoDisponible) * 10
                ) / 10
              : null;

          return {
            branchId: b.id,
            branchName: b.name,
            salesTotalCents: salesTotal,
            salesBaseCents: salesBase.baseCents,
            salesBaseKind: salesBase.kind,
            foodCostCents: (food?.foodCostCents ?? 0) + (food?.wasteCents ?? 0),
            laborCostCents: labor ? costo.laborCostCargadoCents : 0,
            foodCostPercent,
            laborCostPercent,
            primeCostPercent,
            primeCostStatus,
            nom251ComplianceRate: nom251Rate,
            cashReconciliationRate,
            compositeScore: composite,
            dataQuality,
            quality: {
              sales: salesQuality,
              foodCost: foodQuality,
              laborCost: laborQuality,
              nom251: nom251Quality,
              cashReconciliation: cashQuality,
            },
            foodCostSource: costo.foodSource,
            laborCostSource: costo.laborSource,
            costNote: `${salesBase.note} ${burden.nota}`,
          };
        });

        // 6. Ordenar por compositeScore desc y asignar rank. Un score `null`
        // (sin ningún indicador) va al final; no se le inventa un lugar.
        const sortedBranches = [...rawBranches]
          .sort((a, b) => (b.compositeScore ?? -1) - (a.compositeScore ?? -1))
          .map((b, idx) => ({ ...b, rank: idx + 1 }));

        // 7. Podio Top 3: sólo unidades con score. Un renglón sin ningún
        // indicador no es una «unidad líder», es una sin datos.
        const podiumTop3 = sortedBranches
          .filter((b) => b.compositeScore !== null)
          .slice(0, 3);

        // 8. Promedios de la red: sólo sobre las sucursales que tienen el dato.
        const avgPrime = promedioDeIndicador(sortedBranches.map((b) => b.primeCostPercent));
        const avgFood = promedioDeIndicador(sortedBranches.map((b) => b.foodCostPercent));
        const avgLabor = promedioDeIndicador(sortedBranches.map((b) => b.laborCostPercent));

        // 9. Detección de inconsistencias de red
        // C22 — cuando la red está segmentada, cada hallazgo se calcula y se
        // nombra dentro de su red: comparar una franquicia contra el promedio de
        // la red propia produce alertas que no significan nada. El consolidado
        // conserva la lista completa para que quien la lea pueda ver de qué red
        // sale cada uno (`red` en cada hallazgo).
        const umbrales = { primeTarget, primeWarn };
        const redes = medirRedes(red, sortedBranches, umbrales);
        const anomalies = redes.segmentada
          ? redes.segmentos.flatMap((segmento) => segmento.anomalias)
          : detectNetworkAnomalies(sortedBranches, umbrales);

        return {
          periodDays: pDays,
          branches: sortedBranches,
          podiumTop3,
          networkAveragePrimeCost: avgPrime,
          networkAverageFoodCost: avgFood,
          networkAverageLaborCost: avgLabor,
          primeCostTargetPercent: primeTarget,
          primeCostWarnPercent: primeWarn,
          anomalies,
          red: redes,
          alcance: alcance.alcance,
        };
      };

    try {
      return await unstable_cache(
        calcular,
        [cacheKey(companyId, `qsr-ranking-${periodDays}-${huella}`)],
        { revalidate: CACHE_TTL, tags: [...CACHE_TAGS, "qsr-ranking"] }
      )(companyId, periodDays).catch((err) => {
        if (esFaltaDeContextoDePeticion(err)) return calcular(companyId, periodDays);
        throw err;
      });
    } catch (err) {
      if (esFaltaDeContextoDePeticion(err)) return calcular(companyId, periodDays);
      throw err;
    }
  },
};

/**
 * Algoritmo de detección de inconsistencias de red entre sucursales hermanas QSR.
 * Identifica varianzas de Food Cost > 3 puntos porcentuales, fugas de Prime Cost (>65%)
 * y sobrecostos laborales desproporcionados.
 *
 * C22 — `red` nombra la red a la que pertenece el hallazgo y, sobre todo,
 * delimita contra qué se compara: el llamador pasa aquí un solo segmento cuando
 * la red está segmentada, así que la sucursal más eficiente es la más eficiente
 * **de su red**. Sin `red` el comportamiento es el de siempre (una sola red).
 */
export function detectNetworkAnomalies(
  branchScores: BranchQSRScore[],
  opts?: { red?: TipoRed; primeTarget?: number; primeWarn?: number },
): NetworkAnomalyFinding[] {
  if (branchScores.length < 2) return [];
  const red = opts?.red;
  // C29 — el umbral sale de los objetivos del inquilino cuando se conocen;
  // 60/65 es el default para quien no los pase (comparaciones de fixtures).
  const primeTarget = opts?.primeTarget ?? 60;
  const primeWarn = opts?.primeWarn ?? 65;

  const findings: NetworkAnomalyFinding[] = [];

  const activeBranches = branchScores.filter((b) => b.salesTotalCents > 0);
  if (activeBranches.length < 2) return [];

  const conLabor = activeBranches.filter((b) => b.laborCostPercent !== null);
  const avgLaborCost =
    conLabor.length > 0
      ? conLabor.reduce((acc, b) => acc + (b.laborCostPercent ?? 0), 0) / conLabor.length
      : null;

  // Encontrar la sucursal más eficiente en Food Cost entre las que reportan el dato.
  const conFood = activeBranches.filter((b) => b.foodCostPercent !== null);
  const bestFoodBranch =
    conFood.length > 0
      ? [...conFood].sort(
          (a, b) => (a.foodCostPercent ?? Infinity) - (b.foodCostPercent ?? Infinity)
        )[0]
      : null;

  for (const branch of activeBranches) {
    // 1. Desviación en Food Cost > 3 puntos porcentuales contra la más eficiente.
    // Una sucursal sin food cost medido no entra en la comparación: la ausencia
    // no es una desviación.
    if (
      branch.foodCostPercent !== null &&
      bestFoodBranch &&
      bestFoodBranch.foodCostPercent !== null &&
      branch.branchId !== bestFoodBranch.branchId
    ) {
      const diffAgainstBest = branch.foodCostPercent - bestFoodBranch.foodCostPercent;
      if (diffAgainstBest > 3.0) {
        const impactMxn = Math.round((diffAgainstBest / 100) * (branch.salesTotalCents / 100));
        findings.push({
          id: `food-cost-variance-${branch.branchId}`,
          type: "FOOD_COST_DISCREPANCY",
          severity: diffAgainstBest > 5.0 ? "critical" : "warning",
          title: `Desviación de Food Cost en ${branch.branchName}`,
          narrative: `${branch.branchName} reporta un costo de alimentos de ${branch.foodCostPercent.toFixed(1)}%, que supera por ${diffAgainstBest.toFixed(1)} puntos a ${bestFoodBranch.branchName} (${bestFoodBranch.foodCostPercent.toFixed(1)}%)${red ? ` dentro de la ${ETIQUETA_RED[red].toLowerCase()}` : ""}.`,
          affectedBranchId: branch.branchId,
          affectedBranchName: branch.branchName,
          benchmarkBranchName: bestFoodBranch.branchName,
          variancePoints: Math.round(diffAgainstBest * 10) / 10,
          estimatedImpactMxn: impactMxn,
          suggestedAction: "Auditar rendimiento de porciones en recetas y verificar mermas de carne o proteínas no declaradas.",
          red,
        });
      }
    }

    // 2. Fuga de Prime Cost por encima del límite de viabilidad configurado.
    // Sin food o labor no hay prime cost: no se puede alertar sobre un dato ausente.
    if (branch.primeCostPercent !== null && branch.primeCostPercent > primeWarn) {
      const overrunPoints = branch.primeCostPercent - primeTarget;
      const impactMxn = Math.round((overrunPoints / 100) * (branch.salesTotalCents / 100));
      findings.push({
        id: `prime-cost-leak-${branch.branchId}`,
        type: "PRIME_COST_LEAK",
        severity: "critical",
        title: `Prime Cost Crítico en ${branch.branchName} (${branch.primeCostPercent.toFixed(1)}%)`,
        narrative: `El costo combinado de alimentos y mano de obra en ${branch.branchName} absorbe el ${branch.primeCostPercent.toFixed(1)}% de la venta, excediendo el límite de viabilidad de ${primeTarget}%.`,
        affectedBranchId: branch.branchId,
        affectedBranchName: branch.branchName,
        variancePoints: Math.round(overrunPoints * 10) / 10,
        estimatedImpactMxn: impactMxn,
        suggestedAction: "Ajustar cuadrante de horas en horas valle y revisar precios de compra con comisariato.",
        red,
      });
    }

    // 3. Sobrecosto laboral > 3.5 puntos sobre el promedio de la red.
    if (branch.laborCostPercent !== null && avgLaborCost !== null) {
      const laborDiff = branch.laborCostPercent - avgLaborCost;
      if (laborDiff > 3.5) {
        const impactMxn = Math.round((laborDiff / 100) * (branch.salesTotalCents / 100));
        findings.push({
          id: `labor-overrun-${branch.branchId}`,
          type: "LABOR_OVERRUN",
          severity: "warning",
          title: `Sobrecosto Laboral en ${branch.branchName} (+${laborDiff.toFixed(1)} pts)`,
          narrative: `La nómina en ${branch.branchName} representa el ${branch.laborCostPercent.toFixed(1)}% de las ventas, comparado con el promedio de la red de ${avgLaborCost.toFixed(1)}%.`,
          affectedBranchId: branch.branchId,
          affectedBranchName: branch.branchName,
          variancePoints: Math.round(laborDiff * 10) / 10,
          estimatedImpactMxn: impactMxn,
          suggestedAction: "Auditar horas extras aprobadas y redistribuir personal hacia tiendas con mayor afluencia.",
          red,
        });
      }
    }
  }

  return findings;
}

