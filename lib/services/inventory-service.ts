import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { inventoryItems, inventoryBatches, inventoryMovements, suppliers, inventoryPriceHistory, inventoryTransfers, inventoryTransferItems, inventoryTransferAllocations, inventoryWaste, inventoryPeriods, companies, branches, branchInventoryParConfigs } from "@/lib/db/schema";
import { eq, and, sql, desc, inArray, gte, lte, or, ilike, ne, isNull } from "drizzle-orm";
import { ApiError } from "@/lib/api/error";
import { assertTransferWriteEnabled } from "@/lib/inventory/transfer-capability";
import { compareTransferQuantities, parseTransferQuantity } from "@/lib/inventory/transfer-quantity";
import { allocateScopedBatches, type DbExecutor } from "./fefo-allocator";
import { normalizeSku, duplicateSkuMessage, isUniqueViolation } from "@/lib/inventory/sku";

/**
 * C17.3 — pertenencia de sucursales y artículos a la empresa, para el recorrido
 * de transferencias. La creación aceptaba destino, artículos y lote del cuerpo
 * sin comprobar de qué empresa eran; con una sucursal ajena de destino se
 * montaba una transferencia que `shipTransfer` descontaba del lote que hallara.
 *
 * Falla con 400 nombrando lo que no cuadra (no un 500 genérico): quien lo
 * ve recarga el catálogo, no investiga un stack.
 */
async function assertBranchesOfCompany(companyId: string, branchIds: string[]): Promise<void> {
    const unicas = [...new Set(branchIds)];
    if (unicas.length === 0) return;

    const propias = await db
        .select({ id: branches.id })
        .from(branches)
        .where(and(inArray(branches.id, unicas), eq(branches.companyId, companyId)));

    if (propias.length !== unicas.length) {
        throw ApiError.badRequest(
            "La sucursal seleccionada no existe para esta empresa. Recarga el catálogo e inténtalo de nuevo."
        );
    }
}

async function assertItemsOfCompany(companyId: string, itemIds: string[]): Promise<void> {
    const unicos = [...new Set(itemIds)];
    if (unicos.length === 0) return;

    const propios = await db
        .select({ id: inventoryItems.id })
        .from(inventoryItems)
        .where(and(inArray(inventoryItems.id, unicos), eq(inventoryItems.companyId, companyId)));

    if (propios.length !== unicos.length) {
        throw ApiError.badRequest(
            "Uno o más artículos no pertenecen a esta empresa. Recarga el catálogo e inténtalo de nuevo."
        );
    }
}

/** `tx` de `db.transaction` o `db`: la misma API de queries que usa el servicio. */
type TxLike = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Entrada de `recordMovement`: el movimiento que mueve el saldo del lote. */
export interface RecordMovementInput {
  branchId: string;
  itemId: string;
  batchId?: string;
  type: 'RECEIVING' | 'USAGE' | 'ADJUSTMENT' | 'TRANSFER' | 'WASTE' | 'RETURN';
  quantityChange: number;
  reason?: string;
  performedBy: string;
  referenceId?: string;
  fromLocationId?: string;
  toLocationId?: string;
}

async function loadTransferInTx(tx: TxLike, transferId: string) {
    const [transfer] = await tx.select()
        .from(inventoryTransfers)
        .where(eq(inventoryTransfers.id, transferId))
        .limit(1);
    return transfer ?? null;
}

/**
 * Las dos sucursales de la transferencia —origen y destino— son de la empresa.
 * Sólo sucursales: `inventory_transfers` no guarda empresa, y su alcance se
 * resuelve por las sucursales que une.
 */
async function transferBelongsToCompany(
    tx: TxLike,
    companyId: string,
    transfer: { fromBranchId: string; toBranchId: string },
): Promise<boolean> {
    const propias = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(
            inArray(branches.id, [transfer.fromBranchId, transfer.toBranchId]),
            eq(branches.companyId, companyId),
        ));
    const ids = new Set(propias.map((row) => row.id));
    return ids.has(transfer.fromBranchId) && ids.has(transfer.toBranchId);
}

export class InventoryService {

    // --- Items ---

    static async getItems(companyId: string, search?: string) {
        const conditions = [
            eq(inventoryItems.companyId, companyId),
            eq(inventoryItems.active, true),
        ];

        if (search) {
            conditions.push(
                or(
                    ilike(inventoryItems.name, `%${search}%`),
                    ilike(inventoryItems.sku, `%${search}%`),
                    ilike(inventoryItems.barcode, `%${search}%`),
                )
            );
        }

        return db.select()
            .from(inventoryItems)
            .where(and(...conditions));
    }

    static async getItem(id: string) {
        return db.query.inventoryItems.findFirst({
            where: eq(inventoryItems.id, id)
        });
    }

    /** Fase 4: regla 80/20 — máx. 30 SKUs de alto valor por empresa. */
    static async assertHighValueLimit(companyId: string, excludeItemId?: string) {
        const rows = await db
            .select({ n: sql<number>`count(*)` })
            .from(inventoryItems)
            .where(
                and(
                    eq(inventoryItems.companyId, companyId),
                    eq(inventoryItems.isHighValue, true),
                    excludeItemId ? ne(inventoryItems.id, excludeItemId) : undefined
                )
            );
        return Number(rows[0]?.n ?? 0);
    }

    static async createItem(data: typeof inventoryItems.$inferInsert & { userId?: string }) {
        // Fase 4: no exceder 30 SKUs de alto valor al crear.
        if (data.isHighValue && data.companyId) {
            const current = await this.assertHighValueLimit(data.companyId);
            if (current >= 30) {
                throw new Error(
                    `Límite de SKUs de alto valor alcanzado (${current} de 30). Marca máximo 30 SKUs (los que concentran el 80% del costo) para no abandonar el conteo semanal.`
                );
            }
        }

        const sku = data.sku === undefined ? undefined : normalizeSku(data.sku);
        let item: typeof inventoryItems.$inferSelect;
        try {
            [item] = await db.insert(inventoryItems).values({
                ...data,
                ...(sku !== undefined ? { sku } : {}),
            }).returning();
        } catch (error) {
            if (isUniqueViolation(error)) {
                throw ApiError.conflict(duplicateSkuMessage(sku ?? "indicado"));
            }
            throw error;
        }

        // Initial Price History Logic if cost is provided
        if (data.lastCost && data.userId) {
            await db.insert(inventoryPriceHistory).values({
                itemId: item.id,
                newCost: data.lastCost,
                changedBy: data.userId,
            });
        }

        return item;
    }

    static async updateItem(id: string, data: Partial<typeof inventoryItems.$inferInsert>, userId?: string, executor?: DbExecutor) {
        const q = executor ?? db;
        const sku = data.sku === undefined ? undefined : normalizeSku(data.sku);
        // Fase 4: si se enciende isHighValue, validar el límite de 30 SKUs.
        if (data.isHighValue === true) {
            const currentItem = await this.getItem(id);
            if (currentItem?.companyId && !currentItem.isHighValue) {
                const current = await this.assertHighValueLimit(currentItem.companyId, id);
                if (current >= 30) {
                    throw new Error(
                        `Límite de SKUs de alto valor alcanzado (${current} de 30). Desmarca otro SKU antes de marcar este como alto valor.`
                    );
                }
            }
        }

        // 1. Check if cost changed
        if (data.lastCost !== undefined && userId) {
            const currentItem = await this.getItem(id);
            if (currentItem && currentItem.lastCost !== data.lastCost) {
                await q.insert(inventoryPriceHistory).values({
                    itemId: id,
                    previousCost: currentItem.lastCost,
                    newCost: data.lastCost,
                    supplierId: data.supplierId || currentItem.supplierId,
                    changedBy: userId,
                });
            }
        }

        try {
            const [item] = await q.update(inventoryItems)
                .set({
                    ...data,
                    ...(sku !== undefined ? { sku } : {}),
                    updatedAt: new Date(),
                })
                .where(eq(inventoryItems.id, id))
                .returning();
            return item;
        } catch (error) {
            if (isUniqueViolation(error)) {
                throw ApiError.conflict(duplicateSkuMessage(sku ?? "indicado"));
            }
            throw error;
        }
    }

    // --- Batches ---

    static async getBatches(itemId: string, branchId: string) {
        return db.select()
            .from(inventoryBatches)
            .where(
                and(
                    eq(inventoryBatches.itemId, itemId),
                    eq(inventoryBatches.branchId, branchId)
                )
            )
            .orderBy(desc(inventoryBatches.expirationDate));
    }

    static async createBatch(data: typeof inventoryBatches.$inferInsert) {
        const [batch] = await db.insert(inventoryBatches).values(data).returning();
        return batch;
    }

    /**
     * Alta de un lote recibido: crea el lote y registra su movimiento de entrada
     * en una sola transacción, con **un único dueño del incremento**.
     *
     * Antes cada llamador creaba el lote con `currentQuantity = quantity` y
     * después registraba el movimiento `RECEIVING` con `quantityChange = quantity`;
     * `recordMovement` vuelve a sumar sobre el lote, así que recibir 10 dejaba 20.
     * El lote nace en cero y sólo el movimiento lo incrementa: `currentQuantity`
     * queda como la suma del ledger, no como una segunda fuente de verdad.
     *
     * El lote resultante se relee dentro de la transacción para devolver el saldo
     * ya aplicado (el `INSERT` en cero no es el saldo final) junto con el
     * movimiento que lo incrementó.
     */
    static async createReceivingBatch(
        batchData: Omit<typeof inventoryBatches.$inferInsert, 'currentQuantity'>,
        movement: Omit<RecordMovementInput, 'batchId'>,
        executor?: DbExecutor
    ) {
        const run = async (q: DbExecutor) => {
            const [batch] = await q
                .insert(inventoryBatches)
                .values({ ...batchData, currentQuantity: '0' })
                .returning();

            const recordedMovement = await InventoryService.recordMovement(
                { ...movement, batchId: batch.id },
                q
            );

            const [updated] = await q
                .select()
                .from(inventoryBatches)
                .where(eq(inventoryBatches.id, batch.id))
                .limit(1);

            return { batch: updated ?? batch, movement: recordedMovement };
        };

        // Sin executor abre su propia transacción (llamador suelto); con executor
        // se une a la transacción de la recepción para que lote, movimiento y
        // reporte sean atómicos.
        if (!executor) return db.transaction((tx) => run(tx));
        return run(executor);
    }

    // --- Transactions (Movements) ---

  static async recordMovement(data: RecordMovementInput, executor?: DbExecutor) {
   // Si el llamador ya está dentro de una transacción (p.ej. un `db.transaction`
   // que tomó `FOR UPDATE` en el allocator FEFO), correr en esa misma conexión:
   // abrir otra aquí haría que sus escrituras esperaran el lock del lote que
   // esta transacción ya tomó → deadlock. Por defecto, transacción propia.
   const run = async (q: DbExecutor) => {
   const [movement] = await q.insert(inventoryMovements).values({
   branchId: data.branchId,
   itemId: data.itemId,
   batchId: data.batchId,
   type: data.type,
   quantityChange: String(data.quantityChange), // numeric(12,4): string en TS
   reason: data.reason,
   performedBy: data.performedBy,
   referenceId: data.referenceId,
   fromLocationId: data.fromLocationId,
   toLocationId: data.toLocationId,
   }).returning();

            // 2. Update Batch if exists
            if (data.batchId) {
                await q.update(inventoryBatches)
                    .set({
                        currentQuantity: sql`${inventoryBatches.currentQuantity} + ${data.quantityChange}`,
                        updatedAt: new Date()
                    })
                    .where(eq(inventoryBatches.id, data.batchId));
            }

            // 3. Recalculate company-wide weighted averageCost & deterministic lastCost for RECEIVING (INV-REM-07)
            if (data.type === 'RECEIVING') {
             const batches = await q.select({
              unitCost: inventoryBatches.unitCost,
              currentQuantity: inventoryBatches.currentQuantity,
             })
              .from(inventoryBatches)
              .where(
               and(
                eq(inventoryBatches.itemId, data.itemId),
                eq(inventoryBatches.status, 'AVAILABLE'),
                sql`${inventoryBatches.currentQuantity} > 0`,
                sql`${inventoryBatches.unitCost} IS NOT NULL`,
               )
              )
              .orderBy(desc(inventoryBatches.receivedAt), desc(inventoryBatches.createdAt));

             if (batches.length > 0) {
              const totalQty = batches.reduce((s, b) => s + Number(b.currentQuantity), 0);
              const totalCost = batches.reduce((s, b) => s + Number(b.currentQuantity) * Number(b.unitCost), 0);
              const avgCost = totalQty > 0 ? Math.round(totalCost / totalQty) : 0;
              const latestUnitCost = batches[0]?.unitCost ?? avgCost;

              await q.update(inventoryItems)
               .set({
                averageCost: avgCost,
                averageCostUpdatedAt: new Date(),
                lastCost: latestUnitCost,
                updatedAt: new Date(),
               })
               .where(eq(inventoryItems.id, data.itemId));
             }
            }

            return movement;
        };

   if (!executor || executor === db) {
     return db.transaction((tx) => run(tx));
   }
   return run(executor);
    }

    // --- Period Validation ---

    static async ensureOpenPeriod(companyId: string, branchId: string, tx?: any) {
     const dbTx = tx || db;
     const openPeriod = await dbTx.query.inventoryPeriods.findFirst({
      where: and(
       eq(inventoryPeriods.branchId, branchId),
       eq(inventoryPeriods.status, 'OPEN'),
       gte(inventoryPeriods.periodEnd, new Date()),
      ),
      orderBy: desc(inventoryPeriods.periodStart),
     });

     if (openPeriod) return openPeriod;

     const lastClosed = await dbTx.query.inventoryPeriods.findFirst({
      where: and(
       eq(inventoryPeriods.branchId, branchId),
       eq(inventoryPeriods.status, 'CLOSED'),
      ),
      orderBy: desc(inventoryPeriods.periodEnd),
     });

     const periodStart = lastClosed ? lastClosed.periodEnd : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
     const [period] = await dbTx.insert(inventoryPeriods).values({
      companyId,
      branchId,
      periodStart,
      periodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      status: 'OPEN',
     }).returning();

     return period;
    }

    static async getBranchAverageCost(itemId: string, branchId: string): Promise<number | null> {
        const batches = await db.select({
            unitCost: inventoryBatches.unitCost,
            currentQuantity: inventoryBatches.currentQuantity,
        })
            .from(inventoryBatches)
            .where(
                and(
                    eq(inventoryBatches.itemId, itemId),
                    eq(inventoryBatches.branchId, branchId),
                    eq(inventoryBatches.status, 'AVAILABLE'),
                    sql`${inventoryBatches.currentQuantity} > 0`,
                    sql`${inventoryBatches.unitCost} IS NOT NULL`,
                )
            );

        if (batches.length === 0) return null;
        const totalQty = batches.reduce((s, b) => s + Number(b.currentQuantity), 0);
        if (totalQty <= 0) return null;
        const totalCost = batches.reduce((s, b) => s + Number(b.currentQuantity) * Number(b.unitCost), 0);
        return Math.round(totalCost / totalQty);
    }

    static async getStockLevel(itemId: string, branchId: string) {
        // Sum of all generic available batches
        const result = await db.select({
            total: sql<number>`sum(${inventoryBatches.currentQuantity})`
        })
            .from(inventoryBatches)
            .where(
                and(
                    eq(inventoryBatches.itemId, itemId),
                    eq(inventoryBatches.branchId, branchId),
                    eq(inventoryBatches.status, 'AVAILABLE')
                )
            );

        return Number(result[0]?.total || 0);
    }

    static async getMovements(itemId: string, branchId: string) {
        return db.select()
            .from(inventoryMovements)
            .where(
                and(
                    eq(inventoryMovements.itemId, itemId),
                    eq(inventoryMovements.branchId, branchId)
                )
            )
            .orderBy(desc(inventoryMovements.timestamp));
    }

    // --- Suppliers ---

    static async getSuppliers(companyId: string) {
        return db.select()
            .from(suppliers)
            .where(
                and(
                    eq(suppliers.companyId, companyId),
                    eq(suppliers.active, true)
                )
            )
            .orderBy(desc(suppliers.createdAt));
    }

    static async getSupplier(id: string) {
        return db.query.suppliers.findFirst({
            where: eq(suppliers.id, id)
        });
    }

    // --- Stock Management ---

    static async getAllStockLevels(branchId: string) {
        // Get all items with their total stock levels for a branch
        const result = await db.select({
            itemId: inventoryBatches.itemId,
            totalStock: sql<number>`sum(${inventoryBatches.currentQuantity})`,
            batchCount: sql<number>`count(${inventoryBatches.id})`,
        })
        .from(inventoryBatches)
        .where(
            and(
                eq(inventoryBatches.branchId, branchId),
                eq(inventoryBatches.status, 'AVAILABLE')
            )
        )
        .groupBy(inventoryBatches.itemId);

        return result;
    }

    static async getItemsWithLowStock(branchId: string, minLevel?: number) {
        // INV-REM-10: partir del catálogo activo de la empresa de la sucursal +
        // branchInventoryParConfigs (INV-05) para incluir ítems con stock 0.
        const [branch] = await db.select({ companyId: branches.companyId })
            .from(branches)
            .where(eq(branches.id, branchId))
            .limit(1);

        if (!branch) return [];

        const [items, stockLevels, parConfigs] = await Promise.all([
            db.select({
                id: inventoryItems.id,
                name: inventoryItems.name,
                sku: inventoryItems.sku,
                minLevel: inventoryItems.minLevel,
                unit: inventoryItems.unit,
            })
                .from(inventoryItems)
                .where(and(
                    eq(inventoryItems.companyId, branch.companyId),
                    eq(inventoryItems.active, true),
                )),
            db.select({
                itemId: inventoryBatches.itemId,
                totalStock: sql<string>`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`,
            })
                .from(inventoryBatches)
                .where(and(
                    eq(inventoryBatches.branchId, branchId),
                    eq(inventoryBatches.status, 'AVAILABLE'),
                ))
                .groupBy(inventoryBatches.itemId),
            db.select({
                itemId: branchInventoryParConfigs.itemId,
                minLevel: branchInventoryParConfigs.minLevel,
            })
                .from(branchInventoryParConfigs)
                .where(and(
                    eq(branchInventoryParConfigs.companyId, branch.companyId),
                    eq(branchInventoryParConfigs.branchId, branchId),
                )),
        ]);

        const stockMap = new Map(stockLevels.map(s => [s.itemId, Number(s.totalStock ?? 0)]));
        const parMinMap = new Map(parConfigs.map(c => [c.itemId, Number(c.minLevel ?? 0)]));

        return items.filter(item => {
            const currentStock = stockMap.get(item.id) ?? 0;
            const threshold = minLevel ?? parMinMap.get(item.id) ?? item.minLevel ?? 0;
            return threshold > 0 && currentStock < threshold;
        });
    }

    // --- Transfers ---

    static async createTransfer(data: {
        companyId: string;
        fromBranchId: string;
        toBranchId: string;
        requestedBy: string;
        items: Array<{
            itemId: string;
            batchId?: string;
            requestedQuantity: number;
            notes?: string;
        }>;
        notes?: string;
    }) {
        // C17.3 — pertenencia antes de escribir. La creación aceptaba destino,
        // artículos y lote del cuerpo sin comprobar de qué empresa eran: con el
        // id de una sucursal ajena se montaba una transferencia que después
        // `shipTransfer` descontaba — de la sucursal ajena, que es donde estaba
        // el lote. Sin transferencia no hay envío, así que la guarda va aquí.
        await assertBranchesOfCompany(data.companyId, [data.fromBranchId, data.toBranchId]);
        await assertItemsOfCompany(data.companyId, data.items.map((item) => item.itemId));
        if (data.fromBranchId === data.toBranchId) {
            throw ApiError.badRequest(
                "La transferencia envía de una sucursal a la misma sucursal: elige un destino distinto."
            );
        }
        return await db.transaction(async (tx) => {
            // INV-REM-09: folio único sin race condition (antes count(*) + 1
            // colisionaba con 23505 entre transferencias concurrentes).
            const now = new Date();
            const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
            const uniqueSuffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
            const transferNumber = `TRF-${yearMonth}-${uniqueSuffix}`;

            // Create transfer header
            const [transfer] = await tx.insert(inventoryTransfers).values({
                transferNumber,
                fromBranchId: data.fromBranchId,
                toBranchId: data.toBranchId,
                status: 'PENDING',
                requestedBy: data.requestedBy,
                notes: data.notes,
            }).returning();

            // Create transfer items
            // QSR-07 — la cantidad se valida y canonicaliza a numeric(12,4):
            // 1.5 kg viaja sin redondeo; más de 4 decimales se rechaza.
            const transferItemsData = data.items.map(item => ({
                transferId: transfer.id,
                itemId: item.itemId,
                batchId: item.batchId,
                requestedQuantity: parseTransferQuantity(item.requestedQuantity, { field: "requestedQuantity" }),
                notes: item.notes,
            }));

            const transferItems = await tx.insert(inventoryTransferItems).values(transferItemsData).returning();

            return { transfer, items: transferItems };
        });
    }

    static async getTransfer(id: string, companyId: string) {
        const [transfer] = await db.select()
            .from(inventoryTransfers)
            .where(eq(inventoryTransfers.id, id))
            .limit(1);

        if (!transfer) return null;

        // C17.3 — la transferencia se consulta por id, y el id no dice de qué
        // empresa es: sin esta guarda, el detalle era legible para cualquier
        // usuario autenticado que tuviera un UUID. Una transferencia ajena se
        // lee como no encontrada: el 404 no filtra su existencia.
        if (!(await transferBelongsToCompany(db, companyId, transfer))) return null;

        const items = await db.select({
            id: inventoryTransferItems.id,
            itemId: inventoryTransferItems.itemId,
            requestedQuantity: inventoryTransferItems.requestedQuantity,
            approvedQuantity: inventoryTransferItems.approvedQuantity,
            shippedQuantity: inventoryTransferItems.shippedQuantity,
            receivedQuantity: inventoryTransferItems.receivedQuantity,
            itemName: inventoryItems.name,
            itemSku: inventoryItems.sku,
            itemUnit: inventoryItems.unit,
        })
        .from(inventoryTransferItems)
        .leftJoin(inventoryItems, eq(inventoryTransferItems.itemId, inventoryItems.id))
        .where(eq(inventoryTransferItems.transferId, id));

        // QSR-09 — la pantalla captura la recepción por lote.
        const asignaciones = await db.select()
            .from(inventoryTransferAllocations)
            .where(eq(inventoryTransferAllocations.transferId, id))
            .orderBy(inventoryTransferAllocations.expirationDate, inventoryTransferAllocations.id);

        return {
            ...transfer,
            items: items.map(item => ({
                ...item,
                allocations: asignaciones.filter(asignacion => asignacion.transferItemId === item.id),
            })),
        };
    }

    static async getTransfersByBranch(branchId: string, role: 'from' | 'to' | 'both' = 'both') {
        const conditions = [];
        
        if (role === 'from') {
            conditions.push(eq(inventoryTransfers.fromBranchId, branchId));
        } else if (role === 'to') {
            conditions.push(eq(inventoryTransfers.toBranchId, branchId));
        } else {
            conditions.push(
                sql`${inventoryTransfers.fromBranchId} = ${branchId} OR ${inventoryTransfers.toBranchId} = ${branchId}`
            );
        }

        const transfers = await db.select()
            .from(inventoryTransfers)
            .where(and(...conditions))
            .orderBy(desc(inventoryTransfers.requestedAt));

        if (transfers.length === 0) return [];

        const transferIds = transfers.map(t => t.id);

        const items = await db.select({
            id: inventoryTransferItems.id,
            transferId: inventoryTransferItems.transferId,
            itemId: inventoryTransferItems.itemId,
            requestedQuantity: inventoryTransferItems.requestedQuantity,
            approvedQuantity: inventoryTransferItems.approvedQuantity,
            shippedQuantity: inventoryTransferItems.shippedQuantity,
            receivedQuantity: inventoryTransferItems.receivedQuantity,
            itemName: inventoryItems.name,
            itemSku: inventoryItems.sku,
            itemUnit: inventoryItems.unit,
        })
        .from(inventoryTransferItems)
        .leftJoin(inventoryItems, eq(inventoryTransferItems.itemId, inventoryItems.id))
        .where(inArray(inventoryTransferItems.transferId, transferIds));

        // QSR-09 — recepción por lote: el desglose viaja con cada partida.
        const asignaciones = await db.select()
            .from(inventoryTransferAllocations)
            .where(inArray(inventoryTransferAllocations.transferId, transferIds))
            .orderBy(inventoryTransferAllocations.expirationDate, inventoryTransferAllocations.id);

        return transfers.map(t => ({
            transfer: t,
            items: items.filter(item => item.transferId === t.id).map(item => ({
                ...item,
                allocations: asignaciones.filter(asignacion => asignacion.transferItemId === item.id),
            })),
        }));
    }

    static async approveTransfer(transferId: string, companyId: string, approvedBy: string, items?: Array<{ id: string; approvedQuantity: number }>) {
        return await db.transaction(async (tx) => {
            // C17.3 — la transición se busca por id: sin empresa, cualquier
            // usuario autenticado con el UUID aprobaba una transferencia ajena.
            const original = await loadTransferInTx(tx, transferId);
            if (!original || !(await transferBelongsToCompany(tx, companyId, original))) {
                throw ApiError.notFound("Transferencia no encontrada");
            }

            // Update transfer status
            const [transfer] = await tx.update(inventoryTransfers)
                .set({
                    status: 'APPROVED',
                    approvedBy,
                    approvedAt: new Date(),
                })
                .where(eq(inventoryTransfers.id, transferId))
                .returning();

            // Update item quantities if provided
            if (items && items.length > 0) {
                for (const item of items) {
                    // QSR-07 — misma precisión que la solicitud y el envío.
                    const approved = parseTransferQuantity(item.approvedQuantity, { field: "approvedQuantity" });
                    await tx.update(inventoryTransferItems)
                        .set({ approvedQuantity: approved })
                        .where(
                            and(
                                eq(inventoryTransferItems.transferId, transferId),
                                eq(inventoryTransferItems.id, item.id)
                            )
                        );
                }
            }

            return transfer;
        });
    }

    static async rejectTransfer(transferId: string, companyId: string, rejectedBy: string, reason: string) {
  return await db.transaction(async (tx) => {
    // C17.3 — misma guarda que approve: la transición no decide sobre una
    // transferencia que no es de la empresa.
    const original = await loadTransferInTx(tx, transferId);
    if (!original || !(await transferBelongsToCompany(tx, companyId, original))) {
      throw ApiError.notFound("Transferencia no encontrada");
    }
    const [transfer] = await tx.update(inventoryTransfers)
    .set({
      status: 'REJECTED',
      approvedBy: rejectedBy,
      approvedAt: new Date(), // Use approvedAt as timestamp for the rejection action
      rejectionReason: reason,
    })
    .where(eq(inventoryTransfers.id, transferId))
    .returning();

    return transfer;
  });
}

    static async shipTransfer(transferId: string, companyId: string, shippedBy: string) {
  // QSR-04 — el envío pierde lote/caducidad/costo (P0-01): cerrado en el
  // servicio, no sólo en la ruta, para que ningún otro llamador lo evada.
  assertTransferWriteEnabled("ship");
  return await db.transaction(async (tx) => {
    // Get transfer
    const [transfer] = await tx.select()
      .from(inventoryTransfers)
      .where(eq(inventoryTransfers.id, transferId))
      .limit(1);

    if (!transfer) {
      throw new Error("Transfer not found");
    }

    // C17.3 — el envío descuenta lotes: sólo si la transferencia es de la
    // empresa. Antes el id bastaba, y el descuento caía donde cayera el lote.
    if (!(await transferBelongsToCompany(tx, companyId, transfer))) {
      throw ApiError.notFound("Transferencia no encontrada");
    }

    if (transfer.status !== 'APPROVED' || transfer.shippedAt) {
      throw ApiError.conflict("La transferencia ya fue enviada o no está aprobada para envío");
    }

    // Reclamar el envío antes de descontar. El UPDATE mantiene el lock de la
    // cabecera en esta tx; si otro envío cambió el estado, no vuelve a enviar.
    const [updatedTransfer] = await tx.update(inventoryTransfers)
    .set({
      status: 'IN_TRANSIT',
      shippedBy,
      shippedAt: new Date(),
    })
    .where(and(eq(inventoryTransfers.id, transferId), eq(inventoryTransfers.status, 'APPROVED'), isNull(inventoryTransfers.shippedAt)))
    .returning();
    if (!updatedTransfer) throw ApiError.conflict("La transferencia cambió de estado; recárgala antes de enviarla");

    // Leer las aprobaciones con la cabecera ya reclamada: otra aprobación
    // pudo completarse mientras este envío esperaba el UPDATE anterior.
    const items = await tx.select()
      .from(inventoryTransferItems)
      .where(eq(inventoryTransferItems.transferId, transferId))
      .orderBy(inventoryTransferItems.itemId, inventoryTransferItems.id);
    if (items.length === 0) throw ApiError.conflict("La transferencia no tiene líneas para enviar");

    // FEFO y lote explícito comparten alcance, fecha, estado, saldo y locks.
    // Un faltante revierte toda la transferencia, incluidas líneas anteriores.
    for (const item of items) {
        const qtyToShip = Number(item.approvedQuantity ?? item.requestedQuantity);
        if (!Number.isFinite(qtyToShip) || qtyToShip <= 0) throw ApiError.badRequest("La cantidad de envío debe ser positiva");
        const plan = await allocateScopedBatches(tx, { companyId, branchId: transfer.fromBranchId,
            itemId: item.itemId, quantity: qtyToShip, batchId: item.batchId ?? undefined });
        if (plan.shortfallQuantity > 0) {
            throw ApiError.conflict(`Stock elegible insuficiente en origen: se requieren ${plan.requestedQuantity}, hay ${plan.allocatedQuantity}. Revisa el lote y su caducidad.`);
        }

        let primaryBatchId = item.batchId;
        let primaryQty = -1;

        // QSR-08 — fotografía de los lotes antes de descontarlos: la evidencia
        // del envío no puede depender de que el lote siga vivo o sin corregir.
        const origenIds = plan.allocations.map(alloc => alloc.batchId);
        const snapshot = origenIds.length === 0 ? [] : await tx.select({
            id: inventoryBatches.id,
            lotNumber: inventoryBatches.lotNumber,
            expirationDate: inventoryBatches.expirationDate,
        }).from(inventoryBatches).where(inArray(inventoryBatches.id, origenIds));
        const porLote = new Map(snapshot.map(lote => [lote.id, lote]));
        const allocationMethod = item.batchId ? 'EXPLICIT' : 'FEFO';
        const allocationRows: Array<typeof inventoryTransferAllocations.$inferInsert> = [];

        for (const alloc of plan.allocations) {
            // numeric(12,4): la resta de cantidades puede arrastrar ruido de
            // punto flotante; la evidencia y el kardex usan la misma cifra.
            const cantidad = Math.round(alloc.quantity * 10_000) / 10_000;
            const lote = porLote.get(alloc.batchId);

            await tx.update(inventoryBatches)
                .set({
                    currentQuantity: sql`${inventoryBatches.currentQuantity} - ${alloc.quantity}`,
                    updatedAt: new Date(),
                })
                .where(eq(inventoryBatches.id, alloc.batchId));

            await tx.insert(inventoryMovements).values({
                branchId: transfer.fromBranchId,
                itemId: item.itemId,
                batchId: alloc.batchId,
                type: 'TRANSFER',
                quantityChange: String(-cantidad),
                reason: `Transfer to branch ${transfer.toBranchId}${item.batchId ? '' : ' (FEFO)'}`,
                performedBy: shippedBy,
                referenceId: transferId,
            });

            allocationRows.push({
                transferId,
                transferItemId: item.id,
                itemId: item.itemId,
                sourceBatchId: alloc.batchId,
                allocationMethod,
                quantity: cantidad.toFixed(4),
                lotNumber: lote?.lotNumber ?? null,
                expirationDate: lote?.expirationDate ?? null,
                // `null` sigue significando costo desconocido, no cero.
                unitCostCents: alloc.unitCost === null ? null : Math.round(alloc.unitCost),
            });

            // Compatibilidad del lector actual (lote principal); QSR-09 usa el
            // desglose completo de `inventory_transfer_allocations`.
            if (alloc.quantity > primaryQty) {
                primaryQty = alloc.quantity;
                primaryBatchId = alloc.batchId;
            }
        }

        if (allocationRows.length > 0) {
            await tx.insert(inventoryTransferAllocations).values(allocationRows);
        }

        // QSR-07 — numeric(12,4): la cantidad enviada viaja como string.
        await tx.update(inventoryTransferItems)
            .set({ shippedQuantity: String(plan.requestedQuantity), batchId: primaryBatchId })
            .where(eq(inventoryTransferItems.id, item.id));
    }

    return updatedTransfer;
  });
}

    /**
     * QSR-09 — recepción por lote.
     *
     * El destino se construye desde las asignaciones persistidas al enviar:
     * cada lote conserva cantidad, número, caducidad y costo. La recepción
     * puede ser parcial por lote y el faltante se registra como merma en
     * tránsito atribuida a ese mismo lote.
     *
     * Reglas explícitas (no se adivina la atribución):
     *  - Sin `items`: se recibe todo, cada asignación completa.
     *  - `items[].allocations`: cantidades por asignación; las asignaciones no
     *    mencionadas se reciben completas.
     *  - `items[].receivedQuantity` (compatibilidad con la pantalla anterior):
     *    se acepta si la partida tiene una sola asignación o si el total es el
     *    enviado. Con varias asignaciones y un parcial se rechaza (400) para
     *    que se capture por lote.
     *  - Partidas enviadas antes de 0186 (sin asignaciones) siguen el camino
     *    anterior leyendo el lote principal; no se inventa un desglose.
     */
    static async receiveTransfer(
      transferId: string,
      companyId: string,
      receivedBy: string,
      items?: Array<{
        id: string;
        receivedQuantity?: number;
        allocations?: Array<{ id: string; receivedQuantity: number }>;
      }>,
    ) {
    // QSR-04/09 — la recepción sigue contenida hasta habilitarla de forma
    // explícita una vez verificada la trazabilidad por lote.
    assertTransferWriteEnabled("receive");
    return await db.transaction(async (tx) => {
      // Get transfer
      const [transfer] = await tx.select()
        .from(inventoryTransfers)
        .where(eq(inventoryTransfers.id, transferId))
        .limit(1);

      if (!transfer) {
        throw new Error("Transfer not found");
      }

      // C17.3 — la recepción crea stock en destino: sólo si la transferencia
      // es de la empresa. El id solo no lo garantizaba.
      if (!(await transferBelongsToCompany(tx, companyId, transfer))) {
        throw ApiError.notFound("Transferencia no encontrada");
      }

      if (transfer.status !== 'IN_TRANSIT') {
        // Antes un Error genérico llegaba como 500: es un conflicto de estado.
        throw ApiError.conflict("La transferencia debe estar en tránsito para recibirse.");
      }

      // Get transfer items
      const transferItems = await tx.select()
        .from(inventoryTransferItems)
        .where(eq(inventoryTransferItems.transferId, transferId));

      if (items && (new Set(items.map(item => item.id)).size !== items.length
        || items.some(item => !transferItems.some(line => line.id === item.id)))) {
        throw ApiError.badRequest("Las partidas recibidas deben pertenecer a esta transferencia y no repetirse.");
      }

      // QSR-09 — el desglose del envío es la fuente de verdad de la recepción.
      const asignaciones = await tx.select()
        .from(inventoryTransferAllocations)
        .where(eq(inventoryTransferAllocations.transferId, transferId))
        .orderBy(inventoryTransferAllocations.expirationDate, inventoryTransferAllocations.id);
      const idsAsignacion = new Set(asignaciones.map(asignacion => asignacion.id));
      for (const linea of items ?? []) {
        const recibidas = linea.allocations ?? [];
        if (new Set(recibidas.map(asignacion => asignacion.id)).size !== recibidas.length) {
          throw ApiError.badRequest("Una asignación no puede repetirse en la misma partida.");
        }
        if (recibidas.some(asignacion => !idsAsignacion.has(asignacion.id))) {
          throw ApiError.badRequest("Las asignaciones recibidas deben pertenecer a esta transferencia.");
        }
      }

      // Update transfer status
      const [updatedTransfer] = await tx.update(inventoryTransfers)
      .set({
        status: 'COMPLETED',
        receivedBy,
        receivedAt: new Date(),
      })
      .where(and(eq(inventoryTransfers.id, transferId), eq(inventoryTransfers.status, 'IN_TRANSIT')))
      .returning();
      if (!updatedTransfer) throw ApiError.conflict("La transferencia ya fue recibida; recarga su estado.");

      // Increase stock in destination branch
      for (const item of transferItems) {
        const shippedQty = item.shippedQuantity !== null && item.shippedQuantity !== undefined
          ? Number(item.shippedQuantity)
          : Number(item.requestedQuantity || 0);

        const linea = items?.find(candidata => candidata.id === item.id);
        const porAsignacion = new Map<string, number>();
        for (const recibida of linea?.allocations ?? []) porAsignacion.set(recibida.id, recibida.receivedQuantity);
        const totalDeLinea = linea?.receivedQuantity;
        if (totalDeLinea !== undefined && porAsignacion.size > 0) {
          throw ApiError.badRequest("Envía la cantidad recibida por lote o el total de la partida, no ambos.");
        }

        // Una entrada por lote enviado; sin desglose se usa el lote principal
        // (transferencias anteriores a 0186) sin inventar asignaciones.
        const entradas: Array<{
          allocationId: string | null;
          sourceBatchId: string | null;
          enviado: number;
          lotNumber: string | null;
          expirationDate: Date | null;
          unitCostCents: number | null;
        }> = asignaciones
          .filter(asignacion => asignacion.transferItemId === item.id)
          .map(asignacion => ({
            allocationId: asignacion.id,
            sourceBatchId: asignacion.sourceBatchId,
            enviado: Number(asignacion.quantity),
            lotNumber: asignacion.lotNumber,
            expirationDate: asignacion.expirationDate,
            unitCostCents: asignacion.unitCostCents,
          }));

        if (entradas.length === 0) {
          const lotePrincipal = item.batchId ? await tx.select()
            .from(inventoryBatches)
            .where(eq(inventoryBatches.id, item.batchId))
            .limit(1)
            .then(filas => filas[0]) : null;
          entradas.push({
            allocationId: null,
            sourceBatchId: item.batchId ?? null,
            enviado: shippedQty,
            lotNumber: lotePrincipal?.lotNumber ?? null,
            expirationDate: lotePrincipal?.expirationDate ?? null,
            unitCostCents: lotePrincipal?.unitCost ?? null,
          });
        }

        let totalRecibido = 0;
        for (const entrada of entradas) {
          let cruda: number | undefined = entrada.allocationId
            ? porAsignacion.get(entrada.allocationId)
            : undefined;

          if (cruda === undefined && totalDeLinea !== undefined) {
            if (entradas.length === 1) {
              cruda = totalDeLinea;
            } else if (compareTransferQuantities(totalDeLinea, shippedQty) === 0) {
              // Recibir el total de una partida partida en varios lotes equivale
              // a recibir cada lote completo: no hay faltante que atribuir.
              cruda = entrada.enviado;
            } else {
              throw ApiError.badRequest(
                "Esta partida se envió en varios lotes: captura la cantidad recibida por lote para no atribuir el faltante a un lote equivocado.",
              );
            }
          }
          if (cruda === undefined) cruda = entrada.enviado;

          // QSR-07/09 — misma precisión que la columna (numeric(12,4)).
          const recibida = Number(parseTransferQuantity(cruda, {
            field: "receivedQuantity",
            allowZero: true,
          }));
          if (compareTransferQuantities(recibida, entrada.enviado) > 0) {
            throw ApiError.badRequest("La cantidad recibida no puede exceder la cantidad enviada de ese lote.");
          }
          totalRecibido += recibida;

          const merma = Math.round((entrada.enviado - recibida) * 10_000) / 10_000;

          if (recibida > 0) {
            const [nuevoLote] = await tx.insert(inventoryBatches).values({
              itemId: item.itemId,
              branchId: transfer.toBranchId,
              initialQuantity: recibida.toFixed(4), // numeric(12,4): string en TS
              currentQuantity: recibida.toFixed(4),
              lotNumber: entrada.lotNumber || `TRF-BATCH-${Date.now()}`,
              expirationDate: entrada.expirationDate,
              // QSR-09 — el valor viaja con el lote; desconocido sigue siendo null.
              unitCost: entrada.unitCostCents,
              status: 'AVAILABLE',
            }).returning();

            await tx.insert(inventoryMovements).values({
              branchId: transfer.toBranchId,
              itemId: item.itemId,
              batchId: nuevoLote.id,
              type: 'TRANSFER',
              quantityChange: recibida.toFixed(4),
              reason: `Transfer from branch ${transfer.fromBranchId}`,
              performedBy: receivedBy,
              referenceId: transferId,
            });
          }

          // Merma de tránsito atribuida al lote que la perdió.
          if (merma > 0) {
            const [inventoryItem] = await tx.select()
              .from(inventoryItems)
              .where(eq(inventoryItems.id, item.itemId))
              .limit(1);

            if (inventoryItem) {
              const unitCost = entrada.unitCostCents ?? inventoryItem.lastCost ?? 0;
              await tx.insert(inventoryWaste).values({
                companyId: inventoryItem.companyId,
                branchId: transfer.toBranchId,
                batchId: entrada.sourceBatchId,
                itemId: item.itemId,
                quantity: merma.toFixed(4),
                unit: inventoryItem.unit || 'UNIT',
                reason: 'DAMAGED',
                costPerUnit: unitCost,
                // INV-REM-09: totalLoss es integer (centavos); redondear cuando merma es fraccionaria.
                totalLoss: Math.round(merma * unitCost),
                recordedBy: receivedBy,
                notes: `Merma de transporte en transferencia ${transfer.transferNumber}${entrada.lotNumber ? `, lote ${entrada.lotNumber}` : ''}. Encontrado en recepción.`,
              });
              // Nota: NO insertar movimiento `-merma` en el kardex de destino porque destino solo recibió
              // `+recibida` (la merma ocurrió en tránsito tras la salida de origen; restarla otra vez en destino duplicaba el descuento).
            }
          }

          if (entrada.allocationId) {
            await tx.update(inventoryTransferAllocations)
              .set({ receivedQuantity: recibida.toFixed(4) })
              .where(eq(inventoryTransferAllocations.id, entrada.allocationId));
          }
        }

        await tx.update(inventoryTransferItems)
          .set({ receivedQuantity: totalRecibido.toFixed(4) })
          .where(eq(inventoryTransferItems.id, item.id));
      }

      return updatedTransfer;
    });
  }

  static async recordAdjustment(data: {
    branchId: string;
    itemId: string;
    batchId?: string;
    quantityChange: number;
    reason?: string;
    performedBy: string;
    referenceId?: string;
    metadata?: { systemQuantity?: number; physicalQuantity?: number };
  }, executor?: DbExecutor) {
    const exec = executor ?? db;

    // INV-REM-09: bajas sin batchId explícito se reparten en orden FEFO sin dejar
    // lotes en saldo negativo y marcando CONSUMED los que lleguen a 0.
    if (!data.batchId && data.quantityChange < 0) {
      const runNegative = async (q: DbExecutor) => {
        const availableBatches = await q.select({
          id: inventoryBatches.id,
          currentQuantity: inventoryBatches.currentQuantity,
        })
          .from(inventoryBatches)
          .where(and(
            eq(inventoryBatches.itemId, data.itemId),
            eq(inventoryBatches.branchId, data.branchId),
            eq(inventoryBatches.status, 'AVAILABLE'),
            sql`${inventoryBatches.currentQuantity} > 0`,
          ))
          .orderBy(sql`${inventoryBatches.expirationDate} ASC NULLS LAST`, inventoryBatches.receivedAt);

        let remaining = Math.round(Math.abs(data.quantityChange) * 10_000) / 10_000;
        let lastMovement: typeof inventoryMovements.$inferSelect | null = null;

        for (const batch of availableBatches) {
          if (remaining <= 0) break;
          const avail = Number(batch.currentQuantity);
          if (avail <= 0) continue;

          const take = Math.round(Math.min(avail, remaining) * 10_000) / 10_000;
          const nextQty = Math.round((avail - take) * 10_000) / 10_000;

          lastMovement = await this.recordMovement({
            ...data,
            batchId: batch.id,
            quantityChange: -take,
            type: 'ADJUSTMENT',
          }, q);

          if (nextQty <= 0) {
            await q.update(inventoryBatches)
              .set({ status: 'DEPLETED', updatedAt: new Date() })
              .where(eq(inventoryBatches.id, batch.id));
          }

          remaining = Math.round((remaining - take) * 10_000) / 10_000;
        }

        return lastMovement;
      };

      if (!executor || executor === db) {
        return db.transaction((tx) => runNegative(tx));
      }
      return runNegative(executor);
    }

    let batchId = data.batchId;

    if (!batchId) {
      const existingBatch = await exec.select({ id: inventoryBatches.id })
        .from(inventoryBatches)
        .where(and(
          eq(inventoryBatches.itemId, data.itemId),
          eq(inventoryBatches.branchId, data.branchId),
          eq(inventoryBatches.status, 'AVAILABLE')
        ))
        .limit(1);

      if (existingBatch.length > 0) {
        batchId = existingBatch[0].id;
      } else {
        const [newBatch] = await exec.insert(inventoryBatches).values({
          itemId: data.itemId,
          branchId: data.branchId,
          currentQuantity: '0', // numeric(12,4): string en TS
          initialQuantity: '0',
          status: 'AVAILABLE',
          lotNumber: `SC-${Date.now()}`,
          receivedAt: new Date(),
        }).returning();
        batchId = newBatch.id;
      }
    }

    return await this.recordMovement({
      ...data,
      batchId,
      type: 'ADJUSTMENT',
    }, executor);
  }
}
