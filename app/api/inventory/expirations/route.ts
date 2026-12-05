import { NextRequest, NextResponse } from 'next/server';
import { requireTenantAuth } from '@/lib/api/with-auth';
import { hasPermission, type Role } from '@/lib/permissions';
import { enforceBranchScope, assertBranchOfCompany } from '@/lib/branch-scope';
import { isApiError } from '@/lib/api/error';
import { db } from '@/lib/db';
import { eq, and, gt, gte, lte } from 'drizzle-orm';
import { inventoryBatches, inventoryItems, branches } from '@/lib/db/schema';

export async function GET(request: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    const role = user.role as Role;

    if (!hasPermission(role, 'inventory', 'read')) {
      return NextResponse.json({ error: 'No tienes permisos para consultar caducidades' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const branchId = enforceBranchScope(role, user.branchId, searchParams.get('branchId'));
    if (branchId) {
      await assertBranchOfCompany(tenantId, branchId);
    }

    const daysAhead = parseInt(searchParams.get('daysAhead') || '7', 10);
    const includeExpired = searchParams.get('includeExpired') === 'true';
    const itemId = searchParams.get('itemId');
    const status = searchParams.get('status');

    // Calculate date range
    const now = new Date();
    const futureDate = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);

    // Build tenant-scoped where clause (excludes empty batches <= 0)
    const conditions = [
      eq(branches.companyId, tenantId),
      eq(inventoryItems.companyId, tenantId),
      gt(inventoryBatches.currentQuantity, '0'),
      lte(inventoryBatches.expirationDate, futureDate),
    ];

    if (status) {
      conditions.push(eq(inventoryBatches.status, status as never));
    }

    if (!includeExpired) {
      conditions.push(gte(inventoryBatches.expirationDate, now));
    }

    if (branchId) {
      conditions.push(eq(inventoryBatches.branchId, branchId));
    }

    if (itemId) {
      conditions.push(eq(inventoryBatches.itemId, itemId));
    }

    // Fetch batches with item and branch info
    const batches = await db
      .select({
        id: inventoryBatches.id,
        lotNumber: inventoryBatches.lotNumber,
        currentQuantity: inventoryBatches.currentQuantity,
        unitCost: inventoryBatches.unitCost,
        expirationDate: inventoryBatches.expirationDate,
        status: inventoryBatches.status,
        branchName: branches.name,
        itemName: inventoryItems.name,
        itemId: inventoryItems.id,
        unit: inventoryItems.unit,
        averageCost: inventoryItems.averageCost,
        lastCost: inventoryItems.lastCost,
        standardCost: inventoryItems.standardCost,
      })
      .from(inventoryBatches)
      .innerJoin(inventoryItems, eq(inventoryBatches.itemId, inventoryItems.id))
      .innerJoin(branches, eq(inventoryBatches.branchId, branches.id))
      .where(and(...conditions))
      .orderBy(inventoryBatches.expirationDate);

    // Format response
    const items = batches.map((batch) => {
      const expirationDate = batch.expirationDate || new Date();
      const daysUntilExpiration = Math.ceil(
        (expirationDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
      );
      const qty = Number(batch.currentQuantity);
      const effectiveUnitCost =
        batch.unitCost ?? batch.averageCost ?? batch.lastCost ?? batch.standardCost ?? 0;

      return {
        itemId: batch.itemId,
        itemName: batch.itemName,
        batchId: batch.id,
        lotNumber: batch.lotNumber || 'N/A',
        currentQuantity: batch.currentQuantity,
        expirationDate,
        daysUntilExpiration,
        branchName: batch.branchName,
        unit: batch.unit,
        estimatedLossCents: Math.round(qty * effectiveUnitCost),
      };
    });

    // Calculate summary
    const summary = {
      totalItems: items.length,
      expiringSoon: items.filter((i) => i.daysUntilExpiration >= 0 && i.daysUntilExpiration <= 7).length,
      alreadyExpired: items.filter((i) => i.daysUntilExpiration < 0).length,
      estimatedLoss: items.reduce((acc, item) => acc + item.estimatedLossCents, 0),
    };

    return NextResponse.json({ items, summary });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('Error fetching expirations:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
