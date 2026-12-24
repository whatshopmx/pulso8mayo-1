import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { isApiError } from "@/lib/api/error";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { invoices, suppliers, purchaseOrders } from "@/lib/db/schema";
import { eq, desc, and, sql } from "drizzle-orm";
import { InvoiceMatchingService } from "@/lib/services/invoice-matching-service";

/**
 * Inventario muestra compras y documentos por clasificar. Los CFDI de gasto
 * operativo y de órdenes de servicio pertenecen a sus propios circuitos y no
 * se listan aquí por omisión para evitar mezclar obligaciones.
 */
const DESTINATIONS = ["INVENTORY_PURCHASE", "UNCLASSIFIED", "OPERATING_EXPENSE", "SERVICE_ORDER"] as const;
type DestinationFilter = (typeof DESTINATIONS)[number] | "ALL";

export async function GET(req: NextRequest) {
    try {
        const { user, tenantId } = await requireTenantAuth();

        const canRead =
            user.role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "invoices-ap",
                      "read",
                  )
                : hasPermission(user.role, "inventory", "read");

        if (!canRead) {
            return NextResponse.json(
                { error: "No tienes permisos para consultar facturas de compras" },
                { status: 403 }
            );
        }

        const session = { user: { ...user, companyId: tenantId } };

        const { searchParams } = new URL(req.url);
        const id = searchParams.get("id");
        const uuid = searchParams.get("uuid");
        const requestedBranchId = searchParams.get("branchId") || undefined;
        const scope = resolveBranchScope(user.role as Role, user.branchId, requestedBranchId);
        if (scope.kind === "NONE") {
            if (id || uuid) {
                return NextResponse.json({ error: "No tienes una sucursal asignada" }, { status: 403 });
            }
            return NextResponse.json({ success: true, invoices: [] });
        }
        if (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId) {
            return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
        }
        const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : undefined;
        if (effectiveBranchId && requestedBranchId) {
            await assertBranchOfCompany(tenantId, effectiveBranchId);
        }
        const requested = searchParams.get("destination");
        if (requested && requested !== "ALL" && !DESTINATIONS.includes(requested as typeof DESTINATIONS[number])) {
            return NextResponse.json({ error: "Destino de documento inválido" }, { status: 400 });
        }
        const destination = (requested ?? "") as DestinationFilter;

        if (id) {
            // Get single invoice detail (incl. 3-way/2-way match + candidates)
            const detail = await InvoiceMatchingService.getInvoiceDetail(id, session.user.companyId);

            if (!detail) {
                return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
            }

            if (scope.kind === "BRANCH" && detail.invoice.branchId && detail.invoice.branchId !== scope.branchId) {
                return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
            }

            return NextResponse.json({ success: true, ...detail });
        }

        // Lookup por folio fiscal (UUID del CFDI) — enlace manual OS↔factura,
        // cuando el auto-match al capturar no aplicó.
        if (uuid) {
            const [found] = await withCompanyContext({ companyId: session.user.companyId, actorId: session.user.id }, (tx) =>
                tx
                    .select({
                        id: invoices.id,
                        branchId: invoices.branchId,
                        uuid: invoices.uuid,
                        folio: invoices.folio,
                        serie: invoices.serie,
                        fecha: invoices.fecha,
                        dueDate: invoices.dueDate,
                        total: invoices.total,
                        supplierName: suppliers.name,
                        serviceOrderId: invoices.serviceOrderId,
                    })
                    .from(invoices)
                    .leftJoin(suppliers, eq(invoices.supplierId, suppliers.id))
                    .where(and(eq(invoices.companyId, session.user.companyId), eq(invoices.uuid, uuid)))
                    .limit(1)
            );

            if (!found) {
                return NextResponse.json({ error: "No existe una factura con ese folio fiscal" }, { status: 404 });
            }

            if (scope.kind === "BRANCH" && found.branchId && found.branchId !== scope.branchId) {
                return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
            }

            return NextResponse.json({ success: true, invoice: found });
        }

        // Get list of invoices
        const list = await withCompanyContext({ companyId: session.user.companyId, actorId: session.user.id }, (tx) =>
            tx.select({
                id: invoices.id,
                uuid: invoices.uuid,
                folio: invoices.folio,
                serie: invoices.serie,
                fecha: invoices.fecha,
                dueDate: invoices.dueDate,
                paymentStatus: invoices.paymentStatus,
                total: invoices.total,
                subtotal: invoices.subtotal,
                currency: invoices.currency,
                matchStatus: invoices.matchStatus,
                destination: invoices.destination,
                supplierId: invoices.supplierId,
                supplierName: suppliers.name,
                poNumber: purchaseOrders.poNumber,
                receivingReportId: invoices.receivingReportId,
            })
            .from(invoices)
            .leftJoin(suppliers, eq(invoices.supplierId, suppliers.id))
            .leftJoin(purchaseOrders, eq(invoices.purchaseOrderId, purchaseOrders.id))
            .where(and(
                eq(invoices.companyId, session.user.companyId),
                effectiveBranchId ? eq(invoices.branchId, effectiveBranchId) : undefined,
                !destination ? sql`${invoices.destination} NOT IN ('OPERATING_EXPENSE', 'SERVICE_ORDER')`
                    : destination === "ALL" ? undefined
                    : eq(invoices.destination, destination),
            ))
            .orderBy(desc(invoices.fecha))
        );

        return NextResponse.json({
            success: true,
            invoices: list,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Get invoices error:", error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to fetch invoices" },
            { status: 500 }
        );
    }
}
