import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { branches, inventoryMovements, inventoryItems, users } from '@/lib/db/schema';
import { eq, and, gte, lte, desc, inArray } from 'drizzle-orm';
import { startOfDay, endOfDay } from 'date-fns';
import { withTenantAuth } from '@/lib/api/with-auth';
import { assertBranchOfCompany, resolveBranchScope } from '@/lib/branch-scope';

export const GET = withTenantAuth(async (request: NextRequest, { auth }) => {
  const searchParams = request.nextUrl.searchParams;
  const rawBranchId = searchParams.get('branchId');
  const requestedBranchId = rawBranchId && rawBranchId !== 'all' ? rawBranchId : null;
  const date = searchParams.get('date');

  const targetDate = date ? new Date(date) : new Date();
  const safeDate = Number.isFinite(targetDate.getTime()) ? targetDate : new Date();
  const dayStart = startOfDay(safeDate);
  const dayEnd = endOfDay(safeDate);

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === 'NONE') {
    return NextResponse.json({
      date: safeDate.toISOString().split('T')[0],
      totalMovements: 0,
      movements: [],
    });
  }

  const conditions = [
    gte(inventoryMovements.timestamp, dayStart),
    lte(inventoryMovements.timestamp, dayEnd),
  ];

  if (scope.kind === 'BRANCH') {
    await assertBranchOfCompany(auth.tenantId, scope.branchId);
    conditions.push(eq(inventoryMovements.branchId, scope.branchId));
  } else {
    conditions.push(
      inArray(
        inventoryMovements.branchId,
        db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, auth.tenantId)),
      ),
    );
  }

  const movements = await db
    .select({
      id: inventoryMovements.id,
      type: inventoryMovements.type,
      itemId: inventoryMovements.itemId,
      itemName: inventoryItems.name,
      branchName: branches.name,
      quantityChange: inventoryMovements.quantityChange,
      reason: inventoryMovements.reason,
      performedBy: inventoryMovements.performedBy,
      performerName: users.name,
      timestamp: inventoryMovements.timestamp,
    })
    .from(inventoryMovements)
    .innerJoin(branches, and(eq(inventoryMovements.branchId, branches.id), eq(branches.companyId, auth.tenantId)))
    .leftJoin(inventoryItems, eq(inventoryMovements.itemId, inventoryItems.id))
    .leftJoin(users, eq(inventoryMovements.performedBy, users.id))
    .where(and(...conditions))
    .orderBy(desc(inventoryMovements.timestamp))
    .limit(50);

  const typeLabels: Record<string, string> = {
    RECEIVING: 'Recepción',
    USAGE: 'Uso',
    ADJUSTMENT: 'Ajuste',
    TRANSFER: 'Transferencia',
    WASTE: 'Merma',
    RETURN: 'Devolución',
  };

  return NextResponse.json({
    date: safeDate.toISOString().split('T')[0],
    totalMovements: movements.length,
    movements: movements.map(m => ({
      id: m.id,
      type: m.type,
      typeLabel: typeLabels[m.type] || m.type,
      itemName: m.itemName || 'Producto desconocido',
      branchName: m.branchName || null,
      quantityChange: Number(m.quantityChange),
      reason: m.reason,
      performerName: m.performerName || 'Sistema',
      timestamp: m.timestamp,
    })),
  });
});
