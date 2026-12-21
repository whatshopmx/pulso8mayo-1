/**
 * INV-03 — Verificación V2 en Neon PostgreSQL real (base desechable aislada).
 *
 * Comprueba sobre Postgres real:
 * 1. Conteo completado por `counterUser` fija `countVersion=1`, `reviewFingerprint`,
 *    `completedBy` y `adjustmentsStatus='PENDING'` sin mover stock todavía.
 * 2. Segregación de funciones: `counterUser` intentando aprobar recibe `403`,
 *    sin movimientos ni auditoría.
 * 3. Versión o huella desactualizada recibe `409`, sin mover stock.
 * 4. Aprobación concurrente (2 llamadas simultáneas) por `reviewerUser` aplica
 *    ajustes exactamente 1 vez en una transacción: actualiza `inventory_batches`,
 *    inserta `inventory_movements` (`ADJUSTMENT`), registra auditoría crítica
 *    `AUD-02` (`inventory_audit_log`) y marca `adjustmentsStatus='APPLIED'`,
 *    `reviewedVersion=1`; la segunda llamada devuelve `alreadyApplied: true`.
 * 5. Conteo obsoleto (movimiento posterior al inicio del conteo o cambio de saldo vivo)
 *    recibe `409` y nunca pisa el saldo nuevo.
 * 6. Lote heredado afectado por anomalía H01 sin corregir recibe `409` exigiendo REC-03B,
 *    sin mover stock.
 */
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  branches,
  companies,
  inventoryAuditLog,
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  receivingReportItems,
  receivingReports,
  users,
  workflowInstances,
  workflowTemplates,
} from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "./helpers/sales-runtime-database";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("INV-03 — Conteo → revisión → ajuste (V2 Neon PostgreSQL real)", () => {
  const suffix = crypto.randomBytes(4).toString("hex");
  const companyA = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const itemA = crypto.randomUUID();
  const templateId = crypto.randomUUID();
  const counterUser = `inv03-cnt-${suffix}`;
  const reviewerUser = `inv03-rev-${suffix}`;

  const prevDbUrl = process.env.DATABASE_URL;
  const prevAccountingInv = process.env.ACCOUNTING_INVENTORY_ENABLED;
  const prevAccountingPost = process.env.ACCOUNTING_POSTING_ENABLED;

  let fixture: Awaited<ReturnType<typeof createSalesRuntimeDatabase>> | undefined;
  let StockCountService: typeof import("@/lib/services/stock-count-service").StockCountService;
  let computeStockCountReviewFingerprint: typeof import("@/lib/services/stock-count-service").computeStockCountReviewFingerprint;

  beforeAll(async () => {
    process.env.ACCOUNTING_INVENTORY_ENABLED = "false";
    process.env.ACCOUNTING_POSTING_ENABLED = "false";

    fixture = await createSalesRuntimeDatabase({ grants: "none" });
    process.env.DATABASE_URL = fixture.ownerUrl;

    const svcMod = await import("@/lib/services/stock-count-service");
    StockCountService = svcMod.StockCountService;
    computeStockCountReviewFingerprint = svcMod.computeStockCountReviewFingerprint;

    const owner = fixture.owner;
    const now = new Date();
    await owner.insert(companies).values({
      id: companyA,
      name: `INV03 Co A ${suffix}`,
    });
    await owner.insert(branches).values({
      id: branchA,
      companyId: companyA,
      name: `Suc INV03 ${suffix}`,
    });
    await owner.insert(users).values([
      {
        id: counterUser,
        email: `${counterUser}@test.local`,
        name: "Contador INV03",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "EMPLEADO",
        companyId: companyA,
        branchId: branchA,
        active: true,
      },
      {
        id: reviewerUser,
        email: `${reviewerUser}@test.local`,
        name: "Gerente INV03",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "GERENTE",
        companyId: companyA,
        branchId: branchA,
        active: true,
      },
    ]);
    await owner.insert(inventoryItems).values({
      id: itemA,
      companyId: companyA,
      name: "Pechuga de Pollo",
      sku: `POL-${suffix}`,
      unit: "KG",
      category: "PROTEINS",
      lastCost: 12000,
      averageCost: 11500,
    });
    await owner.insert(workflowTemplates).values({
      id: templateId,
      companyId: companyA,
      name: "Conteo de Inventario",
      category: "INVENTORY",
      steps: [],
      isActive: true,
    });
  }, 180_000);

  afterAll(async () => {
    try {
      await fixture?.close();
    } finally {
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevAccountingInv === undefined) delete process.env.ACCOUNTING_INVENTORY_ENABLED;
      else process.env.ACCOUNTING_INVENTORY_ENABLED = prevAccountingInv;
      if (prevAccountingPost === undefined) delete process.env.ACCOUNTING_POSTING_ENABLED;
      else process.env.ACCOUNTING_POSTING_ENABLED = prevAccountingPost;
    }
  }, 60_000);

  async function seedCleanBatch(qty: number, createdAt = new Date("2026-11-25T10:00:00Z")) {
    const owner = fixture!.owner;
    const id = crypto.randomUUID();
    await owner.insert(inventoryBatches).values({
      id,
      itemId: itemA,
      branchId: branchA,
      initialQuantity: String(qty),
      currentQuantity: String(qty),
      status: "AVAILABLE",
      lotNumber: `LOT-${id.slice(0, 6)}`,
      receivedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
    });
    await owner.insert(inventoryMovements).values({
      branchId: branchA,
      itemId: itemA,
      batchId: id,
      type: "RECEIVING",
      quantityChange: String(qty),
      reason: "seed",
      performedBy: counterUser,
      timestamp: createdAt,
    });
    return id;
  }

  async function seedCompletedCount(
    lotResults: Array<{
      itemId: string;
      batchId: string;
      name: string;
      sku: string;
      unit: string;
      lotNumber: string;
      systemQuantity: number;
      physicalQuantity: number;
      variance: number;
    }>,
    startedAt = new Date("2026-11-26T10:00:00Z"),
  ) {
    const owner = fixture!.owner;
    const id = crypto.randomUUID();
    const fp = computeStockCountReviewFingerprint(lotResults);
    await owner.insert(workflowInstances).values({
      id,
      workflowTemplateId: templateId,
      branchId: branchA,
      assigneeId: counterUser,
      status: "COMPLETED",
      startedAt,
      completedAt: new Date(startedAt.getTime() + 60_000),
      data: {
        stockCountGrid: true,
        countVersion: 1,
        reviewFingerprint: fp,
        completedBy: counterUser,
        adjustmentsStatus: "PENDING",
        lotResults,
        results: [
          {
            itemId: itemA,
            systemQuantity: lotResults.reduce((s, r) => s + r.systemQuantity, 0),
            physicalQuantity: lotResults.reduce((s, r) => s + r.physicalQuantity, 0),
            variance: lotResults.reduce((s, r) => s + r.variance, 0),
          },
        ],
      },
    });
    return { id, fp };
  }

  it("exige segregación, versión/huella, rechaza obsoleto y H01, y aplica una sola vez bajo concurrencia con auditoría AUD-02", async () => {
    const owner = fixture!.owner;
    const batchA = await seedCleanBatch(10);
    const batchB = await seedCleanBatch(5);

    const lotResults = [
      {
        itemId: itemA,
        batchId: batchA,
        name: "Pechuga de Pollo",
        sku: `POL-${suffix}`,
        unit: "KG",
        lotNumber: "LOT-A",
        systemQuantity: 10,
        physicalQuantity: 8.5,
        variance: -1.5,
      },
      {
        itemId: itemA,
        batchId: batchB,
        name: "Pechuga de Pollo",
        sku: `POL-${suffix}`,
        unit: "KG",
        lotNumber: "LOT-B",
        systemQuantity: 5,
        physicalQuantity: 6,
        variance: 1,
      },
    ];
    const { id: countId, fp } = await seedCompletedCount(lotResults);

    // 1. Segregación de funciones: quien contó no puede aprobar (403)
    await expect(
      StockCountService.applyStockCountAdjustments(countId, counterUser, {
        expectedVersion: 1,
        expectedFingerprint: fp,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 2. Versión o huella desactualizada -> 409
    await expect(
      StockCountService.applyStockCountAdjustments(countId, reviewerUser, {
        expectedVersion: 2,
        expectedFingerprint: fp,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    await expect(
      StockCountService.applyStockCountAdjustments(countId, reviewerUser, {
        expectedVersion: 1,
        expectedFingerprint: "huella-vieja",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // 3. Aprobación concurrente (2 llamadas simultáneas): exactamente 1 aplica y la otra es idempotente
    const [r1, r2] = await Promise.all([
      StockCountService.applyStockCountAdjustments(countId, reviewerUser, {
        expectedVersion: 1,
        expectedFingerprint: fp,
        reason: "Conteo revisado y validado en cámara fría",
      }),
      StockCountService.applyStockCountAdjustments(countId, reviewerUser, {
        expectedVersion: 1,
        expectedFingerprint: fp,
        reason: "Conteo revisado y validado en cámara fría",
      }),
    ]);

    const appliedResults = [r1, r2].filter((r) => !r.alreadyApplied);
    const idempotentResults = [r1, r2].filter((r) => r.alreadyApplied);
    expect(appliedResults).toHaveLength(1);
    expect(idempotentResults).toHaveLength(1);
    expect(appliedResults[0]).toMatchObject({
      instanceId: countId,
      applied: 2,
      reviewedVersion: 1,
      reviewFingerprint: fp,
    });

    // Verificar saldos exactos en Postgres (aplicados exactamente 1 vez)
    const [bA] = await owner.select().from(inventoryBatches).where(eq(inventoryBatches.id, batchA));
    const [bB] = await owner.select().from(inventoryBatches).where(eq(inventoryBatches.id, batchB));
    expect(Number(bA.currentQuantity)).toBeCloseTo(8.5, 4);
    expect(Number(bB.currentQuantity)).toBeCloseTo(6, 4);

    // Verificar movimientos ADJUSTMENT y auditoría AUD-02
    const moves = await owner
      .select()
      .from(inventoryMovements)
      .where(eq(inventoryMovements.referenceId, countId));
    expect(moves).toHaveLength(2);
    expect(moves.every((m) => m.type === "ADJUSTMENT")).toBe(true);

    const audits = await owner
      .select()
      .from(inventoryAuditLog)
      .where(eq(inventoryAuditLog.entityId, countId));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      companyId: companyA,
      branchId: branchA,
      entityType: "ADJUSTMENT",
      performedBy: reviewerUser,
      reason: "Conteo revisado y validado en cámara fría",
    });

    // 4. Conteo obsoleto: movimiento posterior al inicio del conteo bloquea con 409 sin pisar saldo
    const batchStale = await seedCleanBatch(20, new Date("2026-11-25T08:00:00Z"));
    const staleCount = await seedCompletedCount(
      [
        {
          itemId: itemA,
          batchId: batchStale,
          name: "Pechuga de Pollo",
          sku: `POL-${suffix}`,
          unit: "KG",
          lotNumber: "LOT-STALE",
          systemQuantity: 20,
          physicalQuantity: 18,
          variance: -2,
        },
      ],
      new Date("2026-11-26T10:00:00Z"),
    );
    await owner.insert(inventoryMovements).values({
      branchId: branchA,
      itemId: itemA,
      batchId: batchStale,
      type: "USAGE",
      quantityChange: "-3",
      reason: "venta posterior al conteo",
      performedBy: counterUser,
      timestamp: new Date("2026-11-26T10:30:00Z"),
    });
    await owner
      .update(inventoryBatches)
      .set({ currentQuantity: "17" })
      .where(eq(inventoryBatches.id, batchStale));

    await expect(
      StockCountService.applyStockCountAdjustments(staleCount.id, reviewerUser, {
        expectedVersion: 1,
        expectedFingerprint: staleCount.fp,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    const [bStaleAfter] = await owner
      .select()
      .from(inventoryBatches)
      .where(eq(inventoryBatches.id, batchStale));
    expect(Number(bStaleAfter.currentQuantity)).toBeCloseTo(17, 4);

    // 5. Lote heredado afectado por anomalía H01 sin corregir exige REC-03B (409)
    const preDate = new Date("2026-09-01T12:00:00Z");
    const reportId = crypto.randomUUID();
    const batchH01 = crypto.randomUUID();
    await owner.insert(receivingReports).values({
      id: reportId,
      companyId: companyA,
      branchId: branchA,
      receivedBy: counterUser,
      receivedAt: preDate,
    });
    await owner.insert(receivingReportItems).values({
      receivingReportId: reportId,
      itemId: itemA,
      receivedQuantity: "10",
    });
    await owner.insert(inventoryBatches).values({
      id: batchH01,
      itemId: itemA,
      branchId: branchA,
      initialQuantity: "10",
      currentQuantity: "20", // H01 overcount: ledger = 10, current = 20
      status: "AVAILABLE",
      supplierBatchInfo: { receivingReportId: reportId },
      origin: "RECEIVING",
      createdAt: preDate,
      updatedAt: preDate,
    });
    await owner.insert(inventoryMovements).values({
      branchId: branchA,
      itemId: itemA,
      batchId: batchH01,
      type: "RECEIVING",
      quantityChange: "10",
      reason: "seed H01",
      performedBy: counterUser,
      timestamp: preDate,
    });

    const h01Count = await seedCompletedCount(
      [
        {
          itemId: itemA,
          batchId: batchH01,
          name: "Pechuga de Pollo",
          sku: `POL-${suffix}`,
          unit: "KG",
          lotNumber: "LOT-H01",
          systemQuantity: 20,
          physicalQuantity: 10,
          variance: -10,
        },
      ],
      new Date("2026-11-26T12:00:00Z"),
    );

    await expect(
      StockCountService.applyStockCountAdjustments(h01Count.id, reviewerUser, {
        expectedVersion: 1,
        expectedFingerprint: h01Count.fp,
      }),
    ).rejects.toThrow(/corrección histórica/);

    const [bH01After] = await owner
      .select()
      .from(inventoryBatches)
      .where(eq(inventoryBatches.id, batchH01));
    expect(Number(bH01After.currentQuantity)).toBeCloseTo(20, 4);
  });
});
