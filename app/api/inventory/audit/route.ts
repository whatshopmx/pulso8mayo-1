import { NextRequest, NextResponse } from 'next/server';
import { requireTenantAuth } from '@/lib/api/with-auth';
import { hasPermission, type Role } from '@/lib/permissions';
import { enforceBranchScope, assertBranchOfCompany } from '@/lib/branch-scope';
import { isApiError } from '@/lib/api/error';
import { AuditService } from '@/lib/services/audit-service';
import type { InventoryAuditAction, InventoryAuditEntity } from '@/lib/services/audit-service';

export async function GET(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    const role = user.role as Role;

    if (!hasPermission(role, 'inventory', 'read') || role === 'EMPLEADO') {
      return NextResponse.json({ error: 'No tienes permisos para consultar la auditoría de inventario' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const branchId = enforceBranchScope(role, user.branchId, searchParams.get('branchId')) || undefined;
    if (branchId) {
      await assertBranchOfCompany(tenantId, branchId);
    }

    const entityType = searchParams.get('entityType') as InventoryAuditEntity | undefined;
    const action = searchParams.get('action') as InventoryAuditAction | undefined;
    const entityId = searchParams.get('entityId') || undefined;
    const performedBy = searchParams.get('performedBy') || undefined;
    const dateFrom = searchParams.get('dateFrom') ? new Date(searchParams.get('dateFrom')!) : undefined;
    const dateTo = searchParams.get('dateTo') ? new Date(searchParams.get('dateTo')!) : undefined;
    const limit = parseInt(searchParams.get('limit') || '50', 10);
    const offset = parseInt(searchParams.get('offset') || '0', 10);

    const result = await AuditService.getInventoryAuditLogs({
      companyId: tenantId,
      branchId,
      entityType,
      action,
      entityId,
      performedBy,
      dateFrom,
      dateTo,
      limit: Math.min(limit, 200),
      offset,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error('[Inventory Audit] Error fetching logs:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
