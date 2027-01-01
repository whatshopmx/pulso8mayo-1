import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { PurchaseOrderService } from "@/lib/services/purchase-order-service";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";

const createPOSchema = z.object({
  supplierId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  requisitionId: z.string().uuid().optional(),
  purchaseType: z.enum(["PROGRAMADA", "STOCK", "EMERGENCIA"]).optional(),
  costCenterId: z.string().uuid().nullable().optional(),
  dateRequired: z.string().optional(),
  expectedDeliveryDate: z.string().optional(),
  notes: z.string().optional(),
  termsConditions: z.string().optional(),
  items: z.array(z.object({
    itemId: z.string().uuid(),
    orderedQuantity: z.number().positive(),
    unitCost: z.number().min(0),
    notes: z.string().optional(),
  })).min(1),
});

const createRequisitionSchema = z.object({
  branchId: z.string().uuid(),
  notes: z.string().optional(),
  dateRequired: z.string().optional(),
  items: z.array(z.object({
    itemId: z.string().uuid(),
    requestedQuantity: z.number().positive(),
    notes: z.string().optional(),
  })).min(1),
});

export async function GET(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();

    const canRead =
      user.role === "ADMIN" && user.functionalProfile !== undefined
        ? hasFunctionalActorPermission(
            { role: user.role, functionalProfile: user.functionalProfile },
            "purchase-orders",
            "read",
          )
        : hasPermission(user.role, "inventory", "read");

    if (!canRead) {
      return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const requestedBranchId = searchParams.get("branchId") || undefined;
    const scope = resolveBranchScope(user.role as Role, user.branchId, requestedBranchId);
    if (scope.kind === "NONE") {
      return NextResponse.json(
        (searchParams.get("type") || "po") === "requisition"
          ? { requisitions: [] }
          : { orders: [], total: 0 }
      );
    }
    if (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId) {
      return NextResponse.json(
        { error: "No tienes acceso a esta sucursal" },
        { status: 403 }
      );
    }
    const branchId = scope.kind === "BRANCH" ? scope.branchId : undefined;
    if (branchId) {
      await assertBranchOfCompany(tenantId, branchId);
    }
    const supplierId = searchParams.get("supplierId") || undefined;
    const status = searchParams.get("status") || undefined;
    const limit = parseInt(searchParams.get("limit") || "50");
    const offset = parseInt(searchParams.get("offset") || "0");
    const type = searchParams.get("type") || "po";
    const search = searchParams.get("search") || undefined;
    const sortField = searchParams.get("sortField") || undefined;
    const sortOrder = (searchParams.get("sortOrder") as 'asc' | 'desc') || undefined;
    const dateFromStr = searchParams.get("dateFrom") || undefined;
    const dateToStr = searchParams.get("dateTo") || undefined;
    const dateFrom = dateFromStr ? new Date(dateFromStr) : undefined;
    const dateTo = dateToStr ? new Date(dateToStr) : undefined;

    if (type === "requisition") {
      const requisitions = await PurchaseOrderService.listRequisitions(tenantId, branchId);
      return NextResponse.json({ requisitions });
    }

    const result = await PurchaseOrderService.listPOs({
      companyId: tenantId,
      branchId,
      supplierId,
      status: status as 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'SENT' | 'PARTIALLY_RECEIVED' | 'CLOSED' | 'CANCELLED' | undefined,
      search,
      sortField,
      sortOrder,
      dateFrom,
      dateTo,
      limit,
      offset,
    });

    return NextResponse.json(result);
  } catch (error: unknown) {
    console.error("Failed to fetch purchase orders", error);
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Error interno del servidor" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, tenantId, branchId: sessionBranchId } = await requireTenantAuth();

    const canCreate =
      user.role === "ADMIN" && user.functionalProfile !== undefined
        ? hasFunctionalActorPermission(
            { role: user.role, functionalProfile: user.functionalProfile },
            "purchase-orders",
            "create",
          )
        : hasPermission(user.role, "inventory", "create");

    if (!canCreate) {
      return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
    }

    const body = await req.json();
    const type = body.type || "po";

    if (type === "requisition") {
      const data = createRequisitionSchema.parse(body);
      const reqScope = resolveBranchScope(user.role as Role, user.branchId, data.branchId);
      if (reqScope.kind === "NONE") {
        return NextResponse.json({ error: "No tienes una sucursal asignada" }, { status: 403 });
      }
      if (reqScope.kind === "BRANCH" && data.branchId !== reqScope.branchId) {
        return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
      }
      const effectiveReqBranchId = reqScope.kind === "BRANCH" ? reqScope.branchId : data.branchId;
      await assertBranchOfCompany(tenantId, effectiveReqBranchId);
      const result = await PurchaseOrderService.createRequisition({
        companyId: tenantId,
        branchId: effectiveReqBranchId,
        requestedBy: user.id,
        actorRole: user.role,
        notes: data.notes,
        dateRequired: data.dateRequired ? new Date(data.dateRequired) : undefined,
        items: data.items,
      });
      return NextResponse.json(result, { status: 201 });
    }

    const data = createPOSchema.parse(body);
    const requestedPoBranchId = data.branchId || sessionBranchId || undefined;
    const poScope = resolveBranchScope(user.role as Role, user.branchId, requestedPoBranchId);
    if (poScope.kind === "NONE") {
      return NextResponse.json({ error: "No tienes una sucursal asignada" }, { status: 403 });
    }
    if (poScope.kind === "BRANCH" && data.branchId && data.branchId !== poScope.branchId) {
      return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
    }
    const effectivePoBranchId = poScope.kind === "BRANCH" ? poScope.branchId : requestedPoBranchId;
    if (effectivePoBranchId) {
      await assertBranchOfCompany(tenantId, effectivePoBranchId);
    }
    const result = await PurchaseOrderService.createPO({
      companyId: tenantId,
      branchId: effectivePoBranchId!,
      supplierId: data.supplierId,
      requestedBy: user.id,
      actorRole: user.role,
      requisitionId: data.requisitionId,
      purchaseType: data.purchaseType,
      costCenterId: data.costCenterId ?? undefined,
      dateRequired: data.dateRequired ? new Date(data.dateRequired) : undefined,
      expectedDeliveryDate: data.expectedDeliveryDate ? new Date(data.expectedDeliveryDate) : undefined,
      notes: data.notes,
      termsConditions: data.termsConditions,
      items: data.items,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error: unknown) {
    console.error("Failed to create purchase order", error);

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Datos inválidos", details: error.issues },
        { status: 400 }
      );
    }

    // Un rechazo de delegación (403) y una pertenencia que no cuadra (400) son
    // mensajes que la UI debe mostrar, no un 500: son la respuesta del
    // recorrido cuando alguien no tiene competencia para la operación.
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Error interno del servidor" },
      { status: 500 }
    );
  }
}
