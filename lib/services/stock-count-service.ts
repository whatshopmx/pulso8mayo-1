// lib/services/stock-count-service.ts
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { inventoryItems, inventoryBatches, inventoryMovements, storageLocations, workflowTemplates, workflowInstances, workflowInstanceSteps, users, branches } from "@/lib/db/schema";
import { eq, and, sql, desc, asc, inArray, gt } from "drizzle-orm";
import { ApiError } from "@/lib/api/error";
import {
  extractAlternateUnitsForBase,
  normalizeStockCount,
  stockCountTotals,
  stockCountRowKey,
  type StockCountRow,
} from "@/lib/workflows/stock-count-grid";
import { loadTenantUnitConversions } from "./recipe-cost-engine";
import { InventoryService } from "./inventory-service";
import { AuditService } from "./audit-service";
import { lockAndEvaluateBatchForOvercount } from "./receiving-overcount-service";
import { NotificationDispatcher } from "./notification-dispatcher";
import { templateLibrary } from "@/templates";
import { CATEGORIES } from "@/lib/inventory/constants";

const STOCK_COUNT_EPS = 0.00005;

export interface ApplyStockCountOptions {
  expectedVersion?: number;
  expectedFingerprint?: string;
  reason?: string;
}

/** Huella determinista de la versión revisada del conteo (INV-03). */
export function computeStockCountReviewFingerprint(
  rows: Array<{
    itemId: string;
    batchId?: string | null;
    systemQuantity: number;
    physicalQuantity: number;
    variance: number;
  }>,
): string {
  const canonical = [...rows]
    .map((r) => ({
      itemId: r.itemId,
      batchId: r.batchId ?? null,
      systemQuantity: roundQty(r.systemQuantity),
      physicalQuantity: roundQty(r.physicalQuantity),
      variance: roundQty(r.variance),
    }))
    .sort((a, b) =>
      `${a.itemId}:${a.batchId ?? ""}`.localeCompare(`${b.itemId}:${b.batchId ?? ""}`),
    );
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

type CompletionTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const STOCK_COUNT_TEMPLATE_NAME = "Conteo de Inventario";

export const DEFAULT_CATEGORIES = CATEGORIES.map((c) => ({
  id: c.value.toLowerCase().replace(/\s+\//g, "").replace(/\s+/g, "-"),
  name: c.label,
  value: c.value,
}));

/**
 * Redondea a la escala de `stock_counts.counted_quantity` — numeric(12,4).
 * Devuelve 0 para valores no numéricos (un paso sin capturar, texto libre).
 */
export function roundQty(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10000) / 10000;
}

export interface StockCountScopeDescriptor {
  categories: string[];
  storageLocationId?: string | null;
}

/**
 * QSR-INV-06 (Task 9): determina si dos conteos activos de la misma sucursal
 * se traslapan. Dos áreas disjuntas (p. ej. distinta categoría o distinta
 * ubicación física) pueden contarse en paralelo por dos usuarios.
 *
 * Fail-closed: si un conteo legado no declaró categorías, se asume traslape
 * contra cualquier otro conteo de la sucursal.
 */
export function stockCountScopesOverlap(
  existing: StockCountScopeDescriptor,
  incoming: StockCountScopeDescriptor,
): boolean {
  const existingCats = existing.categories.map((c) => c.trim().toLowerCase()).filter(Boolean);
  const incomingCats = incoming.categories.map((c) => c.trim().toLowerCase()).filter(Boolean);

  // Conteo legado sin categorías conocidas -> bloquear por seguridad
  if (existingCats.length === 0 || incomingCats.length === 0) {
    return true;
  }

  const incomingSet = new Set(incomingCats);
  const categoriesIntersect = existingCats.some((c) => incomingSet.has(c));
  if (!categoriesIntersect) {
    return false;
  }

  const locA = existing.storageLocationId?.trim() || null;
  const locB = incoming.storageLocationId?.trim() || null;
  // Si cualquiera cubre toda la sucursal (null) o ambos apuntan a la misma ubicación -> traslape
  return locA === null || locB === null || locA === locB;
}

export class StockCountService {
  static async getCountRows(
    companyId: string,
    branchId: string,
    category: string,
    highValueOnly = false,
    storageLocationId?: string,
  ): Promise<StockCountRow[]> {
    const branch = await db.query.branches.findFirst({
      where: and(eq(branches.id, branchId), eq(branches.companyId, companyId)),
      columns: { id: true },
    });
    if (!branch) throw ApiError.badRequest('La sucursal no pertenece a tu empresa.');
    const joinConditions = and(
      eq(inventoryBatches.itemId, inventoryItems.id),
      eq(inventoryBatches.branchId, branchId),
      eq(inventoryBatches.status, 'AVAILABLE'),
      storageLocationId ? eq(inventoryBatches.storageLocationId, storageLocationId) : undefined,
    );
    const baseSelect = db.select({
      itemId: inventoryItems.id, name: inventoryItems.name, sku: inventoryItems.sku,
      unit: inventoryItems.unit, batchId: inventoryBatches.id,
      lotNumber: inventoryBatches.lotNumber, expirationDate: inventoryBatches.expirationDate,
      quantity: inventoryBatches.currentQuantity,
      storageLocationName: storageLocations.name,
    }).from(inventoryItems);
    const joined = (storageLocationId
      ? baseSelect.innerJoin(inventoryBatches, joinConditions)
      : baseSelect.leftJoin(inventoryBatches, joinConditions))
      .leftJoin(storageLocations, eq(inventoryBatches.storageLocationId, storageLocations.id));
    const [rows, conversions] = await Promise.all([
      joined.where(and(
        eq(inventoryItems.companyId, companyId), eq(inventoryItems.active, true),
        eq(inventoryItems.category, category),
        highValueOnly ? eq(inventoryItems.isHighValue, true) : undefined,
      )).orderBy(
        sql`${storageLocations.sortOrder} ASC NULLS LAST`,
        sql`${inventoryItems.shelfSortOrder} ASC NULLS LAST`,
        asc(inventoryItems.name),
        asc(inventoryBatches.expirationDate),
        asc(inventoryBatches.id),
      ),
      loadTenantUnitConversions(companyId).catch(() => []),
    ]);
    return rows.map(r => {
      const baseUnit = r.unit || 'UNIT';
      const alternateUnits = extractAlternateUnitsForBase(
        baseUnit,
        conversions.filter((c) => !c.itemId || c.itemId === r.itemId),
      );
      return {
        itemId: r.itemId, batchId: r.batchId, name: r.name, sku: r.sku || '', unit: baseUnit,
        lotNumber: r.lotNumber, expirationDate: r.expirationDate ? new Date(r.expirationDate).toISOString().slice(0, 10) : null,
        systemQuantity: roundQty(Number(r.quantity ?? 0)),
        ...(r.storageLocationName ? { storageLocationName: r.storageLocationName } : {}),
        ...(alternateUnits.length > 0 ? { alternateUnits } : {}),
      };
    });
  }

  /**
   * INV-CTL-06: filas de conteo acotadas a una lista explícita de insumos
   * (conteo cíclico ABC). Valida que la sucursal sea de la empresa y que todos
   * los insumos solicitados existan activos en la empresa; no omite en silencio
   * un id ajeno.
   */
  static async getCountRowsForItems(
    companyId: string,
    branchId: string,
    itemIds: string[],
    storageLocationId?: string,
  ): Promise<StockCountRow[]> {
    const ids = [...new Set((itemIds ?? []).map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))];
    if (!ids.length) throw ApiError.badRequest('Selecciona al menos un insumo para contar.');
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (ids.some((id) => !uuidRe.test(id))) {
      throw ApiError.badRequest('Uno o más insumos del conteo no son válidos.');
    }
    const branch = await db.query.branches.findFirst({
      where: and(eq(branches.id, branchId), eq(branches.companyId, companyId)),
      columns: { id: true },
    });
    if (!branch) throw ApiError.badRequest('La sucursal no pertenece a tu empresa.');
    const found = await db.select({ id: inventoryItems.id }).from(inventoryItems).where(and(
      eq(inventoryItems.companyId, companyId),
      eq(inventoryItems.active, true),
      inArray(inventoryItems.id, ids),
    ));
    if (found.length !== ids.length) {
      throw ApiError.badRequest('Uno o más insumos no pertenecen a la empresa o sucursal.');
    }
    const joinConditions = and(
      eq(inventoryBatches.itemId, inventoryItems.id),
      eq(inventoryBatches.branchId, branchId),
      eq(inventoryBatches.status, 'AVAILABLE'),
      storageLocationId ? eq(inventoryBatches.storageLocationId, storageLocationId) : undefined,
    );
    const [rows, conversions] = await Promise.all([
      db.select({
        itemId: inventoryItems.id, name: inventoryItems.name, sku: inventoryItems.sku,
        unit: inventoryItems.unit, batchId: inventoryBatches.id,
        lotNumber: inventoryBatches.lotNumber, expirationDate: inventoryBatches.expirationDate,
        quantity: inventoryBatches.currentQuantity,
        storageLocationName: storageLocations.name,
      }).from(inventoryItems)
        .leftJoin(inventoryBatches, joinConditions)
        .leftJoin(storageLocations, eq(inventoryBatches.storageLocationId, storageLocations.id))
        .where(and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.active, true),
          inArray(inventoryItems.id, ids),
        ))
        .orderBy(
          sql`${storageLocations.sortOrder} ASC NULLS LAST`,
          sql`${inventoryItems.shelfSortOrder} ASC NULLS LAST`,
          asc(inventoryItems.name),
          asc(inventoryBatches.expirationDate),
          asc(inventoryBatches.id),
        ),
      loadTenantUnitConversions(companyId).catch(() => []),
    ]);
    return rows.map(r => {
      const baseUnit = r.unit || 'UNIT';
      const alternateUnits = extractAlternateUnitsForBase(
        baseUnit,
        conversions.filter((c) => !c.itemId || c.itemId === r.itemId),
      );
      return {
        itemId: r.itemId, batchId: r.batchId, name: r.name, sku: r.sku || '', unit: baseUnit,
        lotNumber: r.lotNumber, expirationDate: r.expirationDate ? new Date(r.expirationDate).toISOString().slice(0, 10) : null,
        systemQuantity: roundQty(Number(r.quantity ?? 0)),
        ...(r.storageLocationName ? { storageLocationName: r.storageLocationName } : {}),
        ...(alternateUnits.length > 0 ? { alternateUnits } : {}),
      };
    });
  }

  static async resolveCountSteps(steps: any[], companyId: string, branchId: string): Promise<any[]> {
    const seen = new Set<string>();
    const resolved = [];
    for (const step of steps) {
      if (step.type !== 'STOCK_COUNT') { resolved.push(step); continue; }
      const storageLocationId = typeof step.config?.storageLocationId === 'string' && step.config.storageLocationId.trim()
        ? step.config.storageLocationId.trim()
        : undefined;
      // INV-CTL-06: alcance por lista explícita de insumos (conteo cíclico).
      const stepItemIds = Array.isArray(step.config?.itemIds)
        ? step.config.itemIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0).map((id: string) => id.trim())
        : [];
      if (stepItemIds.length > 0) {
        const rows = await this.getCountRowsForItems(companyId, branchId, stepItemIds, storageLocationId);
        if (!rows.length) throw ApiError.badRequest('No hay productos activos para contar.');
        for (const row of rows) {
          const key = stockCountRowKey(row);
          if (seen.has(key)) throw ApiError.badRequest('Las categorías del conteo incluyen productos y lotes repetidos.');
          seen.add(key);
        }
        resolved.push({ ...step, required: true, config: { ...step.config, itemIds: [...new Set(stepItemIds)], rows } });
        continue;
      }
      const category = step.config?.category;
      if (typeof category !== 'string' || !category.trim()) throw ApiError.badRequest('Selecciona una categoría para el conteo.');
      const rows = await this.getCountRows(companyId, branchId, category, step.config?.highValueOnly === true, storageLocationId);
      if (!rows.length) throw ApiError.badRequest(`No hay productos activos para contar en "${category}".`);
      for (const row of rows) {
        const key = stockCountRowKey(row);
        if (seen.has(key)) throw ApiError.badRequest('Las categorías del conteo incluyen productos y lotes repetidos.');
        seen.add(key);
      }
      resolved.push({ ...step, required: true, config: { ...step.config, rows } });
    }
    return resolved;
  }

  static getCategoryName(categoryValue: string): string {
    const cat = DEFAULT_CATEGORIES.find(c => c.value === categoryValue);
    return cat?.name || categoryValue;
  }

  static async getOrCreateTemplate(companyId: string) {
    const existing = await db.select()
      .from(workflowTemplates)
      .where(and(
        eq(workflowTemplates.companyId, companyId),
        inArray(workflowTemplates.name, [STOCK_COUNT_TEMPLATE_NAME, "📊 Conteo de Inventario"]),
        eq(workflowTemplates.active, true)
      ))
      .limit(1);

    if (existing.length > 0) return existing[0];

    const staticTemplate = templateLibrary['conteo-inventario-v1'];

    const [template] = await db.insert(workflowTemplates).values({
      companyId,
      name: STOCK_COUNT_TEMPLATE_NAME,
      description: staticTemplate?.description || "Conteo físico de inventario por categoría",
      category: staticTemplate?.category || "INVENTORY",
      steps: staticTemplate
        ? JSON.stringify(staticTemplate.steps)
        : JSON.stringify(DEFAULT_CATEGORIES.map(cat => ({
            id: `cat-${cat.id}`,
            type: "multiple_choice",
            title: "¿Qué área vas a contar?",
            options: DEFAULT_CATEGORIES.map(c => c.name),
            required: true,
          }))),
      active: true,
    }).returning();

    return template;
  }

    static async getProductsByCategory(companyId: string, categoryValue: string) {
        return db.select({
            id: inventoryItems.id,
            name: inventoryItems.name,
            sku: inventoryItems.sku,
            category: inventoryItems.category,
            unit: inventoryItems.unit,
        })
            .from(inventoryItems)
            .where(and(
                eq(inventoryItems.companyId, companyId),
                eq(inventoryItems.category, categoryValue),
                eq(inventoryItems.active, true)
            ));
    }

    static async getProductsWithStock(companyId: string, branchId: string, categoryValue?: string, highOnlyValue?: boolean) {
        const conditions = [
            eq(inventoryItems.companyId, companyId),
            eq(inventoryItems.active, true),
        ];

        // Fase 4: solo filtrar por alto valor si highOnlyValue es explícitamente true.
        // Si no se especifica o es false, devuelve todos los artículos activos de la categoría.
        if (highOnlyValue === true) {
            conditions.push(eq(inventoryItems.isHighValue, true));
        }

        if (categoryValue) {
            conditions.push(eq(inventoryItems.category, categoryValue));
        }

        const items = await db.select({
            id: inventoryItems.id,
            name: inventoryItems.name,
            sku: inventoryItems.sku,
            category: inventoryItems.category,
            unit: inventoryItems.unit,
            isHighValue: inventoryItems.isHighValue,
            currentStock: sql<number>`COALESCE((
                SELECT sum(${inventoryBatches.currentQuantity})
                FROM ${inventoryBatches}
                WHERE ${inventoryBatches.itemId} = ${inventoryItems.id}
                AND ${inventoryBatches.branchId} = ${branchId}
                AND ${inventoryBatches.status} = 'AVAILABLE'
            ), 0)`,
        })
            .from(inventoryItems)
            .where(and(...conditions));

        return items;
    }

  static generateStockCountSteps(
    templateSteps: any[],
    products: Array<{ id: string; name: string; sku: string; currentStock: number; unit: string }>,
    categoryValue?: string
  ): any[] {
    const confirmStepIndex = templateSteps.findIndex((s: any) => s.id === "confirm-count");

    const dynamicProductSteps = products.map(p => ({
      id: `count-${p.id}`,
      type: "NUMBER" as const,
      title: `${p.name} (SKU: ${p.sku})`,
      description: `Cantidad en sistema: ${p.currentStock || 0} ${p.unit}. Ingresa la cantidad física encontrada:`,
      required: true,
      unit: p.unit,
      systemQuantity: p.currentStock || 0,
      itemId: p.id,
    }));

    const confirmCountStep: any = {
      id: "confirm-count",
      type: "SELECT" as const,
      title: "¿Confirmas que el conteo está correcto?",
      description: "Una vez confirmado, se generarán los ajustes automáticamente",
      required: true,
      options: [
        { value: "yes", label: "Sí, confirmar y generar ajustes" },
        { value: "no", label: "No, revisar conteo" },
      ],
    };

    if (confirmStepIndex >= 0) {
      const baseSteps = templateSteps.map((s: any) => {
        if (s.id === "category-select") {
          return { ...s, value: categoryValue };
        }
        if (s.id === "confirm-count") {
          return confirmCountStep;
        }
        return s;
      });

      return [
        ...baseSteps.slice(0, confirmStepIndex),
        ...dynamicProductSteps,
        ...baseSteps.slice(confirmStepIndex),
      ];
    }

    return [
      {
        id: "category-select",
        type: "SELECT" as const,
        title: "¿Qué área vas a contar?",
        description: "Selecciona la categoría de productos a contar",
        required: true,
        config: {
          options: DEFAULT_CATEGORIES.map(c => ({ value: c.value, label: c.name })),
        },
        ...(categoryValue ? { value: categoryValue } : {}),
      },
      ...dynamicProductSteps,
      confirmCountStep,
    ];
  }

  static async getActiveCountForBranch(branchId: string) {
    const active = await db.select({ id: workflowInstances.id, data: workflowInstances.data })
      .from(workflowInstances)
      .innerJoin(workflowTemplates, eq(workflowInstances.workflowTemplateId, workflowTemplates.id))
      .where(and(
        eq(workflowInstances.branchId, branchId),
        eq(workflowInstances.status, "IN_PROGRESS"),
        inArray(workflowTemplates.name, [STOCK_COUNT_TEMPLATE_NAME, "📊 Conteo de Inventario"]),
      ))
      .limit(1);

    return active.length > 0 ? active[0] : null;
  }

  /**
   * QSR-INV-06 (Task 9): busca un conteo activo cuyo alcance `(categories, storageLocationId)`
   * se traslape con el nuevo conteo. Permite conteos simultáneos de áreas disjuntas.
   */
  static async findOverlappingActiveCount(
    branchId: string,
    incoming: StockCountScopeDescriptor,
  ): Promise<{ id: string } | null> {
    const activeRows = await db.select({ id: workflowInstances.id, data: workflowInstances.data })
      .from(workflowInstances)
      .innerJoin(workflowTemplates, eq(workflowInstances.workflowTemplateId, workflowTemplates.id))
      .where(and(
        eq(workflowInstances.branchId, branchId),
        eq(workflowInstances.status, "IN_PROGRESS"),
        inArray(workflowTemplates.name, [STOCK_COUNT_TEMPLATE_NAME, "📊 Conteo de Inventario"]),
      ));

    for (const row of activeRows) {
      const payload = (row.data ?? {}) as Record<string, unknown>;
      const existingCats = Array.isArray(payload.categories)
        ? payload.categories.filter((c): c is string => typeof c === "string")
        : typeof payload.category === "string" && payload.category.trim()
          ? payload.category.split(",").map((c) => c.trim()).filter(Boolean)
          : [];
      const existingLocation =
        typeof payload.storageLocationId === "string" && payload.storageLocationId.trim()
          ? payload.storageLocationId.trim()
          : null;

      if (
        stockCountScopesOverlap(
          { categories: existingCats, storageLocationId: existingLocation },
          incoming,
        )
      ) {
        return { id: row.id };
      }
    }

    return null;
  }

  static async createStockCountInstance(data: {
    companyId: string;
    branchId: string;
    assigneeId: string;
    categoryValue?: string;
    categories?: string[];
    highOnlyValue?: boolean;
    /** INV-REM-14: filtrar conteo físico a lotes de una ubicación específica. */
    storageLocationId?: string;
    /**
     * INV-CTL-06: conteo acotado a insumos concretos (conteo cíclico ABC).
     * Sin `itemIds` se conserva intacto el alcance por categoría.
     */
    itemIds?: string[];
    /**
     * Captura hecha en la pantalla antes de crear la instancia, por categoría.
     * El servidor NO confía en las filas: re-resuelve el alcance y valida el
     * valor contra las filas reales con `normalizeStockCount`.
     */
    initialValues?: Record<string, unknown>;
  }) {
    const requestedItemIds = data.itemIds !== undefined
      ? [...new Set(data.itemIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))]
      : undefined;
    if (data.itemIds !== undefined && (!requestedItemIds || requestedItemIds.length === 0)) {
      throw ApiError.badRequest('Selecciona al menos un insumo para contar.');
    }
    const itemScoped = requestedItemIds !== undefined;
    const categories = [...new Set(data.categories ?? (data.categoryValue ? [data.categoryValue] : []))];
    if (itemScoped) {
      if (!categories.length) categories.push('CYCLIC');
      if (categories.some(category => typeof category !== 'string' || !category.trim())) throw ApiError.badRequest('Selecciona al menos una categoría.');
    } else if (!categories.length || categories.some(category => typeof category !== 'string' || !category.trim())) {
      throw ApiError.badRequest('Selecciona al menos una categoría.');
    }
    const storageLocationId = data.storageLocationId?.trim() || undefined;
    if (!itemScoped) {
      const overlapping = await this.findOverlappingActiveCount(data.branchId, {
        categories,
        storageLocationId: storageLocationId ?? null,
      });
      if (overlapping) throw ApiError.conflict('Ya existe un conteo activo para esta área/categoría en la sucursal. ID: ' + overlapping.id);
    }
    const isHighOnly = data.highOnlyValue === true;
    const steps = await this.resolveCountSteps(
      itemScoped
        ? [{
            id: 'stock-count-0', type: 'STOCK_COUNT', title: 'Conteo cíclico',
            description: 'Registra cada producto y lote. El conteo quedará pendiente de revisión.',
            required: true,
            config: { category: categories[0], highValueOnly: isHighOnly, itemIds: requestedItemIds, ...(storageLocationId ? { storageLocationId } : {}) },
          }]
        : categories.map((category, index) => ({
            id: 'stock-count-' + index, type: 'STOCK_COUNT', title: 'Conteo · ' + category,
            description: 'Registra cada producto y lote. El conteo quedará pendiente de revisión.',
            required: true, config: { category, highValueOnly: isHighOnly, ...(storageLocationId ? { storageLocationId } : {}) },
          })),
      data.companyId,
      data.branchId,
    );
    const productMap = new Map<string, { id: string; name: string; sku: string; unit: string; currentStock: number }>();
    for (const step of steps) for (const row of step.config.rows as StockCountRow[]) {
      const product = productMap.get(row.itemId) ?? { id: row.itemId, name: row.name, sku: row.sku, unit: row.unit, currentStock: 0 };
      product.currentStock = roundQty(product.currentStock + row.systemQuantity);
      productMap.set(row.itemId, product);
    }
    const products = [...productMap.values()];
    // Captura previa (C-B): se valida contra las filas congeladas antes de
    // escribir. Una fila ajena o duplicada aborta sin crear la instancia.
    const stepValues = new Map<string, string>();
    for (const step of steps) {
      if (step.type !== 'STOCK_COUNT') continue;
      const raw = data.initialValues?.[step.config.category as string];
      if (raw === undefined) continue;
      stepValues.set(step.id, JSON.stringify(normalizeStockCount(step.config.rows as StockCountRow[], raw, false)));
    }
    const template = await this.getOrCreateTemplate(data.companyId);
    const instance = await db.transaction(async tx => {
      const [created] = await tx.insert(workflowInstances).values({
        workflowTemplateId: template.id, branchId: data.branchId, assigneeId: data.assigneeId,
        status: 'IN_PROGRESS', startedAt: new Date(),
        data: { stockCountGrid: true, categories, category: categories.join(', '), storageLocationId: storageLocationId ?? null, productCount: products.length,
          highValueOnly: isHighOnly, ...(itemScoped ? { itemIds: requestedItemIds, cyclicCount: true } : {}), startTime: new Date().toISOString() },
      }).returning();
      await tx.insert(workflowInstanceSteps).values(steps.map((step, index) => ({
        instanceId: created.id, stepId: step.id, status: 'PENDING' as const,
        value: stepValues.get(step.id) ?? null,
        stepOrder: index, title: step.title, type: step.type, definition: step,
      })));
      return created;
    });
    return { instance, template, products, steps };
  }

    static async completeStockCount(instanceId: string, userId: string, tx?: CompletionTransaction) {
        const connection: Pick<typeof db, 'query' | 'select' | 'update'> = tx ?? db;
        const instance = await connection.query.workflowInstances.findFirst({
            where: eq(workflowInstances.id, instanceId),
        });

        if (!instance) throw new Error("Instance not found");
        const instanceData = instance.data as Record<string, unknown> || {};
        if (instance.status === 'COMPLETED' && instanceData.stockCountGrid && instanceData.results) {
            return { instanceId, results: instanceData.results };
        }
        if (instance.status === "COMPLETED") throw new Error("Already completed");

        const steps = await connection.select()
            .from(workflowInstanceSteps)
            .where(eq(workflowInstanceSteps.instanceId, instanceId));

        const gridSteps = steps.filter(s => (s.definition as { type?: string } | null)?.type === 'STOCK_COUNT');
        if (gridSteps.length && steps.some(s => s.status !== 'COMPLETED' && s.status !== 'SKIPPED')) {
            throw new Error('Hay pasos pendientes antes de enviar el conteo a revisión.');
        }
        const gridRows = gridSteps.flatMap(s => {
            const definition = s.definition as { config: { rows: StockCountRow[] } };
            return normalizeStockCount(definition.config.rows, s.value, true).rows;
        });

        if (!gridSteps.length) {
        const confirmStep = steps.find(s => s.stepId === "confirm-count" || s.stepId === "paso-10");
        const confirmValue = confirmStep?.value as string | null;
        if (!confirmValue) {
            throw new Error("Count not confirmed");
        }
        const isConfirmed = confirmValue === "yes"
            || confirmValue === '{"value":"yes"}'
            || (() => {
                const lowerVal = String(confirmValue).toLowerCase();
                return lowerVal.includes("yes") || lowerVal.includes("sí") || lowerVal.includes("si") || lowerVal.includes("confirmar");
            })();
        if (!isConfirmed) {
            throw new Error("Count not confirmed");
        }
        }

  const results: Array<{
    itemId: string;
    systemQuantity: number;
    physicalQuantity: number;
    variance: number;
    variancePercent: number;
    isAlert: boolean;
  }> = [];

        for (const count of stockCountTotals({ kind: 'stock_count', rows: gridRows })) {
            const variance = roundQty(count.countedQuantity - count.systemQuantity);
            const variancePercent = count.systemQuantity > 0 ? Math.abs(variance) / count.systemQuantity * 100 : (count.countedQuantity > 0 ? 100 : 0);
            results.push({ itemId: count.itemId, systemQuantity: count.systemQuantity, physicalQuantity: count.countedQuantity,
                variance, variancePercent: Math.round(variancePercent * 100) / 100, isAlert: variancePercent > 10 });
        }
        for (const step of gridSteps.length ? [] : steps) {
            if (step.stepId.startsWith("count-")) {
                const stepValue = step.value as string | null;
                const stepData = stepValue ? JSON.parse(stepValue) : {};
                const itemId = stepData.itemId as string;
                const systemQty = stepData.systemQuantity as number || 0;
                // parseFloat, no parseInt: contar 2.5 kg debe registrar 2.5.
                // Se redondea a 4 decimales para no arrastrar ruido binario
                // (2.5 - 2.2 = 0.30000000000000004) hasta el blob de resultados.
                const physicalQty = roundQty(
                    stepData.inputValue ? parseFloat(String(stepData.inputValue)) : 0
                );
                const variance = roundQty(physicalQty - systemQty);

  const variancePercent = systemQty > 0 ? Math.abs(variance) / systemQty * 100 : (physicalQty > 0 ? 100 : 0);

        results.push({
          itemId,
          systemQuantity: systemQty,
          physicalQuantity: physicalQty,
          variance,
          variancePercent: Math.round(variancePercent * 100) / 100,
          isAlert: variancePercent > 10,
        });
            }
        }

    const lotResults = gridRows.map(r => ({ ...r, physicalQuantity: r.countedQuantity!, variance: roundQty(r.countedQuantity! - r.systemQuantity) }));
    const countVersion = Number(instanceData.countVersion ?? 0) + 1;
    const reviewFingerprint = computeStockCountReviewFingerprint(
      gridSteps.length ? lotResults : results,
    );
    await connection.update(workflowInstances)
      .set({
        // El motor confirma estado, puntuación y outbox en su transacción.
        ...(tx ? {} : { status: "COMPLETED", completedAt: new Date(), score: 100 }),
        data: {
          ...instanceData,
          results,
          ...(gridSteps.length ? { stockCountGrid: true, lotResults, productCount: results.length,
            category: gridSteps.map(s => (s.definition as { config: { category: string } }).config.category).join(', '),
          } : {}),
          countVersion,
          reviewFingerprint,
          completedBy: userId,
          // Adjustments are NOT applied here: they require explicit approval
          // from a separate reviewer (see applyStockCountAdjustments).
          adjustmentsStatus: (gridSteps.length ? lotResults : results).some(r => r.variance !== 0) ? "PENDING" : "NONE",
          completedAt: new Date().toISOString(),
        },
      })
      .where(eq(workflowInstances.id, instanceId));

    // El consumidor del outbox extrae después del commit, cuando puede leer
    // los resultados. Las alertas se despachan también después del commit.
    if (tx) return { instanceId, results, countVersion, reviewFingerprint };

    // Saca los resultados del blob a `stock_counts` (filas consultables por
    // ítem/fecha). Best-effort: un fallo aquí no invalida el conteo, que sigue
    // completo en `workflow_instances.data`.
    try {
      const { extractStockCountFromInstance } = await import("./stock-count-from-workflow");
      await extractStockCountFromInstance(instanceId);
    } catch (error) {
      console.error("[StockCount] Error persistiendo stock_counts:", error);
    }

    await this.notifyStockCountVariance(instanceId);
    return { instanceId, results, countVersion, reviewFingerprint };
    }

    static async notifyStockCountVariance(instanceId: string) {
    const instance = await db.query.workflowInstances.findFirst({ where: eq(workflowInstances.id, instanceId) });
    if (!instance || instance.status !== 'COMPLETED') return;
    const instanceData = (instance.data || {}) as Record<string, unknown>;
    const results = instanceData.results as Array<{ isAlert: boolean }> | undefined;
    if (!Array.isArray(results)) return;
    const alertItems = results.filter(r => r.isAlert);
    if (alertItems.length > 0) {
      try {
        const category = (instanceData as Record<string, unknown>)?.category as string || "";
        const categoryLabel = this.getCategoryName(category);

        const template = await db.query.workflowTemplates.findFirst({
          where: eq(workflowTemplates.id, instance.workflowTemplateId),
        });
        const companyId = template?.companyId || "";

        if (companyId) {
          const managers = await db.query.users.findMany({
            where: and(
              eq(users.companyId, companyId),
              sql`${users.role} IN ('ADMIN', 'GERENTE', 'SUPERVISOR')`
            )
          });

          await Promise.allSettled(
            managers.map(manager =>
              NotificationDispatcher.sendStockCountVarianceAlert({
                userId: manager.id,
                data: {
                  branchId: instance.branchId,
                  category: categoryLabel,
                  alertCount: alertItems.length,
                  totalProducts: results.length,
                  instanceId,
                },
              })
            )
          );
        }
      } catch (error) {
        console.error("[StockCount] Error sending variance alerts:", error);
      }
    }

    }

    /**
     * Applies the pending stock adjustments for a completed count.
     * INV-03: enforces distinct actors (counter != reviewer), reviewed version /
     * fingerprint check, single atomic idempotent application under row lock,
     * stale-count guard (never overwrites newer stock/movements), REC-03B guard
     * for legacy H01-affected batches, and atomic AUD-02 audit.
     */
    static async applyStockCountAdjustments(
        instanceId: string,
        userId: string,
        options?: ApplyStockCountOptions,
    ) {
        const instance = await db.query.workflowInstances.findFirst({
            where: eq(workflowInstances.id, instanceId),
        });

        if (!instance) throw ApiError.notFound("Conteo no encontrado");
        if (instance.status !== "COMPLETED") throw ApiError.conflict("El conteo todavía no está completo.");

        const instanceData = (instance.data as Record<string, any>) || {};
        if (instanceData.stockCountGrid) return this.applyLotAdjustments(instanceId, userId, options);

        return db.transaction(async (tx) => {
            const [locked] = await tx.select().from(workflowInstances)
                .where(eq(workflowInstances.id, instanceId)).for("update");
            if (!locked || locked.status !== "COMPLETED") {
                throw ApiError.conflict("El conteo todavía no está completo.");
            }
            const data = (locked.data as Record<string, any>) || {};
            const countedBy = (data.completedBy as string | undefined) ?? locked.assigneeId ?? null;
            if ((locked.assigneeId && locked.assigneeId === userId) || (data.completedBy && data.completedBy === userId)) {
                throw ApiError.forbidden(
                    "Segregación de funciones: quien realizó o cerró el conteo físico no puede aprobar ni aplicar los ajustes.",
                );
            }

            const currentVersion = Number(data.countVersion ?? 1);
            if (options?.expectedVersion !== undefined && options.expectedVersion !== currentVersion) {
                throw ApiError.conflict(
                    `Versión de revisión desactualizada: esperada ${options.expectedVersion}, vigente ${currentVersion}.`,
                );
            }
            if (options?.expectedFingerprint && data.reviewFingerprint && options.expectedFingerprint !== data.reviewFingerprint) {
                throw ApiError.conflict(
                    "La huella de revisión del conteo cambió; recarga el resumen antes de aprobar.",
                );
            }

            const adjustmentsStatus = data.adjustmentsStatus as string | undefined;
            if (adjustmentsStatus === "APPLIED" || adjustmentsStatus === "NONE" || adjustmentsStatus === undefined) {
                return {
                    instanceId,
                    applied: 0,
                    alreadyApplied: true,
                    reviewedVersion: Number(data.reviewedVersion ?? currentVersion),
                    reviewFingerprint: (data.reviewFingerprint as string | undefined) ?? null,
                };
            }

            const results = (data.results || []) as Array<{
                itemId: string;
                systemQuantity: number;
                physicalQuantity: number;
                variance: number;
            }>;

            // INV-03: conteo obsoleto no pisa saldo nuevo (flujo por producto).
            // Bloquea los lotes disponibles de cada ítem con diferencia y compara
            // el saldo vivo contra el saldo de sistema capturado en el conteo.
            const changedItemIds = [...new Set(results.filter(r => r.variance !== 0).map(r => r.itemId))];
            if (changedItemIds.length) {
                const liveBatches = await tx.select({
                    itemId: inventoryBatches.itemId,
                    currentQuantity: inventoryBatches.currentQuantity,
                }).from(inventoryBatches).where(and(
                    inArray(inventoryBatches.itemId, changedItemIds),
                    eq(inventoryBatches.branchId, locked.branchId),
                    eq(inventoryBatches.status, "AVAILABLE"),
                )).for("update");
                const liveByItem = new Map<string, number>();
                for (const b of liveBatches) {
                    liveByItem.set(b.itemId, (liveByItem.get(b.itemId) ?? 0) + Number(b.currentQuantity));
                }
                for (const r of results) {
                    if (r.variance === 0) continue;
                    const live = roundQty(liveByItem.get(r.itemId) ?? 0);
                    if (Math.abs(live - r.systemQuantity) >= STOCK_COUNT_EPS || live + r.variance < -STOCK_COUNT_EPS) {
                        throw ApiError.conflict(
                            `Conteo obsoleto: el saldo del producto cambió desde la captura (esperado ${r.systemQuantity}, actual ${live}). Realiza un nuevo conteo antes de ajustar.`,
                        );
                    }
                }
            }

            let applied = 0;
            for (const r of results) {
                if (r.variance !== 0) {
                    const quantityChange = r.variance;
                    await InventoryService.recordAdjustment({
                        branchId: locked.branchId,
                        itemId: r.itemId,
                        quantityChange,
                        reason: `Stock count variance: sistema=${r.systemQuantity}, físico=${r.physicalQuantity}`,
                        performedBy: userId,
                        referenceId: instanceId,
                        metadata: { systemQuantity: r.systemQuantity, physicalQuantity: r.physicalQuantity },
                    }, tx);
                    applied++;
                }
            }

            const [branch] = await tx
                .select({ companyId: branches.companyId })
                .from(branches)
                .where(eq(branches.id, locked.branchId))
                .limit(1);

            const approvalReason =
                options?.reason && options.reason.trim().length >= 4
                    ? options.reason.trim()
                    : `Aprobación de conteo físico v${currentVersion} (${applied} ajustes)`;

            // AUD-02: la auditoría crítica es obligatoria; sin empresa no se aplica.
            if (!branch?.companyId) {
                throw ApiError.conflict("No se pudo resolver la empresa de la sucursal; el ajuste no se aplicó.");
            }
            {
                await AuditService.logCriticalInventoryAction(
                    {
                        companyId: branch.companyId,
                        branchId: locked.branchId,
                        action: "UPDATE",
                        entityType: "ADJUSTMENT",
                        entityId: instanceId,
                        oldValue: {
                            adjustmentsStatus: "PENDING",
                            countVersion: currentVersion,
                            reviewFingerprint: data.reviewFingerprint ?? null,
                        },
                        newValue: {
                            adjustmentsStatus: "APPLIED",
                            applied,
                            reviewedVersion: currentVersion,
                            reviewFingerprint: data.reviewFingerprint ?? null,
                            countedBy,
                            approvedBy: userId,
                        },
                        performedBy: userId,
                        reason: approvalReason,
                        metadata: {
                            source: "INV-03_STOCK_COUNT",
                            countVersion: currentVersion,
                            reviewFingerprint: data.reviewFingerprint ?? null,
                            countedBy,
                            approvedBy: userId,
                        },
                    },
                    tx,
                );
            }

            await tx.update(workflowInstances)
                .set({
                    data: {
                        ...data,
                        adjustmentsStatus: "APPLIED",
                        reviewedVersion: currentVersion,
                        adjustmentsAppliedAt: new Date().toISOString(),
                        adjustmentsAppliedBy: userId,
                        approvalReason,
                    },
                })
                .where(eq(workflowInstances.id, instanceId));

            return {
                instanceId,
                applied,
                alreadyApplied: false,
                reviewedVersion: currentVersion,
                reviewFingerprint: (data.reviewFingerprint as string | undefined) ?? null,
            };
        });
    }

  private static async applyLotAdjustments(
    instanceId: string,
    userId: string,
    options?: ApplyStockCountOptions,
  ) {
    return db.transaction(async tx => {
      const [instance] = await tx.select().from(workflowInstances)
        .where(eq(workflowInstances.id, instanceId)).for('update');
      if (!instance || instance.status !== 'COMPLETED') throw ApiError.conflict('El conteo todavía no está completo.');
      const data = instance.data as {
        adjustmentsStatus: string;
        countVersion?: number;
        reviewedVersion?: number;
        reviewFingerprint?: string;
        completedBy?: string;
        lotResults: (StockCountRow & { physicalQuantity: number; variance: number })[];
      };

      // INV-03: actores distintos — quien contó o cerró el conteo no puede aprobar/aplicar.
      const countedBy = data.completedBy ?? instance.assigneeId ?? null;
      if (
        (instance.assigneeId && instance.assigneeId === userId) ||
        (data.completedBy && data.completedBy === userId)
      ) {
        throw ApiError.forbidden(
          'Segregación de funciones: quien realizó o cerró el conteo físico no puede aprobar ni aplicar los ajustes.',
        );
      }

      const currentVersion = Number(data.countVersion ?? 1);
      const currentFingerprint =
        data.reviewFingerprint ?? computeStockCountReviewFingerprint(data.lotResults ?? []);
      if (options?.expectedVersion !== undefined && options.expectedVersion !== currentVersion) {
        throw ApiError.conflict(
          `Versión de revisión desactualizada: esperada ${options.expectedVersion}, vigente ${currentVersion}.`,
        );
      }
      if (options?.expectedFingerprint && options.expectedFingerprint !== currentFingerprint) {
        throw ApiError.conflict(
          'La huella de revisión del conteo cambió; recarga el resumen antes de aprobar.',
        );
      }

      if (data.adjustmentsStatus !== 'PENDING') {
        return {
          instanceId,
          applied: 0,
          alreadyApplied: true,
          reviewedVersion: Number(data.reviewedVersion ?? currentVersion),
          reviewFingerprint: currentFingerprint,
        };
      }

      const changes = data.lotResults.filter(r => r.variance !== 0);
      const batchIds = changes.map(r => r.batchId).filter((id): id is string => !!id);
      const batches = batchIds.length ? await tx.select().from(inventoryBatches).where(and(
        inArray(inventoryBatches.id, batchIds), eq(inventoryBatches.branchId, instance.branchId),
        eq(inventoryBatches.status, 'AVAILABLE'),
      )).for('update') : [];
      const byId = new Map(batches.map(b => [b.id, b]));

      // INV-03: conteo obsoleto no pisa saldo nuevo — detectar movimientos posteriores al inicio del conteo.
      const countAnchor = instance.startedAt ?? instance.createdAt;
      if (batchIds.length && countAnchor) {
        const newerMoves = await tx
          .select({ batchId: inventoryMovements.batchId })
          .from(inventoryMovements)
          .where(
            and(
              inArray(inventoryMovements.batchId, batchIds),
              gt(inventoryMovements.timestamp, countAnchor),
            ),
          )
          .limit(1);
        if (newerMoves.length > 0) {
          throw ApiError.conflict(
            'Conteo obsoleto: se registraron movimientos posteriores al inicio del conteo en al menos un lote. Realiza un nuevo conteo antes de ajustar.',
          );
        }
      }

      // Validate every lot before any movement; the whole approval shares one transaction.
      for (const row of changes) {
        if (!row.batchId) continue;
        const batch = byId.get(row.batchId);
        if (!batch || batch.itemId !== row.itemId) {
          throw ApiError.conflict('Un lote contado cambió o ya no está disponible. Realiza un nuevo conteo antes de ajustar.');
        }
        // INV-03: lotes heredados afectados por anomalía H01 siguen protocolo REC-03B antes del conteo.
        const overcount = await lockAndEvaluateBatchForOvercount(tx, row.batchId);
        if (overcount.found && overcount.evaluation && overcount.evaluation.evidence !== 'ALREADY_CORRECTED') {
          throw ApiError.conflict(
            `Lote histórico con diferencia de recepción pendiente (${overcount.evaluation.evidence}): el lote ${row.batchId} debe pasar por corrección histórica antes de aplicar ajustes de conteo.`,
          );
        }
        // INV-03: conteo obsoleto no pisa un saldo nuevo aunque el resultado no quede negativo.
        const liveQty = Number(batch.currentQuantity);
        if (Math.abs(liveQty - row.systemQuantity) >= STOCK_COUNT_EPS || liveQty + row.variance < 0) {
          throw ApiError.conflict(
            `Conteo obsoleto: el saldo del lote cambió desde la captura (esperado ${row.systemQuantity}, actual ${liveQty}). Realiza un nuevo conteo antes de ajustar.`,
          );
        }
      }

      for (const row of changes) {
        let batchId = row.batchId;
        if (!batchId) {
          const [created] = await tx.insert(inventoryBatches).values({
            itemId: row.itemId, branchId: instance.branchId, currentQuantity: '0', initialQuantity: '0',
            status: 'AVAILABLE', lotNumber: `SC-${instanceId.slice(0, 8)}`, receivedAt: new Date(),
          }).returning();
          batchId = created.id;
        }
        await InventoryService.recordMovement({
          branchId: instance.branchId, itemId: row.itemId, batchId, type: 'ADJUSTMENT', quantityChange: row.variance,
          performedBy: userId, referenceId: instanceId,
          reason: `Conteo por lote: sistema=${row.systemQuantity}, físico=${row.physicalQuantity}`,
        }, tx);
      }

      const [branch] = await tx
        .select({ companyId: branches.companyId })
        .from(branches)
        .where(eq(branches.id, instance.branchId))
        .limit(1);

      const approvalReason =
        options?.reason && options.reason.trim().length >= 4
          ? options.reason.trim()
          : `Aprobación de conteo por lote v${currentVersion} (${changes.length} ajustes)`;

      // AUD-02: la auditoría crítica es obligatoria; sin empresa no se aplica.
      if (!branch?.companyId) {
        throw ApiError.conflict('No se pudo resolver la empresa de la sucursal; el ajuste no se aplicó.');
      }
      {
        await AuditService.logCriticalInventoryAction(
          {
            companyId: branch.companyId,
            branchId: instance.branchId,
            action: 'UPDATE',
            entityType: 'ADJUSTMENT',
            entityId: instanceId,
            oldValue: {
              adjustmentsStatus: 'PENDING',
              countVersion: currentVersion,
              reviewFingerprint: currentFingerprint,
            },
            newValue: {
              adjustmentsStatus: 'APPLIED',
              applied: changes.length,
              reviewedVersion: currentVersion,
              reviewFingerprint: currentFingerprint,
              countedBy,
              approvedBy: userId,
            },
            performedBy: userId,
            reason: approvalReason,
            metadata: {
              source: 'INV-03_STOCK_COUNT',
              countVersion: currentVersion,
              reviewFingerprint: currentFingerprint,
              countedBy,
              approvedBy: userId,
              appliedBatches: changes.map((c) => ({
                itemId: c.itemId,
                batchId: c.batchId,
                systemQuantity: c.systemQuantity,
                physicalQuantity: c.physicalQuantity,
                variance: c.variance,
              })),
            },
          },
          tx,
        );
      }

      await tx.update(workflowInstances).set({ data: {
        ...data,
        adjustmentsStatus: 'APPLIED',
        reviewedVersion: currentVersion,
        reviewFingerprint: currentFingerprint,
        adjustmentsAppliedAt: new Date().toISOString(),
        adjustmentsAppliedBy: userId,
        approvalReason,
      } }).where(eq(workflowInstances.id, instanceId));
      return {
        instanceId,
        applied: changes.length,
        alreadyApplied: false,
        reviewedVersion: currentVersion,
        reviewFingerprint: currentFingerprint,
      };
    });
  }

  static async getStockCountHistory(companyId: string, branchId?: string) {
    const conditions: any[] = [
      eq(workflowTemplates.companyId, companyId),
      sql`(${workflowTemplates.name} = ${STOCK_COUNT_TEMPLATE_NAME} OR ${workflowInstances.data}->>'stockCountGrid' = 'true')`,
    ];

    if (branchId) {
      conditions.push(eq(workflowInstances.branchId, branchId));
    }

    const history = await db.select({
      id: workflowInstances.id,
      branchId: workflowInstances.branchId,
      assigneeId: workflowInstances.assigneeId,
      status: workflowInstances.status,
      data: workflowInstances.data,
      createdAt: workflowInstances.createdAt,
      completedAt: workflowInstances.completedAt,
    })
      .from(workflowInstances)
      .innerJoin(workflowTemplates, eq(workflowInstances.workflowTemplateId, workflowTemplates.id))
      .where(and(...conditions))
      .orderBy(desc(workflowInstances.completedAt));

    return history;
  }

  static async getStockCountResults(instanceId: string) {
    const instance = await db.query.workflowInstances.findFirst({
      where: eq(workflowInstances.id, instanceId),
    });

    if (!instance) throw new Error("Instance not found");

    const steps = await db.select()
      .from(workflowInstanceSteps)
      .where(eq(workflowInstanceSteps.instanceId, instanceId));

    const template = await db.query.workflowTemplates.findFirst({
      where: eq(workflowTemplates.id, instance.workflowTemplateId),
    });

    const instanceData = instance.data as Record<string, any> || {};
    const results = (instanceData.results || []) as Array<{
      itemId: string;
      systemQuantity: number;
      physicalQuantity: number;
      variance: number;
      variancePercent?: number;
      isAlert?: boolean;
    }>;

    const itemIds = results.map(r => r.itemId).filter(Boolean);
    const items = itemIds.length > 0 ? await db.select({
      id: inventoryItems.id,
      name: inventoryItems.name,
      sku: inventoryItems.sku,
      unit: inventoryItems.unit,
    })
      .from(inventoryItems)
      .where(inArray(inventoryItems.id, itemIds)) : [];

    const itemMap = new Map(items.map(i => [i.id, i]));

    const enrichedResults = results.map(r => {
      const item = itemMap.get(r.itemId);
      const variancePercent = r.variancePercent ?? (r.systemQuantity > 0 ? Math.round(Math.abs(r.variance) / r.systemQuantity * 10000) / 100 : (r.physicalQuantity > 0 ? 100 : 0));
      const isAlert = r.isAlert ?? variancePercent > 10;

      return {
        itemId: r.itemId,
        itemName: item?.name || r.itemId,
        sku: item?.sku || "",
        unit: item?.unit || "",
        systemQuantity: r.systemQuantity,
        physicalQuantity: r.physicalQuantity,
        variance: r.variance,
        variancePercent,
        isAlert,
      };
    });

    const totalProducts = enrichedResults.length;
    const alertCount = enrichedResults.filter(r => r.isAlert).length;
    const lotResults = (instanceData.lotResults || []) as (StockCountRow & { physicalQuantity: number; variance: number })[];
    const totalAdjustments = instanceData.stockCountGrid ? lotResults.filter(r => r.variance !== 0).length : enrichedResults.filter(r => r.variance !== 0).length;

    // Legacy counts completed before the approval flow applied adjustments immediately.
    const rawStatus = instanceData.adjustmentsStatus as string | undefined;
    const adjustmentsStatus = rawStatus ?? (totalAdjustments > 0 ? "APPLIED" : "NONE");

    return {
      instanceId: instance.id,
      status: instance.status,
      branchId: instance.branchId,
      category: instanceData.category || "",
      productCount: instanceData.productCount || totalProducts,
      completedAt: instance.completedAt,
      createdAt: instance.createdAt,
      templateName: template?.name || "",
      results: enrichedResults,
      lotResults,
      summary: { totalProducts, alertCount, totalAdjustments },
      adjustmentsStatus,
      countVersion: Number(instanceData.countVersion ?? 1),
      reviewedVersion: (instanceData.reviewedVersion as number | undefined) ?? null,
      reviewFingerprint: (instanceData.reviewFingerprint as string | undefined) ?? null,
      completedBy: (instanceData.completedBy as string | undefined) ?? instance.assigneeId ?? null,
      adjustmentsAppliedBy: (instanceData.adjustmentsAppliedBy as string | undefined) ?? null,
    };
  }
}
