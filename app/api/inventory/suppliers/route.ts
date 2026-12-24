import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { ApiError, isApiError } from "@/lib/api/error";
import { enforceBranchScope } from "@/lib/branch-scope";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { AuditService } from "@/lib/services/audit-service";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { suppliers, payees } from "@/lib/db/schema";
import { eq, and, sql, or } from "drizzle-orm";
import { z } from "zod";

const supplierSchema = z.object({
    name: z.string().min(1, "Name is required"),
    contactName: z.string().optional(),
    email: z.string().email().optional().or(z.literal("")),
    phone: z.string().optional(),
    address: z.string().optional(),
    taxId: z.string().optional(),
    active: z.boolean().default(true),
    matchTolerancePercent: z.number().int().min(0).max(100).default(5).optional(),
    /**
     * Días de crédito acordados con el proveedor. 0 = pago de contado.
     * De aquí sale el vencimiento de cada factura recibida (accounts-payable).
     */
    paymentTermsDays: z.number().int().min(0).max(180).optional(),
    /** Contraparte (payee) vinculada para CxP. */
    payeeId: z.string().uuid().nullable().optional(),
    /** Forma de pago acordada (catálogo c_FormaPago del SAT). Null = sin especificar. */
    paymentMethod: z
        .enum(["TRANSFER", "CASH", "CHECK", "CREDIT_CARD", "DEBIT_CARD", "OTHER"])
        .nullable()
        .optional(),
});

/**
 * GET /api/inventory/suppliers
 * Get all suppliers for the company
 */
export async function GET(req: NextRequest) {
    try {
        const { user, tenantId } = await requireTenantAuth();

        const canRead =
            user.role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "suppliers",
                      "read",
                  )
                : hasPermission(user.role, "inventory", "read");

        if (!canRead) {
            return NextResponse.json(
                { error: "No tienes permisos para consultar proveedores" },
                { status: 403 }
            );
        }

        const { searchParams } = new URL(req.url);
        const search = searchParams.get("search");
        const activeOnly = searchParams.get("active") !== "false";

        const conditions = [eq(suppliers.companyId, tenantId)];
        
        if (activeOnly) {
            conditions.push(eq(suppliers.active, true));
        }

        if (search) {
            conditions.push(
                or(
                    sql`${suppliers.name} ILIKE ${`%${search}%`}`,
                    sql`${suppliers.contactName} ILIKE ${`%${search}%`}`,
                    sql`${suppliers.email} ILIKE ${`%${search}%`}`,
                    sql`${suppliers.taxId} ILIKE ${`%${search}%`}`
                )
            );
        }

        const supplierList = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
            tx.select({
                supplier: suppliers,
                payeeName: payees.name,
            })
                .from(suppliers)
                .leftJoin(payees, eq(payees.id, suppliers.payeeId))
                .where(and(...conditions))
                .orderBy(sql`${suppliers.createdAt} DESC`)
        );

        const formatted = supplierList.map((row) => ({
            ...row.supplier,
            payeeName: row.payeeName ?? null,
        }));

        return NextResponse.json({
            success: true,
            suppliers: formatted,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Get suppliers error:", error);
        return NextResponse.json(
            { error: "Failed to fetch suppliers" },
            { status: 500 }
        );
    }
}

/**
 * POST /api/inventory/suppliers
 * Create a new supplier
 */
export async function POST(req: NextRequest) {
    try {
        const { user, tenantId } = await requireTenantAuth();

        const canCreate =
            user.role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "suppliers",
                      "create",
                  )
                : hasPermission(user.role, "inventory", "create");

        if (!canCreate) {
            return NextResponse.json(
                { error: "No tienes permisos para crear proveedores" },
                { status: 403 }
            );
        }

        const body = await req.json();
        const validatedData = supplierSchema.parse(body);

        const [supplier] = await withCompanyContext({ companyId: tenantId, actorId: user.id }, async (tx) => {
            if (validatedData.payeeId) {
                const [validPayee] = await tx
                    .select({ id: payees.id })
                    .from(payees)
                    .where(and(eq(payees.id, validatedData.payeeId), eq(payees.companyId, tenantId)))
                    .limit(1);
                if (!validPayee) {
                    throw ApiError.badRequest("La contraparte seleccionada no existe para esta empresa.");
                }
            }

            return tx.insert(suppliers).values({
                companyId: tenantId,
                ...validatedData,
            }).returning();
        });

        AuditService.logInventoryAction({
            companyId: tenantId,
            branchId: enforceBranchScope(
                user.role as Role,
                user.branchId,
                null
            ) ?? '',
            action: 'CREATE',
            entityType: 'SUPPLIER',
            entityId: supplier.id,
            newValue: validatedData,
            performedBy: user.id,
            reason: 'Supplier created',
        });

        return NextResponse.json({
            success: true,
            supplier,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Create supplier error:", error);
        
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid data", details: error.issues },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: "Failed to create supplier" },
      { status: 500 }
    );
  }
}
