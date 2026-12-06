import { seedRandom } from "./seed-scenarios";
import "dotenv/config";
import { db } from "@/lib/db";
import {
  inventoryItems, inventoryBatches, inventoryMovements,
  inventoryPriceHistory, inventoryAlerts, inventoryWaste,
  inventoryTransfers, inventoryTransferItems,
  temperatureLogs, costRecords, unitConversions,
  storageLocations, suppliers, supplierItems, recipes, recipeItems,
} from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { RecipeService } from "@/lib/services/recipe-service";
import {
  COMPANY_ID, BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA,
  USER_ADMIN, USER_GERENTE, USER_SUPERVISOR,
  USER_EMPLEADO_1, USER_EMPLEADO_2, USER_EMPLEADO_3,
} from "./seed-constants";

function randomDate(daysAgo: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - Math.floor(seedRandom("04-inventory") * daysAgo));
  d.setHours(Math.floor(seedRandom("04-inventory") * 12) + 6, Math.floor(seedRandom("04-inventory") * 60));
  return d;
}

function randomInt(min: number, max: number): number {
  return Math.floor(seedRandom("04-inventory") * (max - min + 1)) + min;
}

const HORECA_CONVERSIONS = [
  { fromUnit: "KG", toUnit: "G", factor: 1000, description: "Kilogramos a Gramos" },
  { fromUnit: "L", toUnit: "mL", factor: 1000, description: "Litros a Mililitros" },
  { fromUnit: "BOX", toUnit: "UNIT", factor: 12, description: "Caja a Piezas (estándar 12)" },
  { fromUnit: "DOZEN", toUnit: "UNIT", factor: 12, description: "Docena a Piezas" },
  { fromUnit: "KG", toUnit: "LB", factor: 2.204623, description: "Kilogramos a Libras" },
  { fromUnit: "LB", toUnit: "KG", factor: 0.453592, description: "Libras a Kilogramos" },
  { fromUnit: "BOX", toUnit: "KG", factor: 10, description: "Caja a KG (ej: harina 10kg)" },
  { fromUnit: "BOX", toUnit: "L", factor: 12, description: "Caja a Litros" },
  { fromUnit: "BULTO", toUnit: "KG", factor: 25, description: "Bulto a KG (estándar 25kg)" },
];

interface ItemDef {
  name: string; sku: string; category: string; unit: string;
  minLevel: number; maxLevel: number; storageArea: string;
  shelfLifeDays: number; lastCost: number; supplierIdx: number;
  storageReq?: string; allergenInfo?: string;
  taxRate?: number; iepsRate?: number;
}

const ITEMS: ItemDef[] = [
  { name: "Pechuga de Pollo", sku: "CAR-001", category: "Carnes", unit: "KG", minLevel: 10, maxLevel: 50, storageArea: "REFRIGERATOR", shelfLifeDays: 7, lastCost: 8500, supplierIdx: 1, taxRate: 0, iepsRate: 0 },
  { name: "Filete de Res", sku: "CAR-002", category: "Carnes", unit: "KG", minLevel: 8, maxLevel: 40, storageArea: "REFRIGERATOR", shelfLifeDays: 10, lastCost: 19500, supplierIdx: 1, taxRate: 0, iepsRate: 0 },
  { name: "Costilla de Cerdo", sku: "CAR-003", category: "Carnes", unit: "KG", minLevel: 5, maxLevel: 30, storageArea: "REFRIGERATOR", shelfLifeDays: 8, lastCost: 12000, supplierIdx: 1, taxRate: 0, iepsRate: 0 },
  { name: "Carne Molida de Res", sku: "CAR-004", category: "Carnes", unit: "KG", minLevel: 5, maxLevel: 25, storageArea: "REFRIGERATOR", shelfLifeDays: 5, lastCost: 11000, supplierIdx: 1, taxRate: 0, iepsRate: 0 },
  { name: "Salchicha para Asar", sku: "CAR-005", category: "Carnes", unit: "KG", minLevel: 3, maxLevel: 20, storageArea: "REFRIGERATOR", shelfLifeDays: 14, lastCost: 6500, supplierIdx: 1, taxRate: 0, iepsRate: 0 },
  { name: "Leche Entera", sku: "LAC-001", category: "Lácteos", unit: "L", minLevel: 15, maxLevel: 60, storageArea: "REFRIGERATOR", shelfLifeDays: 7, lastCost: 2200, supplierIdx: 3, taxRate: 0, iepsRate: 0 },
  { name: "Crema Ácida", sku: "LAC-002", category: "Lácteos", unit: "KG", minLevel: 3, maxLevel: 15, storageArea: "REFRIGERATOR", shelfLifeDays: 14, lastCost: 4500, supplierIdx: 3, taxRate: 0, iepsRate: 0 },
  { name: "Queso Manchego", sku: "LAC-003", category: "Lácteos", unit: "KG", minLevel: 3, maxLevel: 15, storageArea: "REFRIGERATOR", shelfLifeDays: 30, lastCost: 14000, supplierIdx: 3, taxRate: 0, iepsRate: 0 },
  { name: "Mantequilla", sku: "LAC-004", category: "Lácteos", unit: "KG", minLevel: 2, maxLevel: 10, storageArea: "REFRIGERATOR", shelfLifeDays: 45, lastCost: 5200, supplierIdx: 3, taxRate: 0, iepsRate: 0 },
  { name: "Yogurt Natural", sku: "LAC-005", category: "Lácteos", unit: "KG", minLevel: 2, maxLevel: 12, storageArea: "REFRIGERATOR", shelfLifeDays: 10, lastCost: 3800, supplierIdx: 3, taxRate: 0, iepsRate: 0 },
  { name: "Tomate Saladet", sku: "VER-001", category: "Verduras", unit: "KG", minLevel: 10, maxLevel: 40, storageArea: "DRY_STORAGE", shelfLifeDays: 5, lastCost: 2800, supplierIdx: 4, taxRate: 0, iepsRate: 0 },
  { name: "Cebolla Blanca", sku: "VER-002", category: "Verduras", unit: "KG", minLevel: 10, maxLevel: 40, storageArea: "DRY_STORAGE", shelfLifeDays: 14, lastCost: 1800, supplierIdx: 4, taxRate: 0, iepsRate: 0 },
  { name: "Aguacate Hass", sku: "VER-003", category: "Verduras", unit: "KG", minLevel: 5, maxLevel: 25, storageArea: "DRY_STORAGE", shelfLifeDays: 4, lastCost: 5500, supplierIdx: 4, taxRate: 0, iepsRate: 0 },
  { name: "Lechuga Romana", sku: "VER-004", category: "Verduras", unit: "UNIT", minLevel: 10, maxLevel: 40, storageArea: "REFRIGERATOR", shelfLifeDays: 5, lastCost: 1500, supplierIdx: 4, taxRate: 0, iepsRate: 0 },
  { name: "Limón Verde", sku: "VER-005", category: "Verduras", unit: "KG", minLevel: 5, maxLevel: 20, storageArea: "DRY_STORAGE", shelfLifeDays: 7, lastCost: 2500, supplierIdx: 4, taxRate: 0, iepsRate: 0 },
  { name: "Agua Purificada", sku: "BEB-001", category: "Bebidas", unit: "L", minLevel: 20, maxLevel: 100, storageArea: "DRY_STORAGE", shelfLifeDays: 365, lastCost: 1000, supplierIdx: 0, taxRate: 0, iepsRate: 0 },
  { name: "Refresco Cola", sku: "BEB-002", category: "Bebidas", unit: "L", minLevel: 15, maxLevel: 80, storageArea: "DRY_STORAGE", shelfLifeDays: 180, lastCost: 1800, supplierIdx: 0, taxRate: 16, iepsRate: 8 },
  { name: "Cerveza Clara", sku: "BEB-003", category: "Bebidas", unit: "BOX", minLevel: 3, maxLevel: 20, storageArea: "DRY_STORAGE", shelfLifeDays: 180, lastCost: 24000, supplierIdx: 2, taxRate: 16, iepsRate: 26 },
  { name: "Vino Tinto", sku: "BEB-004", category: "Bebidas", unit: "UNIT", minLevel: 6, maxLevel: 30, storageArea: "DRY_STORAGE", shelfLifeDays: 730, lastCost: 15000, supplierIdx: 2, taxRate: 16, iepsRate: 26 },
  { name: "Jugo de Naranja", sku: "BEB-005", category: "Bebidas", unit: "L", minLevel: 5, maxLevel: 25, storageArea: "REFRIGERATOR", shelfLifeDays: 14, lastCost: 3200, supplierIdx: 0, taxRate: 0, iepsRate: 0 },
  { name: "Aceite Vegetal", sku: "DIS-001", category: "Diversos", unit: "L", minLevel: 5, maxLevel: 30, storageArea: "DRY_STORAGE", shelfLifeDays: 365, lastCost: 2800, supplierIdx: 0, taxRate: 0, iepsRate: 0 },
  { name: "Harina de Trigo", sku: "DIS-002", category: "Diversos", unit: "KG", minLevel: 10, maxLevel: 50, storageArea: "DRY_STORAGE", shelfLifeDays: 180, lastCost: 1500, supplierIdx: 0, taxRate: 0, iepsRate: 0 },
  { name: "Arroz Blanco", sku: "DIS-003", category: "Diversos", unit: "KG", minLevel: 10, maxLevel: 50, storageArea: "DRY_STORAGE", shelfLifeDays: 365, lastCost: 2200, supplierIdx: 0, taxRate: 0, iepsRate: 0 },
  { name: "Frijol Negro", sku: "DIS-004", category: "Diversos", unit: "KG", minLevel: 5, maxLevel: 30, storageArea: "DRY_STORAGE", shelfLifeDays: 365, lastCost: 2800, supplierIdx: 0, taxRate: 0, iepsRate: 0 },
  { name: "Huevo Blanco", sku: "DIS-005", category: "Diversos", unit: "DOZEN", minLevel: 5, maxLevel: 30, storageArea: "REFRIGERATOR", shelfLifeDays: 21, lastCost: 3500, supplierIdx: 0, taxRate: 0, iepsRate: 0 },
  { name: "Tortilla de Maíz", sku: "DIS-006", category: "Diversos", unit: "KG", minLevel: 5, maxLevel: 25, storageArea: "DRY_STORAGE", shelfLifeDays: 2, lastCost: 1600, supplierIdx: 0, taxRate: 0, iepsRate: 0 },
  { name: "Jabón Líquido", sku: "LIM-001", category: "Limpieza", unit: "L", minLevel: 2, maxLevel: 10, storageArea: "DRY_STORAGE", shelfLifeDays: 365, lastCost: 3500, supplierIdx: 5, taxRate: 16, iepsRate: 0 },
  { name: "Desinfectante", sku: "LIM-002", category: "Limpieza", unit: "L", minLevel: 2, maxLevel: 10, storageArea: "DRY_STORAGE", shelfLifeDays: 365, lastCost: 2800, supplierIdx: 5, taxRate: 16, iepsRate: 0 },
  { name: "Papel Higiénico", sku: "LIM-003", category: "Limpieza", unit: "UNIT", minLevel: 20, maxLevel: 100, storageArea: "DRY_STORAGE", shelfLifeDays: 730, lastCost: 800, supplierIdx: 5, taxRate: 16, iepsRate: 0 },
  { name: "Servilletas", sku: "DES-001", category: "Desechables", unit: "BOX", minLevel: 5, maxLevel: 30, storageArea: "DRY_STORAGE", shelfLifeDays: 730, lastCost: 4500, supplierIdx: 5, taxRate: 16, iepsRate: 0 },
];

export async function main() {
  console.log("=== Phase 4: Inventory ===");
  await db.delete(supplierItems).where(eq(supplierItems.companyId, COMPANY_ID));
  await db.delete(recipeItems).where(sql`1=1`);
  await db.delete(recipes).where(eq(recipes.companyId, COMPANY_ID));
  await db.delete(inventoryWaste).where(eq(inventoryWaste.companyId, COMPANY_ID));
  await db.delete(inventoryAlerts).where(eq(inventoryAlerts.companyId, COMPANY_ID));
  await db.delete(inventoryMovements).where(eq(inventoryMovements.branchId, BRANCH_CONDESA));
  await db.delete(inventoryMovements).where(eq(inventoryMovements.branchId, BRANCH_POLANCO));
  await db.delete(inventoryMovements).where(eq(inventoryMovements.branchId, BRANCH_ROMA));
  await db.delete(inventoryBatches).where(eq(inventoryBatches.branchId, BRANCH_CONDESA));
  await db.delete(inventoryBatches).where(eq(inventoryBatches.branchId, BRANCH_POLANCO));
  await db.delete(inventoryBatches).where(eq(inventoryBatches.branchId, BRANCH_ROMA));
  await db.delete(costRecords).where(eq(costRecords.companyId, COMPANY_ID));
  await db.delete(temperatureLogs).where(eq(temperatureLogs.branchId, BRANCH_CONDESA));
  await db.delete(temperatureLogs).where(eq(temperatureLogs.branchId, BRANCH_POLANCO));
  await db.delete(temperatureLogs).where(eq(temperatureLogs.branchId, BRANCH_ROMA));
  await db.delete(inventoryTransfers).where(sql`1=1`); // Cascade handles transfer items
  await db.delete(inventoryPriceHistory).where(sql`1=1`);
  await db.delete(unitConversions).where(eq(unitConversions.companyId, COMPANY_ID));
  await db.delete(inventoryItems).where(eq(inventoryItems.companyId, COMPANY_ID));

  console.log("Querying storage locations and suppliers...");
  const storageRows = await db.select().from(storageLocations)
    .where(and(eq(storageLocations.companyId, COMPANY_ID), eq(storageLocations.active, true)));
  const supplierRows = await db.select().from(suppliers)
    .where(and(eq(suppliers.companyId, COMPANY_ID), eq(suppliers.active, true)));

  const findStorage = (branchId: string, namePart: string) =>
    storageRows.find(s => s.branchId === branchId && s.name.includes(namePart))?.id || storageRows[0].id;
  const findSupplier = (idx: number) => supplierRows[idx]?.id || supplierRows[0].id;

  console.log(`Inserting ${ITEMS.length} inventory items...`);
  const itemValues = ITEMS.map(item => ({
    companyId: COMPANY_ID,
    name: item.name,
    sku: item.sku,
    category: item.category,
    unit: item.unit,
    minLevel: item.minLevel,
    maxLevel: item.maxLevel,
    storageArea: item.storageArea,
    storageType: item.storageArea === "REFRIGERATOR" ? "REFRIGERATED" as const : "DRY" as const,
    isHighValue: item.lastCost >= 8500 && item.category !== "Limpieza",
    tags: item.shelfLifeDays <= 30 ? ["perecedero", "receta_activa", "merma"] : ["receta_activa", "merma"],
    allergenInfo: item.allergenInfo,
    storageRequirements: item.storageReq,
    typicalShelfLifeDays: item.shelfLifeDays,
    supplierId: findSupplier(item.supplierIdx),
    lastCost: item.lastCost,
    averageCost: item.lastCost,
    taxRate: item.taxRate ?? 16,
    iepsRate: item.iepsRate ?? 0,
    active: true,
  }));
  const itemRows = await db.insert(inventoryItems).values(itemValues).returning({ id: inventoryItems.id });

  console.log(`Inserting ${itemRows.length} primary supplier_items catalog entries...`);
  await db.insert(supplierItems).values(
    ITEMS.map((item, idx) => ({
      companyId: COMPANY_ID,
      supplierId: findSupplier(item.supplierIdx),
      itemId: itemRows[idx].id,
      supplierSku: `SUP-${item.sku}`,
      price: item.lastCost,
      presentation: item.unit,
      leadTimeDays: item.shelfLifeDays <= 7 ? 1 : 3,
      preferenceRank: 1,
    }))
  );

  console.log(`Inserting ${HORECA_CONVERSIONS.length} unit conversions...`);
  const convValues = HORECA_CONVERSIONS.map(conv => ({
    companyId: COMPANY_ID,
    fromUnit: conv.fromUnit,
    toUnit: conv.toUnit,
    factor: String(conv.factor), // numeric(12,6): string en TS
    description: conv.description,
  }));
  await db.insert(unitConversions).values(convValues);

  console.log("Inserting inventory batches across all 3 branches...");
  const batchValues: any[] = [];
  const branchIds = [BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA];
  const branchStorage = branchIds.map(bid => ({
    bid,
    dryId: findStorage(bid, "Almacén"),
    fridgeId: findStorage(bid, "Refrigerador"),
    freezerId: findStorage(bid, "Congelador"),
  }));

  const branchCode = ["COND", "POLA", "ROMA"] as const;
  for (let i = 0; i < itemRows.length; i++) {
    const itemId = itemRows[i].id;
    const item = ITEMS[i];

    for (let bIdx = 0; bIdx < branchIds.length; bIdx++) {
      const batchForBranch = branchIds[bIdx];
      const numBatches = bIdx === i % 3 ? 2 : 1;

      for (let b = 0; b < numBatches; b++) {
        const now = new Date();
        const daysAgo = b === 0
          ? randomInt(2, Math.min(6, Math.max(2, item.shelfLifeDays - 2)))
          : randomInt(10, item.shelfLifeDays > 30 ? 45 : 18);
        const receivedDate = new Date(now.getTime() - daysAgo * 86400000);
        const shelfLife = b === 0 ? Math.max(item.shelfLifeDays, 12) : item.shelfLifeDays;
        const expiresDate = new Date(receivedDate.getTime() + shelfLife * 86400000);
        const qty = b === 0
          ? Math.max(item.maxLevel * 3, 180)
          : randomInt(item.minLevel * 2, item.maxLevel * 2);
        const used = b === 0
          ? Math.floor(qty * 0.2)
          : randomInt(Math.floor(qty * 0.3), Math.floor(qty * 0.7));
        const cost = Math.max(1, item.lastCost + (b === 0 ? 0 : randomInt(-800, 800)));

        batchValues.push({
          itemId,
          branchId: batchForBranch,
          supplierId: findSupplier(item.supplierIdx),
          lotNumber: `LOTE-${branchCode[bIdx]}-${String(i + 1).padStart(2, "0")}-${b + 1}`,
          productionDate: new Date(receivedDate.getTime() - randomInt(1, 3) * 86400000),
          expirationDate: expiresDate,
          receivedAt: receivedDate,
          initialQuantity: qty,
          currentQuantity: Math.max(0, qty - used),
          unitCost: cost,
          status: expiresDate < now ? "EXPIRED" as const : "AVAILABLE" as const,
        });
      }
    }
  }
  const batchRows = await db.insert(inventoryBatches).values(batchValues).returning();
  console.log(`  Created ${batchRows.length} batches`);

  console.log("Inserting inventory movements from batch balances...");
  const movements: typeof inventoryMovements.$inferInsert[] = [];
  for (const batch of batchRows) {
    const initial = Number(batch.initialQuantity);
    const used = initial - Number(batch.currentQuantity);
    const item = ITEMS[itemRows.findIndex(row => row.id === batch.itemId)];
    const storage = branchStorage.find(row => row.bid === batch.branchId)!;
    const locationId = item.storageArea === "REFRIGERATOR" ? storage.fridgeId : storage.dryId;
    movements.push({
      branchId: batch.branchId, itemId: batch.itemId, batchId: batch.id,
      type: "RECEIVING", quantityChange: String(initial), toLocationId: locationId,
      performedBy: USER_ADMIN, timestamp: batch.receivedAt!, reason: "Recepción demo",
    });
    if (used > 0) movements.push({
      branchId: batch.branchId, itemId: batch.itemId, batchId: batch.id,
      type: "USAGE", quantityChange: String(-used), fromLocationId: locationId,
      performedBy: USER_ADMIN, timestamp: new Date(batch.receivedAt!.getTime() + 3600000),
      reason: "Consumo histórico demo",
    });
  }
  await db.insert(inventoryMovements).values(movements);

  console.log("Inserting price history...");
  const priceValues: any[] = [];
  for (let i = 0; i < itemRows.length; i++) {
    const prevCost = Math.max(1, ITEMS[i].lastCost - randomInt(1000, 4000));
    priceValues.push({
      itemId: itemRows[i].id,
      previousCost: Math.max(0, prevCost),
      newCost: ITEMS[i].lastCost,
      changedBy: USER_ADMIN,
      changedAt: randomDate(60),
    });
    if (i % 3 === 0) {
      const olderCost = prevCost - randomInt(500, 2000);
      priceValues.push({
        itemId: itemRows[i].id,
        previousCost: Math.max(0, olderCost),
        newCost: Math.max(0, prevCost),
        changedBy: USER_ADMIN,
        changedAt: randomDate(120),
      });
    }
  }
  await db.insert(inventoryPriceHistory).values(priceValues);

  console.log("Inserting inventory alerts...");
  const alertItems = [0, 2, 5, 9, 11, 15, 18, 22];
  const alertTypes = ["LOW_STOCK", "EXPIRING_SOON", "LOW_STOCK", "EXPIRING_SOON", "LOW_STOCK", "EXPIRED", "LOW_STOCK", "OUT_OF_STOCK"] as const;
  const alertSeverities = ["ALTA", "MEDIA", "MEDIA", "BAJA", "CRITICA", "ALTA", "MEDIA", "CRITICA"];

  const alertValues: any[] = [];
  for (let a = 0; a < alertItems.length; a++) {
    const idx = alertItems[a];
    const item = ITEMS[idx];
    const bid = branchIds[idx % 3];
    const stock = alertTypes[a] === "OUT_OF_STOCK" ? 0 : randomInt(0, item.minLevel);
    alertValues.push({
      companyId: COMPANY_ID,
      branchId: bid,
      itemId: itemRows[idx].id,
      type: alertTypes[a],
      severity: alertSeverities[a],
      status: a < 4 ? "ACTIVE" : "RESOLVED",
      currentStock: stock,
      minLevel: item.minLevel,
      batchId: batchRows.find(row => row.itemId === itemRows[idx].id && row.branchId === bid)?.id,
      detectedAt: randomDate(7),
      viewedAt: a >= 2 ? randomDate(5) : null,
      resolvedAt: a >= 4 ? randomDate(2) : null,
      resolvedBy: a >= 4 ? USER_ADMIN : null,
      notes: `Alerta generada por nivel de ${item.name}`,
    });
  }
  await db.insert(inventoryAlerts).values(alertValues);

  console.log("Inserting waste records...");
  const wasteReasons = ["EXPIRED", "DAMAGED", "QUALITY", "SPILLAGE", "OTHER"] as const;
  const wasteValues: any[] = [];
  for (let w = 0; w < 9; w++) {
    const itemIdx = (w * 3 + (w % 3)) % itemRows.length;
    const bid = branchIds[w % 3];
    const item = ITEMS[itemIdx];
    const qty = randomInt(1, 5);
    const reason = wasteReasons[w % wasteReasons.length];
    const cost = item.lastCost;
    const batch = batchRows.find(row => row.itemId === itemRows[itemIdx].id && row.branchId === bid && Number(row.currentQuantity) >= qty);
    if (!batch) continue;

    wasteValues.push({
      companyId: COMPANY_ID,
      branchId: bid,
      batchId: batch?.id,
      itemId: itemRows[itemIdx].id,
      quantity: qty,
      unit: item.unit,
      reason,
      costPerUnit: cost,
      totalLoss: qty * cost,
      recordedBy: [USER_EMPLEADO_1, USER_EMPLEADO_2, USER_EMPLEADO_3][w % 3],
      recordedAt: randomDate(5),
      notes: `Merma por ${reason === "EXPIRED" ? "caducidad" : reason === "DAMAGED" ? "daño" : reason === "QUALITY" ? "calidad" : reason === "SPILLAGE" ? "derrame" : "otro motivo"} - ${item.name}`,
    });
  }
  if (wasteValues.length) await db.insert(inventoryWaste).values(wasteValues);
  for (const waste of wasteValues) {
    await db.update(inventoryBatches).set({ currentQuantity: sql`current_quantity - ${waste.quantity}` }).where(eq(inventoryBatches.id, waste.batchId));
    await db.insert(inventoryMovements).values({
      branchId: waste.branchId, itemId: waste.itemId, batchId: waste.batchId,
      type: "WASTE", quantityChange: String(-waste.quantity), timestamp: waste.recordedAt,
      performedBy: waste.recordedBy, reason: waste.notes,
    });
  }

  console.log("Inserting transfers...");
  await db.insert(inventoryTransfers).values({
    transferNumber: "TRF-2026-001",
    fromBranchId: BRANCH_CONDESA,
    toBranchId: BRANCH_POLANCO,
    status: "APPROVED",
    requestedBy: USER_GERENTE,
    approvedBy: USER_ADMIN,
    requestedAt: new Date(Date.now() - 7 * 86400000),
    approvedAt: new Date(Date.now() - 6 * 86400000),
    notes: "Transferencia de insumos por excedente en Condesa",
  });
  const [transfer1] = await db.select({ id: inventoryTransfers.id })
    .from(inventoryTransfers)
    .where(eq(inventoryTransfers.transferNumber, "TRF-2026-001"))
    .limit(1);

  await db.insert(inventoryTransfers).values({
    transferNumber: "TRF-2026-002",
    fromBranchId: BRANCH_POLANCO,
    toBranchId: BRANCH_ROMA,
    status: "PENDING",
    requestedBy: USER_SUPERVISOR,
    requestedAt: new Date(Date.now() - 2 * 86400000),
    notes: "Transferencia urgente de productos para evento especial",
  });
  const [transfer2] = await db.select({ id: inventoryTransfers.id })
    .from(inventoryTransfers)
    .where(eq(inventoryTransfers.transferNumber, "TRF-2026-002"))
    .limit(1);

  const transferItemValues: any[] = [];
  if (transfer1) {
    for (let t = 0; t < 3; t++) {
      const idx = t * 3;
      if (idx >= itemRows.length) break;
      const qty = randomInt(5, 20);
      transferItemValues.push({
        transferId: transfer1.id,
        itemId: itemRows[idx].id,
        batchId: batchRows.find(row => row.itemId === itemRows[idx].id)?.id,
        requestedQuantity: qty,
        approvedQuantity: qty,
        shippedQuantity: 0,
        receivedQuantity: 0,
        notes: null,
      });
    }
  }
  if (transfer2) {
    for (let t = 0; t < 2; t++) {
      const idx = t * 3 + 1;
      if (idx >= itemRows.length) break;
      const qty = randomInt(3, 10);
      transferItemValues.push({
        transferId: transfer2.id,
        itemId: itemRows[idx].id,
        batchId: batchRows.find(row => row.itemId === itemRows[idx].id)?.id,
        requestedQuantity: qty,
        notes: null,
      });
    }
  }
  if (transferItemValues.length > 0) {
    await db.insert(inventoryTransferItems).values(transferItemValues);
  }

  console.log("Inserting temperature logs...");
  const branchList = [BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA];
  const tempValues: any[] = [];
  for (let t = 0; t < 24; t++) {
    const bid = branchList[t % 3];
    const temp = t >= 6 && t % 6 === 0 ? randomInt(10, 15) : randomInt(2, 6);
    const ts = t < 6
      ? new Date(Date.now() - (t + 1) * 15 * 60000)
      : randomDate(7);
    tempValues.push({
      branchId: bid,
      readingValue: temp,
      unit: "C",
      location: t % 2 === 0 ? "Refrigerador Cocina" : "Cámara Fría Carnes",
      isCompliant: temp <= 8,
      minThreshold: 0,
      maxThreshold: 8,
      capturedBy: [USER_EMPLEADO_1, USER_EMPLEADO_2, USER_EMPLEADO_3][t % 3],
      captureMethod: "MANUAL",
      notes: temp > 8 ? "TEMPERATURA ELEVADA - revisar equipo" : "Temperatura normal",
      timestamp: ts,
    });
  }
  await db.insert(temperatureLogs).values(tempValues);

  console.log("Inserting cost records...");
  const costCategories = ["INSUMOS", "OPERATIVOS", "LOGISTICA", "ALMACENAJE"];
  const costValues: any[] = [];
  for (let c = 0; c < 12; c++) {
    const bid = branchList[c % 3];
    const cat = costCategories[c % costCategories.length];
    costValues.push({
      companyId: COMPANY_ID,
      branchId: bid,
      category: cat,
      amount: randomInt(50000, 500000),
      description: `Costo de ${cat.toLowerCase()} - periodo ${c + 1}`,
      recordedBy: USER_ADMIN,
      periodStart: new Date(2026, c % 6, 1),
      periodEnd: new Date(2026, (c % 6) + 1, 0),
      recordedAt: randomDate(30),
    });
  }
  await db.insert(costRecords).values(costValues);

  console.log("Inserting recipes and sub-recipes...");
  const RECIPE_DEFS = [
    {
      key: "R1", name: "Salsa Roja Base", description: "Sub-receta de salsa roja cocida",
      baseYield: "1.00", priceSelling: 0,
      lines: [
        { itemIdx: 10, quantity: "0.3000", unit: "KG" }, // Tomate
        { itemIdx: 11, quantity: "0.1000", unit: "KG" }, // Cebolla
        { itemIdx: 14, quantity: "0.0500", unit: "KG" }, // Limón
      ],
    },
    {
      key: "R2", name: "Caldo de Pollo Concentrado", description: "Sub-receta de fondo de ave",
      baseYield: "2.00", priceSelling: 0,
      lines: [
        { itemIdx: 0, quantity: "0.4000", unit: "KG" },  // Pollo
        { itemIdx: 11, quantity: "0.1000", unit: "KG" }, // Cebolla
        { itemIdx: 15, quantity: "1.0000", unit: "L" },   // Agua
      ],
    },
    {
      key: "R3", name: "Sopa Azteca Tradicional", description: "Sopa de tortilla con caldo de pollo y queso",
      baseYield: "1.00", priceSelling: 9500,
      lines: [
        { sub: "R2", quantity: "0.5000", unit: "PORTION" },
        { sub: "R1", quantity: "0.2000", unit: "PORTION" },
        { itemIdx: 25, quantity: "0.1500", unit: "KG" }, // Tortilla
        { itemIdx: 7, quantity: "0.0500", unit: "KG" },  // Queso
        { itemIdx: 12, quantity: "0.0500", unit: "KG" }, // Aguacate
      ],
    },
    {
      key: "R4", name: "Enchiladas Suizas de Pollo", description: "Orden de 4 enchiladas gratinadas con crema y queso",
      baseYield: "1.00", priceSelling: 14500,
      lines: [
        { itemIdx: 0, quantity: "0.2000", unit: "KG" },  // Pollo
        { itemIdx: 25, quantity: "0.2000", unit: "KG" }, // Tortilla
        { sub: "R1", quantity: "0.3000", unit: "PORTION" },
        { itemIdx: 6, quantity: "0.0500", unit: "KG" },  // Crema
        { itemIdx: 7, quantity: "0.0800", unit: "KG" },  // Queso
      ],
    },
    {
      key: "R5", name: "Tacos de Filete y Arrachera", description: "Orden de 3 tacos con aguacate y limón",
      baseYield: "1.00", priceSelling: 18500,
      lines: [
        { itemIdx: 1, quantity: "0.2500", unit: "KG" },  // Filete
        { itemIdx: 25, quantity: "0.1500", unit: "KG" }, // Tortilla
        { itemIdx: 11, quantity: "0.0500", unit: "KG" }, // Cebolla
        { itemIdx: 12, quantity: "0.0800", unit: "KG" }, // Aguacate
        { itemIdx: 14, quantity: "0.0500", unit: "KG" }, // Limón
        { sub: "R1", quantity: "0.1000", unit: "PORTION" },
      ],
    },
    {
      key: "R6", name: "Costillas de Cerdo Glaseadas", description: "Costillas con salsa de la casa y mantequilla",
      baseYield: "1.00", priceSelling: 22000,
      lines: [
        { itemIdx: 2, quantity: "0.4000", unit: "KG" },  // Costilla
        { sub: "R1", quantity: "0.2000", unit: "PORTION" },
        { itemIdx: 8, quantity: "0.0400", unit: "KG" },  // Mantequilla
      ],
    },
    {
      key: "R7", name: "Hamburguesa Clásica con Queso", description: "Carne molida de res, queso manchego y verduras",
      baseYield: "1.00", priceSelling: 16000,
      lines: [
        { itemIdx: 3, quantity: "0.2200", unit: "KG" },  // Carne Molida
        { itemIdx: 7, quantity: "0.0500", unit: "KG" },  // Queso
        { itemIdx: 10, quantity: "0.0500", unit: "KG" }, // Tomate
        { itemIdx: 13, quantity: "1.0000", unit: "UNIT" },// Lechuga
        { itemIdx: 8, quantity: "0.0200", unit: "KG" },  // Mantequilla
      ],
    },
  ];

  const recipeIdMap = new Map<string, string>();
  for (const rDef of RECIPE_DEFS) {
    const [row] = await db.insert(recipes).values({
      companyId: COMPANY_ID,
      name: rDef.name,
      description: rDef.description,
      baseYield: rDef.baseYield,
      priceSelling: rDef.priceSelling,
      tags: ["receta_activa"],
      holdTimeMinutes: rDef.priceSelling > 0 ? 30 : null,
    }).returning({ id: recipes.id });
    recipeIdMap.set(rDef.key, row.id);
  }

  for (const rDef of RECIPE_DEFS) {
    const rId = recipeIdMap.get(rDef.key)!;
    for (const line of rDef.lines) {
      const isSub = "sub" in line;
      const targetId = isSub ? recipeIdMap.get((line as any).sub)! : itemRows[(line as any).itemIdx].id;
      await db.insert(recipeItems).values({
        recipeId: rId,
        itemId: targetId,
        quantity: line.quantity,
        unit: line.unit,
        isSubRecipe: isSub,
      });
    }
  }

  // Costeo automático de las recetas
  for (const rDef of RECIPE_DEFS) {
    const rId = recipeIdMap.get(rDef.key)!;
    const cost = await RecipeService.calculateRecipeCost(rId, 'LAST_COST');
    const foodCostPct = rDef.priceSelling > 0 ? ((cost / rDef.priceSelling) * 100).toFixed(2) : "0.00";
    await db.update(recipes).set({
      calculatedCost: cost,
      foodCostPercentage: foodCostPct,
    }).where(eq(recipes.id, rId));
  }

  console.log(`Phase 4 complete! Seeded ${itemRows.length} items and ${RECIPE_DEFS.length} recipes.`);
}
