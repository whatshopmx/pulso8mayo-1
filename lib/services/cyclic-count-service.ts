/**
 * INV-CTL-06 — Servicio de conteos cíclicos ABC.
 *
 * Orquesta:
 * 1. Configuración por empresa (`inventory_cyclic_count_configs`) con defaults.
 * 2. Consumo valorizado del lookback por sucursal (`USAGE` negativos).
 * 3. Planificación pura (`lib/inventory/cyclic-count-planner.ts`).
 * 4. Creación idempotente del conteo (`StockCountService`) y registro del run
 *    único por empresa/sucursal/fecha de negocio.
 * 5. Barrido diario para el cron: empresas `ACTIVE` × sucursales activas.
 */
import { and, eq, gte, lt, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branches,
  companies,
  inventoryCyclicCountConfigs,
  inventoryCyclicCountRuns,
  inventoryItems,
  inventoryMovements,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { addCalendarDays, localDateString } from "@/lib/workflows/today";
import {
  CYCLIC_COUNT_CADENCES,
  CYCLIC_COUNT_CADENCE_SET,
  DEFAULT_CYCLIC_COUNT_CONFIG,
  planCyclicCounts,
  type CyclicCadence,
  type CyclicCountPlan,
} from "@/lib/inventory/cyclic-count-planner";
import { StockCountService } from "./stock-count-service";
import { AuditService } from "./audit-service";

export interface CyclicCountConfigDto {
  id: string | null;
  companyId: string;
  enabled: boolean;
  classACadence: CyclicCadence;
  classBCadence: CyclicCadence;
  classCCadence: CyclicCadence;
  lookbackDays: number;
  maxDailyCritical: number;
  updatedBy: string | null;
  updatedAt: Date | null;
}

export interface CyclicCountPreview {
  branchId: string;
  businessDate: string;
  enabled: boolean;
  config: CyclicCountConfigDto;
  items: CyclicCountPlan["items"];
  dueItems: CyclicCountPlan["dueItems"];
  dueItemIds: string[];
  existingRunId: string | null;
}

export type CreateCyclicCountStatus =
  | "CREATED"
  | "ALREADY_RUN"
  | "NO_MANAGER"
  | "NO_DUE_ITEMS"
  | "DISABLED";

export interface CreateCyclicCountResult {
  status: CreateCyclicCountStatus;
  branchId: string;
  businessDate: string;
  runId?: string;
  workflowInstanceId?: string;
  itemIds?: string[];
  dueItemIds?: string[];
}

export interface CyclicCountCronSummary {
  companies: number;
  branches: number;
  created: number;
  alreadyRun: number;
  skippedNoManager: number;
  skippedNoDue: number;
  disabled: number;
  failed: number;
  results: Array<{ companyId: string } & CreateCyclicCountResult>;
  failures: Array<{ companyId: string; branchId: string; error: string }>;
}

interface BranchForCyclicCount {
  id: string;
  managerId: string | null;
  timezone: string | null;
}

interface CyclicCountConfigRow {
  id: string;
  companyId: string;
  enabled: boolean;
  classACadence: string;
  classBCadence: string;
  classCCadence: string;
  lookbackDays: number;
  maxDailyCritical: number;
  updatedBy: string;
  updatedAt: Date;
}

function defaultConfigDto(companyId: string): CyclicCountConfigDto {
  return {
    id: null,
    companyId,
    enabled: DEFAULT_CYCLIC_COUNT_CONFIG.enabled,
    classACadence: DEFAULT_CYCLIC_COUNT_CONFIG.classACadence,
    classBCadence: DEFAULT_CYCLIC_COUNT_CONFIG.classBCadence,
    classCCadence: DEFAULT_CYCLIC_COUNT_CONFIG.classCCadence,
    lookbackDays: DEFAULT_CYCLIC_COUNT_CONFIG.lookbackDays,
    maxDailyCritical: DEFAULT_CYCLIC_COUNT_CONFIG.maxDailyCritical,
    updatedBy: null,
    updatedAt: null,
  };
}

function asCadence(value: string): CyclicCadence {
  return CYCLIC_COUNT_CADENCE_SET.has(value) ? (value as CyclicCadence) : DEFAULT_CYCLIC_COUNT_CONFIG.classACadence;
}

function toConfigDto(row: CyclicCountConfigRow): CyclicCountConfigDto {
  return {
    id: row.id,
    companyId: row.companyId,
    enabled: row.enabled,
    classACadence: asCadence(row.classACadence),
    classBCadence: asCadence(row.classBCadence),
    classCCadence: asCadence(row.classCCadence),
    lookbackDays: Number(row.lookbackDays),
    maxDailyCritical: Number(row.maxDailyCritical),
    updatedBy: row.updatedBy ?? null,
    updatedAt: row.updatedAt ?? null,
  };
}

function validateCadence(value: unknown, field: string): CyclicCadence {
  if (typeof value !== "string" || !CYCLIC_COUNT_CADENCE_SET.has(value)) {
    throw ApiError.badRequest(`${field} debe ser una cadencia válida (${CYCLIC_COUNT_CADENCES.join(", ")}).`);
  }
  return value as CyclicCadence;
}

function validatePositiveInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw ApiError.badRequest(`${field} debe ser un entero mayor a 0.`);
  }
  return value;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validateBusinessDate(value: string): string {
  if (!ISO_DATE_RE.test(value)) {
    throw ApiError.badRequest("businessDate debe tener formato YYYY-MM-DD.");
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw ApiError.badRequest("businessDate no es una fecha válida.");
  }
  return value;
}

export async function getCyclicCountConfig(companyId: string): Promise<CyclicCountConfigDto> {
  const [row] = await db
    .select()
    .from(inventoryCyclicCountConfigs)
    .where(eq(inventoryCyclicCountConfigs.companyId, companyId))
    .limit(1);
  return row ? toConfigDto(row as CyclicCountConfigRow) : defaultConfigDto(companyId);
}

export async function updateCyclicCountConfig(input: {
  companyId: string;
  actorId: string;
  enabled?: boolean;
  classACadence?: CyclicCadence;
  classBCadence?: CyclicCadence;
  classCCadence?: CyclicCadence;
  lookbackDays?: number;
  maxDailyCritical?: number;
  reason?: string | null;
}): Promise<CyclicCountConfigDto> {
  const actorId = input.actorId?.trim();
  if (!actorId) throw ApiError.badRequest("Falta el autor del cambio.");

  if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
    throw ApiError.badRequest("enabled debe ser booleano.");
  }
  if (input.classACadence !== undefined) validateCadence(input.classACadence, "classACadence");
  if (input.classBCadence !== undefined) validateCadence(input.classBCadence, "classBCadence");
  if (input.classCCadence !== undefined) validateCadence(input.classCCadence, "classCCadence");
  if (input.lookbackDays !== undefined) validatePositiveInt(input.lookbackDays, "lookbackDays");
  if (input.maxDailyCritical !== undefined) {
    validatePositiveInt(input.maxDailyCritical, "maxDailyCritical");
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(inventoryCyclicCountConfigs)
      .where(eq(inventoryCyclicCountConfigs.companyId, input.companyId))
      .for("update");
    const previous = existing
      ? toConfigDto(existing as CyclicCountConfigRow)
      : defaultConfigDto(input.companyId);

    const next = {
      enabled: input.enabled ?? previous.enabled,
      classACadence: input.classACadence ?? previous.classACadence,
      classBCadence: input.classBCadence ?? previous.classBCadence,
      classCCadence: input.classCCadence ?? previous.classCCadence,
      lookbackDays: validatePositiveInt(input.lookbackDays ?? previous.lookbackDays, "lookbackDays"),
      maxDailyCritical: validatePositiveInt(
        input.maxDailyCritical ?? previous.maxDailyCritical,
        "maxDailyCritical",
      ),
    };
    const now = new Date();

    const [saved] = existing
      ? await tx
          .update(inventoryCyclicCountConfigs)
          .set({ ...next, updatedBy: actorId, updatedAt: now })
          .where(eq(inventoryCyclicCountConfigs.companyId, input.companyId))
          .returning()
      : await tx
          .insert(inventoryCyclicCountConfigs)
          .values({ companyId: input.companyId, ...next, updatedBy: actorId, updatedAt: now })
          .returning();

    const reason =
      input.reason && input.reason.trim().length >= 4
        ? input.reason.trim()
        : "Actualización de configuración de conteos cíclicos";
    await AuditService.logCriticalConfigChange(
      {
        companyId: input.companyId,
        performedBy: actorId,
        fieldName: "inventory.cyclic_count_config",
        oldValue: existing
          ? {
              enabled: previous.enabled,
              classACadence: previous.classACadence,
              classBCadence: previous.classBCadence,
              classCCadence: previous.classCCadence,
              lookbackDays: previous.lookbackDays,
              maxDailyCritical: previous.maxDailyCritical,
            }
          : null,
        newValue: { ...next, updatedBy: actorId },
        reason,
      },
      tx,
    );

    return toConfigDto(saved as CyclicCountConfigRow);
  });
}

async function loadBranch(companyId: string, branchId: string): Promise<BranchForCyclicCount> {
  const [branch] = await db
    .select({ id: branches.id, managerId: branches.managerId, timezone: branches.timezone })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)))
    .limit(1);
  if (!branch) {
    throw ApiError.notFound("Sucursal no encontrada para la empresa.");
  }
  return {
    id: branch.id,
    managerId: branch.managerId ?? null,
    timezone: branch.timezone ?? null,
  };
}

function resolveBusinessDate(
  requested: string | undefined,
  branch: BranchForCyclicCount,
  now: Date,
): string {
  if (requested) return validateBusinessDate(requested);
  return localDateString(now, branch.timezone);
}

async function buildPreview(params: {
  companyId: string;
  branchId: string;
  businessDate: string;
  config: CyclicCountConfigDto;
  existingRunId?: string | null;
}): Promise<CyclicCountPreview> {
  const startDate = addCalendarDays(params.businessDate, -(params.config.lookbackDays - 1));
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${addCalendarDays(params.businessDate, 1)}T00:00:00.000Z`);
  const monthStart = `${params.businessDate.slice(0, 7)}-01`;
  // Un período semanal o TWICE_WEEKLY puede empezar en el mes anterior
  // (p. ej. sábado 1° cuya semana ISO arrancó el lunes 26). Traemos también
  // esos días para no duplicar una corrida que ya cubrió el período.
  const sixDaysAgo = addCalendarDays(params.businessDate, -6);
  const earliestRelevantRunDate = sixDaysAgo < monthStart ? sixDaysAgo : monthStart;

  const [movementRows, itemRows, runRows] = await Promise.all([
    db
      .select({
        itemId: inventoryMovements.itemId,
        consumedQty: sql<string>`coalesce(sum(-${inventoryMovements.quantityChange}), 0)`,
      })
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.branchId, params.branchId),
          eq(inventoryMovements.type, "USAGE"),
          sql`${inventoryMovements.quantityChange} < 0`,
          gte(inventoryMovements.timestamp, start),
          lt(inventoryMovements.timestamp, end),
        ),
      )
      .groupBy(inventoryMovements.itemId),
    db
      .select({
        id: inventoryItems.id,
        name: inventoryItems.name,
        sku: inventoryItems.sku,
        averageCost: inventoryItems.averageCost,
        lastCost: inventoryItems.lastCost,
        standardCost: inventoryItems.standardCost,
        isHighValue: inventoryItems.isHighValue,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, params.companyId),
          eq(inventoryItems.active, true),
        ),
      ),
    db
      .select({ businessDate: inventoryCyclicCountRuns.businessDate })
      .from(inventoryCyclicCountRuns)
      .where(
        and(
          eq(inventoryCyclicCountRuns.companyId, params.companyId),
          eq(inventoryCyclicCountRuns.branchId, params.branchId),
          gte(inventoryCyclicCountRuns.businessDate, earliestRelevantRunDate),
          lte(inventoryCyclicCountRuns.businessDate, params.businessDate),
        ),
      ),
  ]);

  const consumedByItem = new Map<string, number>();
  for (const row of movementRows) {
    const qty = Number(row.consumedQty ?? 0);
    consumedByItem.set(row.itemId, Number.isFinite(qty) ? Math.max(0, qty) : 0);
  }

  const plan = planCyclicCounts({
    businessDate: params.businessDate,
    existingRunDates: runRows.map((r) => String(r.businessDate).slice(0, 10)),
    config: {
      enabled: params.config.enabled,
      classACadence: params.config.classACadence,
      classBCadence: params.config.classBCadence,
      classCCadence: params.config.classCCadence,
      lookbackDays: params.config.lookbackDays,
      maxDailyCritical: params.config.maxDailyCritical,
    },
    items: itemRows.map((item) => ({
      id: item.id,
      name: item.name,
      sku: item.sku ?? null,
      consumedQuantity: consumedByItem.get(item.id) ?? 0,
      unitCostCents: item.averageCost ?? item.lastCost ?? item.standardCost ?? 0,
      isHighValue: item.isHighValue ?? false,
    })),
  });

  return {
    branchId: params.branchId,
    businessDate: params.businessDate,
    enabled: params.config.enabled,
    config: params.config,
    items: plan.items,
    dueItems: plan.dueItems,
    dueItemIds: plan.dueItemIds,
    existingRunId: params.existingRunId ?? null,
  };
}

/** Preview de SKU debidos para una sucursal/fecha, sin escribir nada. */
export async function previewCyclicCount(params: {
  companyId: string;
  branchId: string;
  businessDate?: string;
  now?: Date;
}): Promise<CyclicCountPreview> {
  const branch = await loadBranch(params.companyId, params.branchId);
  const config = await getCyclicCountConfig(params.companyId);
  const businessDate = resolveBusinessDate(params.businessDate, branch, params.now ?? new Date());
  const [existingRun] = await db
    .select({ id: inventoryCyclicCountRuns.id })
    .from(inventoryCyclicCountRuns)
    .where(
      and(
        eq(inventoryCyclicCountRuns.companyId, params.companyId),
        eq(inventoryCyclicCountRuns.branchId, params.branchId),
        eq(inventoryCyclicCountRuns.businessDate, businessDate),
      ),
    )
    .limit(1);
  return buildPreview({
    companyId: params.companyId,
    branchId: params.branchId,
    businessDate,
    config,
    existingRunId: existingRun?.id ?? null,
  });
}

/**
 * Crea a lo más un conteo cíclico para la sucursal y fecha de negocio.
 * Idempotente: si ya existe un run para esa fecha devuelve `ALREADY_RUN` sin
 * crear otra instancia de conteo. La ausencia de gerente no lanza: devuelve
 * `NO_MANAGER` para que el cron continúe con las demás sucursales.
 */
export async function createCyclicCountForBranch(params: {
  companyId: string;
  branchId: string;
  businessDate?: string;
  now?: Date;
}): Promise<CreateCyclicCountResult> {
  const branch = await loadBranch(params.companyId, params.branchId);
  const config = await getCyclicCountConfig(params.companyId);
  const businessDate = resolveBusinessDate(params.businessDate, branch, params.now ?? new Date());

  if (!config.enabled) {
    return { status: "DISABLED", branchId: params.branchId, businessDate };
  }

  const [existingRun] = await db
    .select({
      id: inventoryCyclicCountRuns.id,
      workflowInstanceId: inventoryCyclicCountRuns.workflowInstanceId,
      itemIds: inventoryCyclicCountRuns.itemIds,
    })
    .from(inventoryCyclicCountRuns)
    .where(
      and(
        eq(inventoryCyclicCountRuns.companyId, params.companyId),
        eq(inventoryCyclicCountRuns.branchId, params.branchId),
        eq(inventoryCyclicCountRuns.businessDate, businessDate),
      ),
    )
    .limit(1);
  if (existingRun) {
    return {
      status: "ALREADY_RUN",
      branchId: params.branchId,
      businessDate,
      runId: existingRun.id,
      workflowInstanceId: existingRun.workflowInstanceId,
      itemIds: Array.isArray(existingRun.itemIds) ? existingRun.itemIds : [],
    };
  }

  if (!branch.managerId) {
    return { status: "NO_MANAGER", branchId: params.branchId, businessDate };
  }

  const preview = await buildPreview({
    companyId: params.companyId,
    branchId: params.branchId,
    businessDate,
    config,
  });
  if (preview.dueItemIds.length === 0) {
    return {
      status: "NO_DUE_ITEMS",
      branchId: params.branchId,
      businessDate,
      dueItemIds: [],
    };
  }

  const created = await StockCountService.createStockCountInstance({
    companyId: params.companyId,
    branchId: params.branchId,
    assigneeId: branch.managerId,
    itemIds: preview.dueItemIds,
  });
  const instanceId = created?.instance?.id;
  if (!instanceId) {
    throw new Error("No se pudo crear la instancia de conteo cíclico.");
  }

  const [run] = await db
    .insert(inventoryCyclicCountRuns)
    .values({
      companyId: params.companyId,
      branchId: params.branchId,
      businessDate,
      workflowInstanceId: instanceId,
      itemIds: preview.dueItemIds,
    })
    .onConflictDoNothing()
    .returning();

  if (!run) {
    return {
      status: "ALREADY_RUN",
      branchId: params.branchId,
      businessDate,
      workflowInstanceId: instanceId,
      itemIds: preview.dueItemIds,
    };
  }

  return {
    status: "CREATED",
    branchId: params.branchId,
    businessDate,
    runId: run.id,
    workflowInstanceId: instanceId,
    itemIds: preview.dueItemIds,
    dueItemIds: preview.dueItemIds,
  };
}

/**
 * Barrido diario del cron: empresas `ACTIVE` × sucursales activas.
 * Un fallo en una sucursal se registra y no detiene a las demás.
 */
export async function runCyclicCountsForAllCompanies(options?: {
  now?: Date;
}): Promise<CyclicCountCronSummary> {
  const now = options?.now ?? new Date();
  const summary: CyclicCountCronSummary = {
    companies: 0,
    branches: 0,
    created: 0,
    alreadyRun: 0,
    skippedNoManager: 0,
    skippedNoDue: 0,
    disabled: 0,
    failed: 0,
    results: [],
    failures: [],
  };

  const activeCompanies = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.billingStatus, "ACTIVE"));
  summary.companies = activeCompanies.length;

  for (const company of activeCompanies) {
    const companyBranches = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.companyId, company.id), eq(branches.active, true)));

    for (const branch of companyBranches) {
      summary.branches++;
      try {
        const result = await createCyclicCountForBranch({
          companyId: company.id,
          branchId: branch.id,
          now,
        });
        summary.results.push({ companyId: company.id, ...result });
        if (result.status === "CREATED") summary.created++;
        else if (result.status === "ALREADY_RUN") summary.alreadyRun++;
        else if (result.status === "NO_MANAGER") summary.skippedNoManager++;
        else if (result.status === "NO_DUE_ITEMS") summary.skippedNoDue++;
        else summary.disabled++;
      } catch (error) {
        summary.failed++;
        summary.failures.push({
          companyId: company.id,
          branchId: branch.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return summary;
}
