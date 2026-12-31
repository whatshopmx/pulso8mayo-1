import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  inventoryAlerts,
  inventoryBatches,
  inventoryItems,
  workflowAssignments,
} from "@/lib/db/schema";
import { isAssignmentOverdue } from "@/lib/workflows/assignment-state";
import { COMPANY_ID, BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA } from "./seed-constants";
import { DEMO_CONTEXT, type DemoContext } from "./seed-demo-contract";
import { deriveSeedInventoryAlerts } from "./seed-inventory-fixtures";

export interface DemoFinalizeSummary {
  companyId: string;
  businessDate: string;
  version: string;
  finalizedAt: string;
  externalEffectsSuppressed: boolean;
  reconciledAlerts: number;
  reconciledAssignments: number;
  status: "COMPLETE" | "INCOMPLETE";
  error?: string;
}

export interface DemoFinalizeDeps {
  reconcileInventoryAlerts?: (companyId: string, now: Date) => Promise<number>;
  reconcileAssignments?: (companyId: string, now: Date) => Promise<number>;
}

const DEMO_BRANCH_IDS = [BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA];

/**
 * Reconcilia alertas activas de inventario después de todas las fases
 * (recepciones, ventas, producción y merma) usando exclusivamente los saldos
 * vigentes de `inventory_batches`. Idempotente en reintentos.
 */
async function defaultReconcileInventoryAlerts(companyId: string, now: Date): Promise<number> {
  const [items, batches] = await Promise.all([
    db
      .select({ id: inventoryItems.id, name: inventoryItems.name, minLevel: inventoryItems.minLevel })
      .from(inventoryItems)
      .where(eq(inventoryItems.companyId, companyId)),
    db
      .select({
        id: inventoryBatches.id,
        branchId: inventoryBatches.branchId,
        itemId: inventoryBatches.itemId,
        currentQuantity: inventoryBatches.currentQuantity,
        expirationDate: inventoryBatches.expirationDate,
      })
      .from(inventoryBatches)
      .where(inArray(inventoryBatches.branchId, DEMO_BRANCH_IDS)),
  ]);

  const itemsById = new Map(items.map((item) => [item.id, { id: item.id, name: item.name, minLevel: item.minLevel ?? 0 }]));
  const derived = deriveSeedInventoryAlerts({ companyId, batches, itemsById, now });

  await db.transaction(async (tx) => {
    await tx
      .delete(inventoryAlerts)
      .where(and(eq(inventoryAlerts.companyId, companyId), eq(inventoryAlerts.status, "ACTIVE")));
    if (derived.length > 0) {
      await tx.insert(inventoryAlerts).values(derived);
    }
  });

  return derived.length;
}

/**
 * Reconcilia `workflow_assignments.is_overdue` contra `ctx.now` usando la regla
 * canónica `isAssignmentOverdue` sin alterar asignaciones ya completadas.
 */
async function defaultReconcileAssignments(companyId: string, now: Date): Promise<number> {
  const rows = await db
    .select({
      id: workflowAssignments.id,
      status: workflowAssignments.status,
      dueDate: workflowAssignments.dueDate,
      isOverdue: workflowAssignments.isOverdue,
    })
    .from(workflowAssignments);

  let updated = 0;
  for (const row of rows) {
    const overdue = isAssignmentOverdue({ status: row.status, dueDate: row.dueDate }, now);
    if (Boolean(row.isOverdue) !== overdue) {
      await db
        .update(workflowAssignments)
        .set({ isOverdue: overdue })
        .where(eq(workflowAssignments.id, row.id));
      updated++;
    }
  }
  return updated;
}

/**
 * SA-16: Finalizador post-hechos del seed demo.
 * Corre después de la última fase (incluyendo banca, evidencia y aguinaldo)
 * con efectos externos suprimidos y nunca modifica snapshots financieros cerrados.
 */
export async function finalizeDemoProjections(
  ctx: DemoContext = DEMO_CONTEXT,
  deps: DemoFinalizeDeps = {},
): Promise<DemoFinalizeSummary> {
  const prevSuppress = process.env.DEMO_SUPPRESS_EXTERNAL_EFFECTS;
  process.env.DEMO_SUPPRESS_EXTERNAL_EFFECTS = "1";
  const now = new Date(ctx.now);

  try {
    const reconcileAlerts = deps.reconcileInventoryAlerts ?? defaultReconcileInventoryAlerts;
    const reconcileAssigns = deps.reconcileAssignments ?? defaultReconcileAssignments;

    const reconciledAlerts = await reconcileAlerts(COMPANY_ID, now);
    const reconciledAssignments = await reconcileAssigns(COMPANY_ID, now);

    return {
      companyId: COMPANY_ID,
      businessDate: ctx.businessDate,
      version: ctx.version,
      finalizedAt: new Date().toISOString(),
      externalEffectsSuppressed: true,
      reconciledAlerts,
      reconciledAssignments,
      status: "COMPLETE",
    };
  } catch (error) {
    return {
      companyId: COMPANY_ID,
      businessDate: ctx.businessDate,
      version: ctx.version,
      finalizedAt: new Date().toISOString(),
      externalEffectsSuppressed: true,
      reconciledAlerts: 0,
      reconciledAssignments: 0,
      status: "INCOMPLETE",
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (prevSuppress === undefined) delete process.env.DEMO_SUPPRESS_EXTERNAL_EFFECTS;
    else process.env.DEMO_SUPPRESS_EXTERNAL_EFFECTS = prevSuppress;
  }
}
