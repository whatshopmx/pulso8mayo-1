import { NextRequest } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, invoices, operatingExpenses, purchaseOrders, serviceOrders } from "@/lib/db/schema";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { resolveBranchScope } from "@/lib/branch-scope";
import { ApiHandler } from "@/lib/api/response";
import { isApiError } from "@/lib/api/error";

/**
 * GET /api/finance/fiscal/cfdis
 * Lista los CFDIs (facturas recibidas/timbradas) de la empresa con su documento
 * origen (OC, OS o Gasto Operativo), estatus SAT y estatus de pago.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const requestedBranchId = searchParams.get("branchId") || undefined;

    const { ctx } = await requirePermissionApi("reports", "read", {
      classification: "FINANCIAL",
      targetBranchId: requestedBranchId,
      audit: { action: "READ", req },
    });

    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, requestedBranchId);
    if (scope.kind === "NONE") {
      return ApiHandler.success({ items: [] });
    }
    const effectiveBranchId =
      scope.kind === "BRANCH" ? scope.branchId : requestedBranchId && requestedBranchId !== "ALL" ? requestedBranchId : null;

    const conditions = [eq(invoices.companyId, ctx.userCompanyId)];
    if (effectiveBranchId) {
      conditions.push(eq(invoices.branchId, effectiveBranchId));
    }

    const rows = await db
      .select({
        id: invoices.id,
        uuid: invoices.uuid,
        serie: invoices.serie,
        folio: invoices.folio,
        fecha: invoices.fecha,
        dueDate: invoices.dueDate,
        total: invoices.total,
        currency: invoices.currency,
        rfcEmisor: invoices.rfcEmisor,
        nombreEmisor: invoices.nombreEmisor,
        rfcReceptor: invoices.rfcReceptor,
        destination: invoices.destination,
        satStatus: invoices.satStatus,
        matchStatus: invoices.matchStatus,
        paymentStatus: invoices.paymentStatus,
        branchId: invoices.branchId,
        branchName: branches.name,
        purchaseOrderId: invoices.purchaseOrderId,
        poNumber: purchaseOrders.poNumber,
        serviceOrderId: invoices.serviceOrderId,
        serviceOrderFolio: serviceOrders.folio,
        expenseId: operatingExpenses.id,
        expenseFolio: operatingExpenses.folio,
      })
      .from(invoices)
      .leftJoin(branches, eq(invoices.branchId, branches.id))
      .leftJoin(purchaseOrders, eq(invoices.purchaseOrderId, purchaseOrders.id))
      .leftJoin(serviceOrders, eq(invoices.serviceOrderId, serviceOrders.id))
      .leftJoin(operatingExpenses, eq(operatingExpenses.invoiceId, invoices.id))
      .where(and(...conditions))
      .orderBy(desc(invoices.createdAt))
      .limit(100);

    const items = rows.map((r) => {
      const originType =
        r.destination === "SERVICE_ORDER"
          ? "OS"
          : r.destination === "OPERATING_EXPENSE"
            ? "GO"
            : r.destination === "INVENTORY_PURCHASE"
              ? "OC"
              : r.purchaseOrderId
                ? "OC"
                : r.serviceOrderId
                  ? "OS"
                  : r.expenseId
                    ? "GO"
                    : "CFDI";
      const originFolio =
        originType === "OS"
          ? r.serviceOrderFolio
          : originType === "GO"
            ? r.expenseFolio
            : originType === "OC"
              ? r.poNumber
              : (r.poNumber ?? r.serviceOrderFolio ?? r.expenseFolio ?? null);
      return {
        id: r.id,
        uuid: r.uuid,
        serie: r.serie,
        folio: r.folio,
        fecha: r.fecha,
        dueDate: r.dueDate,
        totalCents: r.total,
        currency: r.currency,
        rfcEmisor: r.rfcEmisor,
        nombreEmisor: r.nombreEmisor,
        rfcReceptor: r.rfcReceptor,
        destination: r.destination,
        satStatus: r.satStatus,
        matchStatus: r.matchStatus,
        paymentStatus: r.paymentStatus,
        branchId: r.branchId,
        branchName: r.branchName,
        originType,
        originFolio,
      };
    });

    return ApiHandler.success({ items });
  } catch (error: unknown) {
    if (isApiError(error)) return ApiHandler.error(error, error.statusCode);
    return ApiHandler.error(error);
  }
}
