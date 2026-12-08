import { NextRequest } from "next/server";
import { withCompanyContext } from "@/lib/db/tenant-context";
import {
  eq,
  and,
  asc,
  desc,
  gte,
  lte,
  ilike,
  or,
  inArray,
  isNull,
  sql,
} from "drizzle-orm";
import {
  inventoryWaste,
  inventoryWasteReasonEnum,
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  branches,
  users,
  recipes,
  recipeItems,
} from "@/lib/db/schema";
import { AuditService } from "@/lib/services/audit-service";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import { initialApprovalStatus } from "@/lib/inventory/waste-approval";
import { compareYield } from "@/lib/inventory/waste-yield";
import { wasteLossEligible } from "@/lib/inventory/waste-kpi";
import { formatQty } from "@/lib/utils";
import {
  explodeRecipeWasteWithFefo,
  RECIPE_WASTE_ORIGIN,
} from "@/lib/services/recipe-waste-service";

type WasteReason = (typeof inventoryWasteReasonEnum.enumValues)[number];

/**
 * Códigos de error estables del módulo de mermas. La UI (T6) se apoya en
 * `error.details.code` — nunca en substrings del mensaje — así que estos
 * strings son contrato entre la API y el formulario.
 */
const WASTE_ERROR_CODES = {
  /** Se intentó dar de baja más cantidad de la que queda en el lote. */
  OVER_QUANTITY: "OVER_QUANTITY",
  /** El lote no existe o no pertenece al tenant — 404 a propósito (no filtrar). */
  BATCH_NOT_FOUND: "BATCH_NOT_FOUND",
  /** Usuario con rol de sucursal (GERENTE/SUPERVISOR) escribiendo en otra. */
  BRANCH_FORBIDDEN: "BRANCH_FORBIDDEN",
  /** Datos de merma por preparación incompletos o inconsistentes (Task 11). */
  PREPARATION_INVALID: "PREPARATION_INVALID",
} as const;

/**
 * GET /api/inventory/waste — historial de mermas del tenant.
 *
 * `branchId` (query) pasa por `enforceBranchScope`: GERENTE/SUPERVISOR quedan
 * clavados a su sucursal; ADMIN/SUPER_ADMIN pueden pedir cualquiera del tenant.
 * Un `branchId` de otro tenant es 404, no 403, para no filtrar existencia.
 */
export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId");

  const tenantBranchIds = (
    await withCompanyContext({ companyId: auth.tenantId, actorId: auth.user.id }, (tx) =>
      tx
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.companyId, auth.tenantId))
    )
  ).map((b) => b.id);

  if (requestedBranchId && !tenantBranchIds.includes(requestedBranchId)) {
    throw ApiError.notFound("Sucursal no encontrada");
  }

  const alcance = resolveBranchScope(
    auth.user.role as never,
    auth.user.branchId,
    requestedBranchId
  );

  // Un rol de sucursal SIN sucursal asignada no ve las mermas del grupo: antes
  // ese caso caía en el mismo `null` que "todas" y se saltaba el filtro. El POST
  // de esta misma ruta ya cerraba por su cuenta (línea ~159); esto arregla solo
  // la lectura.
  if (alcance.kind === "NONE") {
    // Misma forma que la respuesta con datos, para que el cliente no tenga dos contratos.
    return ApiHandler.success({
      waste: [],
      total: 0,
      summary: { count: 0, trueWasteLossCents: 0, totalLossCents: 0, byReason: [] },
    });
  }

  const effectiveBranchId = alcance.kind === "BRANCH" ? alcance.branchId : null;

  const conditions = [eq(inventoryWaste.companyId, auth.tenantId)];
  if (effectiveBranchId) {
    conditions.push(eq(inventoryWaste.branchId, effectiveBranchId));
  }

  // --- Filtros del historial (plan-mermas-historial Task 1) -------------------
  // `from`/`to` como días de calendario locales (`to` inclusivo hasta el último
  // ms del día); `limit` topado en 200.
  const fromDate = parseDateParam(searchParams.get("from"), "from");
  if (fromDate) conditions.push(gte(inventoryWaste.recordedAt, fromDate));

  const toDate = parseDateParam(searchParams.get("to"), "to", true);
  if (toDate) conditions.push(lte(inventoryWaste.recordedAt, toDate));

  const reasonParam = searchParams.get("reason");
  if (reasonParam) {
    if (!(inventoryWasteReasonEnum.enumValues as readonly string[]).includes(reasonParam)) {
      throw ApiError.badRequest(`Motivo de merma inválido: ${reasonParam}`);
    }
    conditions.push(eq(inventoryWaste.reason, reasonParam as WasteReason));
  }

  const originParam = searchParams.get("origin");
  if (originParam) {
    // `manual` = captura por formulario/API, donde origin es NULL (los tres
    // valores nombrados los escriben los extractores de workflow).
    if (originParam === "manual") {
      conditions.push(isNull(inventoryWaste.origin));
    } else {
      conditions.push(eq(inventoryWaste.origin, originParam));
    }
  }

  // Categoría y búsqueda viven en `inventory_items`: los aggregates de abajo
  // necesitan el mismo join para respetar exactamente los mismos filtros.
  const categoryParam = searchParams.get("category");
  if (categoryParam) {
    conditions.push(eq(inventoryItems.category, categoryParam));
  }

  const q = searchParams.get("q")?.trim();
  if (q) {
    conditions.push(
      or(ilike(inventoryItems.name, `%${q}%`), ilike(inventoryItems.sku, `%${q}%`))!
    );
  }

  const limit = Math.min(Number(searchParams.get("limit")) || 50, 200);
  const offset = Number(searchParams.get("offset")) || 0;

  // Resumen y conteo con los MISMOS filtros que la lista (join a ítems incluido):
  // los totales no deben cambiar al paginar. STAFF/COURTESY son consumo interno,
  // no merma real (OQ-1, mismo criterio que inventory-reports-service). Las
  // PENDING_APPROVAL/REJECTED tampoco suman: aún no son consumo aceptado o
  // jamás lo serán (Task 3 §8.1, criterio único en waste-kpi).
  const itemJoin = eq(inventoryWaste.itemId, inventoryItems.id);
  const eligible = [wasteLossEligible];

  const { agg, byReasonRows, rows } = await withCompanyContext(
    { companyId: auth.tenantId, branchId: effectiveBranchId, actorId: auth.user.id },
    async (tx) => {
      const [agg] = await tx
        .select({
          count: sql<number>`count(*)`,
          totalLossCents: sql<string>`coalesce(sum(case when ${wasteLossEligible} then ${inventoryWaste.totalLoss} else 0 end), 0)`,
          trueWasteLossCents: sql<string>`coalesce(sum(case when ${inventoryWaste.reason} not in ('STAFF', 'COURTESY') and ${wasteLossEligible} then ${inventoryWaste.totalLoss} else 0 end), 0)`,
        })
        .from(inventoryWaste)
        .leftJoin(inventoryItems, itemJoin)
        .where(and(...conditions));

      const byReasonRows = await tx
        .select({
          reason: inventoryWaste.reason,
          entries: sql<number>`count(*)`,
          lossCents: sql<string>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
        })
        .from(inventoryWaste)
        .leftJoin(inventoryItems, itemJoin)
        .where(and(...conditions, ...eligible))
        .groupBy(inventoryWaste.reason);

      const rows = await tx
        .select({
          waste: inventoryWaste,
          item: {
            id: inventoryItems.id,
            name: inventoryItems.name,
            sku: inventoryItems.sku,
            unit: inventoryItems.unit,
            category: inventoryItems.category,
          },
          batch: {
            id: inventoryBatches.id,
            lotNumber: inventoryBatches.lotNumber,
            expirationDate: inventoryBatches.expirationDate,
          },
          recipe: {
            id: recipes.id,
            name: recipes.name,
          },
          recordedByUser: {
            id: users.id,
            name: users.name,
          },
        })
        .from(inventoryWaste)
        .leftJoin(inventoryItems, itemJoin)
        .leftJoin(inventoryBatches, eq(inventoryWaste.batchId, inventoryBatches.id))
        .leftJoin(recipes, eq(inventoryWaste.recipeId, recipes.id))
        .leftJoin(users, eq(inventoryWaste.recordedBy, users.id))
        .where(and(...conditions))
        .orderBy(desc(inventoryWaste.recordedAt))
        .limit(limit)
        .offset(offset);

      return { agg, byReasonRows, rows };
    }
  );

  // `quantity` es numeric → string en TS; la UI la recibe como número (patrón T4).
  // Igual con count(*)/sum(): bigint/numeric llegan como string desde pg.
  const waste = rows.map((row) => ({
    ...row,
    waste: { ...row.waste, quantity: Number(row.waste.quantity) },
  }));

  const total = Number(agg?.count ?? 0);
  return ApiHandler.success({
    waste,
    total,
    limit,
    offset,
    summary: {
      count: total,
      trueWasteLossCents: Number(agg?.trueWasteLossCents ?? 0),
      totalLossCents: Number(agg?.totalLossCents ?? 0),
      byReason: byReasonRows
        .map((r) => ({
          reason: r.reason,
          entries: Number(r.entries),
          lossCents: Number(r.lossCents),
        }))
        .sort((a, b) => b.lossCents - a.lossCents),
    },
  });
});

/**
 * Parsea un parámetro de fecha. Una fecha suelta `YYYY-MM-DD` es un día de
 * calendario LOCAL, no medianoche UTC: `new Date("2026-08-24")` parsea como
 * UTC y en husos negativos (todo LATAM) cae en el día anterior local, así
 * que encimar `setHours(23:59:59)` sobre eso recorta la ventana y `to=hoy`
 * termina EXCLUYENDO la tarde completa. Con fecha+hora ISO se respeta tal
 * cual. Fecha inválida → 400 explícito, no filtro silenciosamente roto.
 */
function parseDateParam(raw: string | null, name: string, endOfDay = false): Date | null {
  if (!raw) return null;
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const d = bare
    ? new Date(Number(bare[1]), Number(bare[2]) - 1, Number(bare[3]))
    : new Date(raw);
  if (Number.isNaN(d.getTime())) {
    throw ApiError.badRequest(`Fecha inválida en '${name}': ${raw}`);
  }
  if (endOfDay) d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * POST /api/inventory/waste — registrar una merma.
 *
 * Multi-tenant y decimal-safe:
 * - `companyId`/`recordedBy` salen SOLO de la sesión (`withTenantAuth`).
 * - `branchId` del body pasa por `enforceBranchScope`; GERENTE/SUPERVISOR
 *   escribiendo en otra sucursal → 403. Sucursal ajena al tenant → 404.
 * - El lote se busca scopeado al tenant (vía sus sucursales): un id de otro
 *   tenant → 404, no 403 (la ruta anterior filtraba solo por id — fuga
 *   cross-tenant).
 * - `quantity` es numeric(12,4): string en TS en la frontera DB.
 * - `totalLoss` se deriva del costo unitario YA redondeado a centavos, para
 *   que cualquier recomputación aguas abajo (quantity × costPerUnit) devuelva
 *   exactamente lo guardado — sin deriva de un centavo por decimales editados.
 */
export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    throw ApiError.badRequest("Cuerpo de la petición inválido");
  }

  const { batchId, itemId, unit, reason, notes } = body;
  const targetType = body.targetType === "RECIPE" ? "RECIPE" : "ITEM";
  const requestedBranchId = typeof body.branchId === "string" ? body.branchId : null;

  // --- Validación común de cantidad, motivo y sucursal -----------------------
  const qty = Number(body.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw ApiError.badRequest("La cantidad debe ser un número mayor a 0");
  }

  if (typeof reason !== "string" || !(inventoryWasteReasonEnum.enumValues as readonly string[]).includes(reason)) {
    throw ApiError.badRequest(`Motivo de merma inválido: ${String(reason)}`);
  }

  if (!requestedBranchId) {
    throw ApiError.badRequest("Falta campo obligatorio: branchId");
  }

  // Task 3 (§8.1): STAFF/COURTESY nacen PENDING_APPROVAL — sin baja de lote ni
  // movimiento. El descuento ocurre sólo cuando un GERENTE+ aprueba.
  const approvalStatus = initialApprovalStatus(reason);

  // --- Sucursal: tenancy + scope por rol --------------------------------------
  const tenantBranchIds = (
    await withCompanyContext({ companyId: auth.tenantId, actorId: auth.user.id }, (tx) =>
      tx
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.companyId, auth.tenantId))
    )
  ).map((b) => b.id);

  if (!tenantBranchIds.includes(requestedBranchId)) {
    throw ApiError.notFound("Sucursal no encontrada");
  }

  const effectiveBranchId = enforceBranchScope(
    auth.user.role as never,
    auth.user.branchId,
    requestedBranchId
  );
  if (effectiveBranchId !== requestedBranchId) {
    throw ApiError.forbidden("Solo puedes registrar mermas en tu sucursal", {
      code: WASTE_ERROR_CODES.BRANCH_FORBIDDEN,
    });
  }

  // --- Modo RECIPE (QSR-INV-05 / Task 7): merma de platillo terminado --------
  if (targetType === "RECIPE") {
    const rawRecipeId = typeof body.recipeId === "string" ? body.recipeId.trim() : "";
    if (!rawRecipeId) {
      throw ApiError.badRequest("Selecciona un platillo o receta para registrar la merma");
    }
    if (reason === "PREPARATION") {
      throw ApiError.badRequest(
        "La merma por preparación aplica a insumos crudos con rendimiento, no a platillo terminado",
        { code: WASTE_ERROR_CODES.PREPARATION_INVALID },
      );
    }

    const committed = await withCompanyContext(
      { companyId: auth.tenantId, branchId: effectiveBranchId, actorId: auth.user.id },
      async (tx) => {
        const [recipe] = await tx
          .select({
            id: recipes.id,
            name: recipes.name,
            unit: recipes.unit,
            calculatedCost: recipes.calculatedCost,
          })
          .from(recipes)
          .where(and(eq(recipes.id, rawRecipeId), eq(recipes.companyId, auth.tenantId)))
          .limit(1);

        if (!recipe) {
          throw ApiError.notFound("No se encontró la receta");
        }

        const effectiveUnit =
          typeof unit === "string" && unit.trim() ? unit.trim() : (recipe.unit || "PORTION");
        const estimatedUnitCostCents =
          typeof recipe.calculatedCost === "number" && recipe.calculatedCost > 0
            ? recipe.calculatedCost
            : null;
        const estimatedTotalLossCents =
          estimatedUnitCostCents !== null ? Math.round(qty * estimatedUnitCostCents) : null;
        const cleanNotes = typeof notes === "string" && notes.trim() ? notes.trim() : null;

        const [created] = await tx
          .insert(inventoryWaste)
          .values({
            companyId: auth.tenantId,
            branchId: effectiveBranchId,
            batchId: null,
            itemId: null,
            recipeId: recipe.id,
            quantity: String(qty),
            unit: effectiveUnit,
            reason: reason as WasteReason,
            origin: RECIPE_WASTE_ORIGIN,
            costPerUnit: estimatedUnitCostCents,
            totalLoss: estimatedTotalLossCents,
            recordedBy: auth.user.id,
            recordedAt: new Date(),
            notes: cleanNotes,
            approvalStatus,
          })
          .returning();

        let deductions: Awaited<ReturnType<typeof explodeRecipeWasteWithFefo>>["deductions"] = [];
        let finalWaste = created;

        if (approvalStatus === "AUTO") {
          const exploded = await explodeRecipeWasteWithFefo(tx, {
            companyId: auth.tenantId,
            branchId: effectiveBranchId,
            recipeId: recipe.id,
            quantity: qty,
            reason,
            wasteId: created.id,
            actorId: auth.user.id,
          });
          deductions = exploded.deductions;

          const [updated] = await tx
            .update(inventoryWaste)
            .set({
              costPerUnit: exploded.costPerUnitCents,
              totalLoss: exploded.totalLossCents,
            })
            .where(eq(inventoryWaste.id, created.id))
            .returning();
          finalWaste = updated ?? created;
        }

        await AuditService.logCriticalInventoryAction(
          {
            companyId: auth.tenantId,
            branchId: effectiveBranchId,
            action: "CREATE",
            entityType: "WASTE",
            entityId: finalWaste.id,
            newValue: {
              targetType: "RECIPE",
              recipeId: recipe.id,
              recipeName: recipe.name,
              quantity: qty,
              unit: effectiveUnit,
              reason,
              approvalStatus,
              deductionsCount: deductions.length,
            },
            performedBy: auth.user.id,
            reason: cleanNotes && cleanNotes.length >= 4 ? cleanNotes : `Merma platillo: ${reason}`,
          },
          tx,
        );

        return { waste: finalWaste, deductions };
      }
    );

    return ApiHandler.success({
      waste: { ...committed.waste, quantity: Number(committed.waste.quantity) },
      deductions: committed.deductions,
      updatedStock: null,
    });
  }

  // --- Modo ITEM (insumo crudo) -----------------------------------------------
  if (
    typeof itemId !== "string" ||
    !itemId ||
    typeof unit !== "string" ||
    !unit
  ) {
    throw ApiError.badRequest(
      "Faltan campos obligatorios: branchId, itemId, unit y reason"
    );
  }

  // --- Costos: centavos, sin deriva por decimales editados ----------------------
  const rawRecipeId = typeof body.recipeId === "string" && body.recipeId ? body.recipeId : null;
  const processedRaw = Number(body.processedQuantity);
  const hasProcessed = Number.isFinite(processedRaw) && processedRaw > 0;

  if (rawRecipeId && reason !== "PREPARATION") {
    throw ApiError.badRequest(
      "La receta y la cantidad procesada solo aplican a la merma por preparación",
      { code: WASTE_ERROR_CODES.PREPARATION_INVALID }
    );
  }

  const costPerUnitRaw = Number(body.costPerUnit);
  const hasCost = Number.isFinite(costPerUnitRaw) && costPerUnitRaw > 0;
  const costPerUnitCents = hasCost ? Math.round(costPerUnitRaw * 100) : null;
  const totalLossRaw = Number(body.totalLoss);
  const hasTotalLoss = Number.isFinite(totalLossRaw) && totalLossRaw > 0;
  const totalLossCents =
    costPerUnitCents !== null
      ? Math.round(qty * costPerUnitCents)
      : hasTotalLoss
        ? Math.round(totalLossRaw * 100)
        : null;

  const { waste, batch, updatedStock } = await withCompanyContext(
    { companyId: auth.tenantId, branchId: effectiveBranchId, actorId: auth.user.id },
    async (tx) => {
      let batch: {
        id: string;
        itemId: string;
        branchId: string;
        currentQuantity: string;
        status: typeof inventoryBatches.$inferSelect.status;
      } | null = null;

      if (batchId) {
        const found = await tx
          .select({
            id: inventoryBatches.id,
            itemId: inventoryBatches.itemId,
            branchId: inventoryBatches.branchId,
            currentQuantity: inventoryBatches.currentQuantity,
            status: inventoryBatches.status,
          })
          .from(inventoryBatches)
          .where(
            and(
              eq(inventoryBatches.id, batchId as string),
              inArray(inventoryBatches.branchId, tenantBranchIds)
            )
          )
          .limit(1);

        batch = found[0] ?? null;

        if (!batch) {
          throw ApiError.notFound("No se encontró el lote", {
            code: WASTE_ERROR_CODES.BATCH_NOT_FOUND,
          });
        }

        if (batch.branchId !== effectiveBranchId) {
          throw ApiError.badRequest("El lote no pertenece a esta sucursal");
        }
        if (batch.itemId !== itemId) {
          throw ApiError.badRequest("El lote no corresponde al producto seleccionado");
        }
        if (qty > Number(batch.currentQuantity)) {
          throw ApiError.badRequest(
            `Solo quedan ${formatQty(batch.currentQuantity)} ${unit} en este lote`,
            {
              code: WASTE_ERROR_CODES.OVER_QUANTITY,
              maxQuantity: formatQty(batch.currentQuantity),
            }
          );
        }
      }

      let recipeId: string | null = null;
      let processedQuantity: number | null = null;
      let expectedQuantity: number | null = null;
      let yieldFlagged = false;

      if (reason === "PREPARATION" && rawRecipeId) {
        if (!hasProcessed) {
          throw ApiError.badRequest(
            "Indica cuánto se procesó en bruto para comparar contra el rendimiento de la ficha",
            { code: WASTE_ERROR_CODES.PREPARATION_INVALID }
          );
        }

        const [recipe] = await tx
          .select({ id: recipes.id })
          .from(recipes)
          .where(and(eq(recipes.id, rawRecipeId), eq(recipes.companyId, auth.tenantId)))
          .limit(1);
        if (!recipe) throw ApiError.notFound("No se encontró la receta");

        const [line] = await tx
          .select({ yieldPercent: recipeItems.yieldPercent })
          .from(recipeItems)
          .where(and(eq(recipeItems.recipeId, recipe.id), eq(recipeItems.itemId, itemId)))
          .limit(1);
        if (!line) {
          throw ApiError.badRequest("El insumo no forma parte de esa receta", {
            code: WASTE_ERROR_CODES.PREPARATION_INVALID,
          });
        }

        const comparison = compareYield({
          processedQuantity: processedRaw,
          actualWaste: qty,
          yieldPercent: line.yieldPercent,
        });

        recipeId = recipe.id;
        processedQuantity = processedRaw;
        expectedQuantity = Number(comparison.expectedQuantity.toFixed(4));
        yieldFlagged = comparison.flagged;
      }

      let updatedStock: number | null = null;
      const fefoDeductions: Array<{ batchId: string; deducted: number }> = [];

      if (approvalStatus === "AUTO") {
        if (batch) {
          const newQuantity = Number(batch.currentQuantity) - qty;
          const roundedNew = Number(newQuantity.toFixed(4));
          await tx
            .update(inventoryBatches)
            .set({
              currentQuantity: String(newQuantity),
              status: roundedNew === 0 ? "DEPLETED" : batch.status,
              updatedAt: new Date(),
            })
            .where(eq(inventoryBatches.id, batch.id));
          updatedStock = roundedNew;
          fefoDeductions.push({ batchId: batch.id, deducted: qty });
        } else {
          // FEFO deduction across AVAILABLE batches with FOR UPDATE lock so kardex and live batch stock stay aligned
          const candidateBatches = await tx
            .select()
            .from(inventoryBatches)
            .where(
              and(
                eq(inventoryBatches.branchId, effectiveBranchId),
                eq(inventoryBatches.itemId, itemId),
                eq(inventoryBatches.status, "AVAILABLE"),
                sql`${inventoryBatches.currentQuantity}::numeric > 0`
              )
            )
            .orderBy(
              sql`${inventoryBatches.expirationDate} ASC NULLS LAST`,
              asc(inventoryBatches.createdAt)
            )
            .for("update");

          let remaining = qty;
          for (const cand of candidateBatches) {
            if (remaining <= 0) break;
            const avail = Number(cand.currentQuantity);
            if (avail <= 0) continue;
            const take = Math.min(avail, remaining);
            const nextQty = Math.max(0, Number((avail - take).toFixed(4)));
            await tx
              .update(inventoryBatches)
              .set({
                currentQuantity: String(nextQty),
                status: nextQty === 0 ? "DEPLETED" : cand.status,
                updatedAt: new Date(),
              })
              .where(eq(inventoryBatches.id, cand.id));
            fefoDeductions.push({ batchId: cand.id, deducted: take });
            remaining = Math.max(0, Number((remaining - take).toFixed(4)));
          }
          updatedStock = remaining === 0 ? 0 : -remaining;
        }
      }

      const [created] = await tx
        .insert(inventoryWaste)
        .values({
          companyId: auth.tenantId,
          branchId: effectiveBranchId,
          batchId: batch?.id ?? null,
          itemId,
          quantity: String(qty),
          unit,
          reason: reason as WasteReason,
          costPerUnit: costPerUnitCents,
          totalLoss: totalLossCents,
          recordedBy: auth.user.id,
          recordedAt: new Date(),
          notes: typeof notes === "string" && notes ? notes : null,
          approvalStatus,
          recipeId,
          processedQuantity: processedQuantity !== null ? String(processedQuantity) : null,
          expectedQuantity: expectedQuantity !== null ? String(expectedQuantity) : null,
          yieldFlagged,
        })
        .returning();

      const consumoInterno = reason === "STAFF" || reason === "COURTESY";
      if (approvalStatus === "AUTO") {
        const movementReason = consumoInterno
          ? reason === "STAFF"
            ? "Consumo de Personal"
            : "Cortesía a Cliente"
          : `WASTE: ${reason}`;
        const movementType = consumoInterno ? "USAGE" : "WASTE";

        if (fefoDeductions.length > 0) {
          for (const d of fefoDeductions) {
            await tx.insert(inventoryMovements).values({
              branchId: effectiveBranchId,
              itemId,
              batchId: d.batchId,
              type: movementType,
              quantityChange: String(-d.deducted),
              reason: movementReason,
              performedBy: auth.user.id,
              timestamp: new Date(),
            });
          }
          const deductedTotal = fefoDeductions.reduce((acc, d) => acc + d.deducted, 0);
          const unallocated = Number((qty - deductedTotal).toFixed(4));
          if (unallocated > 0) {
            await tx.insert(inventoryMovements).values({
              branchId: effectiveBranchId,
              itemId,
              batchId: null,
              type: movementType,
              quantityChange: String(-unallocated),
              reason: movementReason,
              performedBy: auth.user.id,
              timestamp: new Date(),
            });
          }
        } else {
          await tx
            .insert(inventoryMovements)
            .values({
              branchId: effectiveBranchId,
              itemId,
              batchId: batch?.id ?? null,
              type: movementType,
              quantityChange: String(-qty),
              reason: movementReason,
              performedBy: auth.user.id,
              timestamp: new Date(),
            });
        }
      }

      return { waste: created, batch, updatedStock };
    }
  );

  AuditService.logInventoryAction({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    action: "CREATE",
    entityType: "WASTE",
    entityId: waste.id,
    newValue: { itemId, quantity: qty, unit, reason, notes, approvalStatus },
    performedBy: auth.user.id,
    reason: `Waste: ${reason}`,
    metadata: {
      batchId: batch?.id ?? null,
      costPerUnit: body.costPerUnit,
      totalLoss: body.totalLoss,
      notes,
    },
  });

  return ApiHandler.success({
    waste: { ...waste, quantity: Number(waste.quantity) },
    updatedStock,
  });
});
