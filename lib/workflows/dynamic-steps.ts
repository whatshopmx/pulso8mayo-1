// lib/workflows/dynamic-steps.ts
//
// Resolver genérico de pasos dinámicos. Un paso de plantilla que lleva
// `metadata.dynamicSource` se expande, al crear la instancia, en N sub-pasos
// del MISMO tipo (NUMBER / SELECT / PHOTO / ...) — uno por entidad que cumpla
// el filtro. El id del sub-paso es `{parentId}-{entityId}` y la entidad queda
// embebida en `metadata.entityId`, siguiendo la forma que ya produce
// `StockCountService.generateStockCountSteps`.
//
// No se añade un tipo nuevo a `WorkflowStepType`: esa unión está duplicada en
// 7 archivos y todos los renderers ya saben pintar los tipos generados.

import { db } from "@/lib/db";
import { channelCommissionRates, inventoryItems, purchaseOrderItems, purchaseOrders, recipes } from "@/lib/db/schema";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { DynamicSource, DynamicSourceFilter, WorkflowStep } from "@/lib/types/workflow";
import { activeSalesChannels } from "@/lib/services/sales-channel-catalog";
import { localDateString } from "@/lib/workflows/today";
import { createChildLogger } from "@/lib/logger";

const logger = createChildLogger("workflows:dynamic-steps");

export interface DynamicResolveContext {
  companyId: string;
  /**
   * OC cuyo detalle alimenta la expansión de pasos con entidad
   * `purchase_order_item`. Viaja desde `createExecution` (la OC se elige al
   * lanzar la recepción); el `filter.purchaseId` del template tiene prioridad.
   */
  purchaseId?: string;
}

/**
 * A10 — tope de expansión por paso. Es el mismo 30 de la regla 80/20 que ya
 * respeta el conteo (`inventory-service.ts`, `tests/limite-30-skus.spec.ts`):
 * el límite no es técnico, es operativo — nadie termina un stepper de 300
 * pasos, y un conteo que no se termina no sirve de nada. Se puede subir por
 * paso con `metadata.dynamicSource.limit`.
 */
export const MAX_DYNAMIC_STEPS = 30;

/**
 * La expansión no dejó ni un paso: la instancia se crearía vacía y el operador
 * la abriría sin nada que capturar. Se lanza en vez de devolver `[]` para que
 * el fallo sea visible (A10); el llamador la traduce a un 422.
 */
export class DynamicStepsEmptyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DynamicStepsEmptyError";
  }
}

/** Forma mínima común a las entidades expandibles. */
interface ResolvedEntity {
  id: string;
  name: string;
  sku?: string | null;
  unit?: string | null;
  category?: string | null;
  /**
   * Cantidad pedida, sólo para `purchase_order_item`: se interpola en títulos
   * (`{{orderedQty}}`) y viaja en metadata del sub-paso para que el operador
   * vea qué debía llegar y el extractor pueda calcular discrepancias.
   */
  orderedQty?: number;
}

/**
 * `true` si algún paso declara `metadata.dynamicSource`. Permite al llamador
 * evitar el trabajo de resolver `companyId` cuando no hay nada que expandir.
 */
export function hasDynamicSteps(steps: unknown): boolean {
  return Array.isArray(steps) && steps.some((s) => !!(s as WorkflowStep)?.metadata?.dynamicSource);
}

async function queryInventoryItems(
  companyId: string,
  filter: DynamicSourceFilter | undefined
): Promise<ResolvedEntity[]> {
  const conditions: SQL[] = [
    eq(inventoryItems.companyId, companyId),
    eq(inventoryItems.active, filter?.active ?? true),
  ];

  if (filter?.isHighValue !== undefined) {
    conditions.push(eq(inventoryItems.isHighValue, filter.isHighValue));
  }
  if (filter?.category) {
    conditions.push(eq(inventoryItems.category, filter.category));
  }
  if (filter?.tags && filter.tags.length > 0) {
    // jsonb containment: el item debe llevar TODAS las etiquetas pedidas.
    conditions.push(sql`${inventoryItems.tags} @> ${JSON.stringify(filter.tags)}::jsonb`);
  }

  return db
    .select({
      id: inventoryItems.id,
      name: inventoryItems.name,
      sku: inventoryItems.sku,
      unit: inventoryItems.unit,
      category: inventoryItems.category,
    })
    .from(inventoryItems)
    .where(and(...conditions))
    .orderBy(inventoryItems.name);
}

async function queryRecipes(
  companyId: string,
  filter: DynamicSourceFilter | undefined
): Promise<ResolvedEntity[]> {
  // `recipes` no tiene `active`, `category` ni `is_high_value`.
  // Se avisa en vez de fallar en silencio con un filtro que no se aplicó.
  const unsupported = (["isHighValue", "category", "active"] as const).filter(
    (k) => filter?.[k] !== undefined
  );
  if (unsupported.length > 0) {
    logger.warn(
      { entity: "recipe", unsupported },
      "Filtros no soportados para la entidad: se ignoran"
    );
  }

  const conditions: SQL[] = [eq(recipes.companyId, companyId)];
  // jsonb containment, igual que `inventory_items.tags`: la receta debe llevar
  // TODAS las etiquetas pedidas (p.ej. `receta_activa`, T15).
  if (filter?.tags && filter.tags.length > 0) {
    conditions.push(sql`${recipes.tags} @> ${JSON.stringify(filter.tags)}::jsonb`);
  }

  return db
    .select({
      id: recipes.id,
      name: recipes.name,
      unit: recipes.unit,
    })
    .from(recipes)
    .where(and(...conditions))
    .orderBy(recipes.name);
}

/**
 * Líneas de una OC con los datos del ítem. El id de la entidad es el id de la
 * LÍNEA (`purchase_order_items.id`), no del ítem: dos líneas pueden pedir el
 * mismo SKU y cada línea se recibe por separado. `entityId` en metadata apunta
 * a la línea; el extractor resuelve `itemId` desde ahí.
 */
async function queryPurchaseOrderItems(
  companyId: string,
  purchaseId: string
): Promise<ResolvedEntity[]> {
  const rows = await db
    .select({
      // Alias explícito: el id expandido debe ser el de la línea, no el item.
      id: purchaseOrderItems.id,
      name: inventoryItems.name,
      sku: inventoryItems.sku,
      unit: inventoryItems.unit,
      orderedQty: purchaseOrderItems.orderedQuantity,
    })
    .from(purchaseOrderItems)
    .innerJoin(inventoryItems, eq(inventoryItems.id, purchaseOrderItems.itemId))
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderItems.poId))
    .where(
      and(
        eq(purchaseOrderItems.poId, purchaseId),
        eq(purchaseOrders.companyId, companyId)
      )
    )
    .orderBy(inventoryItems.name);

  return rows.map((r) => ({ ...r, orderedQty: Number(r.orderedQty) }));
}

/**
 * Canales de venta expandibles: los agregadores **activos** del grupo.
 *
 * Activo = tiene tarifa capturada (o es un canal de sistema, que aquí se
 * excluye). Un agregador sin tarifa no se ofrece: no se vende por él, y un paso
 * en cero por cada plataforma del mercado sólo estorba. El `id` del sub-paso es
 * la clave canónica (`rappi`, `uber`…), que es justo la que escribe
 * `aggregator_sales`.
 */
async function querySalesChannels(companyId: string): Promise<ResolvedEntity[]> {
  const rates = await db
    .select({
      channel: channelCommissionRates.channel,
      branchId: channelCommissionRates.branchId,
      effectiveFrom: channelCommissionRates.effectiveFrom,
      rateBps: channelCommissionRates.rateBps,
      vatBps: channelCommissionRates.vatBps,
    })
    .from(channelCommissionRates)
    .where(eq(channelCommissionRates.companyId, companyId));

  const today = localDateString(new Date(), null);
  return activeSalesChannels(rates, today)
    .filter((channel) => channel.kind === "AGGREGATOR")
    .map((channel) => ({ id: channel.key, name: channel.label }));
}

async function loadEntities(source: DynamicSource, ctx: DynamicResolveContext): Promise<ResolvedEntity[]> {
  switch (source.entity) {
    case "inventory_item":
      return queryInventoryItems(ctx.companyId, source.filter);
    case "recipe":
      return queryRecipes(ctx.companyId, source.filter);
    case "purchase_order_item": {
      const poId = source.filter?.purchaseId || ctx.purchaseId;
      if (!poId) {
        logger.warn(
          { stepEntity: source.entity },
          "purchase_order_item sin purchaseId (ni en filter ni en contexto): se omite"
        );
        return [];
      }
      return queryPurchaseOrderItems(ctx.companyId, poId);
    }
    case "sales_channel":
      return querySalesChannels(ctx.companyId);
    default:
      logger.warn({ entity: String((source as DynamicSource).entity) }, "Entidad desconocida");
      return [];
  }
}

/** Sustituye `{{name}}` / `{{sku}}` / `{{unit}}` / `{{orderedQty}}` en un texto de plantilla. */
function interpolate(text: string, entity: ResolvedEntity): string {
  return text
    .replace(/\{\{\s*name\s*\}\}/g, entity.name)
    .replace(/\{\{\s*sku\s*\}\}/g, entity.sku || "")
    .replace(/\{\{\s*unit\s*\}\}/g, entity.unit || "")
    .replace(/\{\{\s*orderedQty\s*\}\}/g, entity.orderedQty !== undefined ? String(entity.orderedQty) : "");
}

function expandStep(parent: WorkflowStep, entity: ResolvedEntity): WorkflowStep {
  const { dynamicSource: _dropped, ...parentMetadata } = parent.metadata || {};

  // Sin placeholders, el título por defecto es el de la entidad — misma forma
  // que los pasos `count-{itemId}` del conteo de inventario.
  const title = parent.title?.includes("{{")
    ? interpolate(parent.title, entity)
    : entity.sku
      ? `${entity.name} (SKU: ${entity.sku})`
      : entity.name;

  const description = parent.description?.includes("{{")
    ? interpolate(parent.description, entity)
    : parent.description;

  return {
    ...parent,
    id: `${parent.id}-${entity.id}`,
    title,
    description,
    unit: entity.unit || parent.unit,
    metadata: {
      ...parentMetadata,
      dynamicParentId: parent.id,
      entityId: entity.id,
      entityName: entity.name,
      ...(entity.sku ? { entitySku: entity.sku } : {}),
      ...(entity.orderedQty !== undefined ? { orderedQty: entity.orderedQty } : {}),
    },
  };
}

/**
 * Expande los pasos con `metadata.dynamicSource`. Los demás pasan intactos.
 * Es un no-op (cero queries) si ningún paso declara `dynamicSource`.
 *
 * Cada `dynamicSource` distinto se consulta UNA sola vez, aunque lo declaren
 * varios pasos.
 */
export async function resolveDynamicSteps(
  steps: WorkflowStep[],
  ctx: DynamicResolveContext
): Promise<WorkflowStep[]> {
  if (!Array.isArray(steps) || steps.length === 0) return steps || [];
  if (!hasDynamicSteps(steps)) return steps;

  if (!ctx.companyId) {
    logger.warn("Falta companyId: los pasos dinámicos se dejan sin expandir");
    return steps;
  }

  const cache = new Map<string, ResolvedEntity[]>();
  const resolved: WorkflowStep[] = [];

  for (const step of steps) {
    const source = step?.metadata?.dynamicSource;
    if (!source) {
      resolved.push(step);
      continue;
    }

    const cacheKey = JSON.stringify(source);
    let entities = cache.get(cacheKey);
    if (!entities) {
      entities = await loadEntities(source, ctx);
      cache.set(cacheKey, entities);
    }

    if (entities.length === 0) {
      logger.warn(
        { stepId: step.id, entity: source.entity, companyId: ctx.companyId },
        "El paso dinámico no coincidió con ninguna entidad: se omite"
      );
      continue;
    }

    // A10 — tope de expansión. Las entidades vienen ordenadas por nombre, así
    // que el recorte es estable: la misma plantilla genera los mismos pasos.
    const limit = source.limit ?? MAX_DYNAMIC_STEPS;
    const included = entities.length > limit ? entities.slice(0, limit) : entities;
    if (included.length < entities.length) {
      logger.warn(
        {
          stepId: step.id,
          entity: source.entity,
          companyId: ctx.companyId,
          coincidieron: entities.length,
          tope: limit,
        },
        "Más entidades que el tope: se expanden las primeras por nombre. " +
          "Afina el filtro o sube 'metadata.dynamicSource.limit'"
      );
    }

    resolved.push(...included.map((entity) => expandStep(step, entity)));
  }

  // A10 — antes esto devolvía `[]` y la instancia se creaba igual, sin un solo
  // paso que capturar. Un filtro que no coincide con nada es un error de
  // configuración (etiqueta mal escrita, SKUs sin marcar), no un caso normal:
  // más vale que se vea al crear la instancia que a las 23:00 en la cocina.
  if (resolved.length === 0) {
    throw new DynamicStepsEmptyError(
      "Ningún paso quedó tras expandir los pasos dinámicos: revisa el filtro de la plantilla " +
        "(etiquetas, categoría o SKUs de alto valor sin marcar)."
    );
  }

  return resolved;
}
