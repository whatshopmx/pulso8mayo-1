import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryAlerts, inventoryItems, branches, users } from "@/lib/db/schema";
import { eq, and, desc, gte, lte, sql } from "drizzle-orm";
import { hasPermission, type Role } from "@/lib/permissions";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { z } from "zod";

const updateAlertStatusSchema = z.object({
    status: z.enum(['ACTIVE', 'VIEWED', 'IN_PROGRESS', 'RESOLVED', 'DISMISSED']),
    notes: z.string().optional(),
});

/**
 * GET /api/inventory/alerts/history
 * Get alert history with filtering
 */
export async function GET(request: NextRequest) {
    try {
        const session = await auth.api.getSession({
            headers: await headers()
        });

        if (!session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "read")) {
            return NextResponse.json({ error: "No tienes permisos para consultar alertas" }, { status: 403 });
        }

        const searchParams = request.nextUrl.searchParams;
        const status = searchParams.get("status");
        const type = searchParams.get("type");
        const requestedBranchId = searchParams.get("branchId");
        const scope = resolveBranchScope(role, session.user.branchId ?? null, requestedBranchId);
        if (scope.kind === "NONE") {
            return NextResponse.json({ error: "No tienes una sucursal asignada" }, { status: 403 });
        }
        const branchId = scope.kind === "BRANCH" ? scope.branchId : null;
        if (branchId) {
            await assertBranchOfCompany(session.user.companyId, branchId);
        }
        const severity = searchParams.get("severity");
        const dateFrom = searchParams.get("dateFrom");
        const dateTo = searchParams.get("dateTo");
        const limit = parseInt(searchParams.get("limit") || "100");

        // Build conditions
        const conditions = [
            eq(inventoryAlerts.companyId, session.user.companyId)
        ];

        if (status) {
            conditions.push(eq(inventoryAlerts.status, status as any));
        }

        if (type) {
            conditions.push(eq(inventoryAlerts.type, type as any));
        }

        if (branchId) {
            conditions.push(eq(inventoryAlerts.branchId, branchId));
        }

        if (severity) {
            conditions.push(eq(inventoryAlerts.severity, severity));
        }

        if (dateFrom) {
            conditions.push(gte(inventoryAlerts.detectedAt, new Date(dateFrom)));
        }

        if (dateTo) {
            conditions.push(lte(inventoryAlerts.detectedAt, new Date(dateTo)));
        }

        // Fetch alerts + summary inside RLS tenant context
        const { alerts, summary } = await withCompanyContext(
            { companyId: session.user.companyId, branchId: branchId ?? null, actorId: session.user.id },
            async (tx) => {
                const rows = await tx.select({
                    id: inventoryAlerts.id,
                    type: inventoryAlerts.type,
                    severity: inventoryAlerts.severity,
                    status: inventoryAlerts.status,
                    currentStock: inventoryAlerts.currentStock,
                    minLevel: inventoryAlerts.minLevel,
                    detectedAt: inventoryAlerts.detectedAt,
                    viewedAt: inventoryAlerts.viewedAt,
                    resolvedAt: inventoryAlerts.resolvedAt,
                    resolvedBy: inventoryAlerts.resolvedBy,
                    notes: inventoryAlerts.notes,
                    itemName: inventoryItems.name,
                    itemSku: inventoryItems.sku,
                    branchName: branches.name,
                    resolvedByName: users.name,
                })
                    .from(inventoryAlerts)
                    .leftJoin(inventoryItems, eq(inventoryAlerts.itemId, inventoryItems.id))
                    .leftJoin(branches, eq(inventoryAlerts.branchId, branches.id))
                    .leftJoin(users, eq(inventoryAlerts.resolvedBy, users.id))
                    .where(and(...conditions))
                    .orderBy(desc(inventoryAlerts.detectedAt))
                    .limit(limit);

                const sum = await tx.select({
                    total: sql<number>`COUNT(*)`,
                    active: sql<number>`COUNT(*) FILTER (WHERE ${inventoryAlerts.status} = 'ACTIVE')`,
                    viewed: sql<number>`COUNT(*) FILTER (WHERE ${inventoryAlerts.status} = 'VIEWED')`,
                    inProgress: sql<number>`COUNT(*) FILTER (WHERE ${inventoryAlerts.status} = 'IN_PROGRESS')`,
                    resolved: sql<number>`COUNT(*) FILTER (WHERE ${inventoryAlerts.status} = 'RESOLVED')`,
                    dismissed: sql<number>`COUNT(*) FILTER (WHERE ${inventoryAlerts.status} = 'DISMISSED')`,
                })
                    .from(inventoryAlerts)
                    .where(eq(inventoryAlerts.companyId, session.user.companyId!));

                return { alerts: rows, summary: sum };
            }
        );

        return NextResponse.json({
            success: true,
            data: alerts,
            summary: summary[0],
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Failed to fetch alert history:", error);
        return NextResponse.json(
            { error: "Failed to fetch alert history" },
            { status: 500 }
        );
    }
}

/**
 * PATCH /api/inventory/alerts/[id]
 * Update alert status
 */
export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await auth.api.getSession({
            headers: await headers()
        });

        if (!session?.user?.id || !session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "update")) {
            return NextResponse.json({ error: "No tienes permisos para actualizar alertas" }, { status: 403 });
        }

        const { id } = await params;
        const body = await request.json();
        const validated = updateAlertStatusSchema.safeParse(body);

        if (!validated.success) {
            return NextResponse.json(
                { error: "Validation failed", details: validated.error.issues },
                { status: 400 }
            );
        }

        const { status, notes } = validated.data;
        const companyId = session.user.companyId;

        const outcome = await withCompanyContext({ companyId, actorId: session.user.id }, async (tx) => {
            const existing = await tx.query.inventoryAlerts.findFirst({
                where: and(eq(inventoryAlerts.id, id), eq(inventoryAlerts.companyId, companyId)),
            });
            if (!existing) return { kind: "not_found" as const };
            const scope = resolveBranchScope(role, session.user.branchId ?? null, existing.branchId);
            if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== existing.branchId)) {
                return { kind: "forbidden" as const };
            }

            const updateData: any = {
                status,
                updatedAt: new Date(),
            };
            if (notes) updateData.notes = notes;
            if (status === 'VIEWED') updateData.viewedAt = new Date();
            if (status === 'RESOLVED' || status === 'DISMISSED') {
                updateData.resolvedAt = new Date();
                updateData.resolvedBy = session.user.id;
            }

            const [updated] = await tx.update(inventoryAlerts)
                .set(updateData)
                .where(and(eq(inventoryAlerts.id, id), eq(inventoryAlerts.companyId, companyId)))
                .returning();
            return updated ? { kind: "ok" as const, data: updated } : { kind: "not_found" as const };
        });

        if (outcome.kind === "not_found") {
            return NextResponse.json({ error: "Alert not found" }, { status: 404 });
        }
        if (outcome.kind === "forbidden") {
            return NextResponse.json({ error: "No tienes permisos sobre alertas de esta sucursal" }, { status: 403 });
        }

        const updatedAlert = outcome.data;

        return NextResponse.json({
            success: true,
            data: updatedAlert,
        });
    } catch (error) {
        console.error("Failed to update alert status:", error);
        return NextResponse.json(
            { error: "Failed to update alert status" },
            { status: 500 }
        );
    }
}

/**
 * POST /api/inventory/alerts
 * Create a new alert (used by cron jobs)
 */
export async function POST(request: NextRequest) {
    try {
        const session = await auth.api.getSession({
            headers: await headers()
        });

        // Allow cron jobs without session (only when CRON_SECRET is configured)
        const cronSecret = process.env.CRON_SECRET;
        const isCron = Boolean(cronSecret && request.headers.get("x-cron-secret") === cronSecret);
        
        if (!session?.user?.companyId && !isCron) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const body = await request.json();
        const { itemId, type, severity, currentStock, minLevel, batchId } = body;
        let companyId = body.companyId as string;
        let branchId = body.branchId as string;

        if (!isCron) {
            const role = ((session!.user as { role?: Role }).role ?? "EMPLEADO") as Role;
            if (!hasPermission(role, "inventory", "create")) {
                return NextResponse.json({ error: "No tienes permisos para crear alertas" }, { status: 403 });
            }
            companyId = session!.user.companyId!;
            const scope = resolveBranchScope(role, session!.user.branchId ?? null, branchId ?? null);
            if (scope.kind !== "BRANCH") {
                return NextResponse.json({ error: "Selecciona una sucursal válida" }, { status: 400 });
            }
            branchId = scope.branchId;
            await assertBranchOfCompany(companyId, branchId);
        }

        const result = await withCompanyContext(
            { companyId, branchId: branchId ?? null, actorId: session?.user?.id ?? null },
            async (tx) => {
                const existingAlert = await tx.query.inventoryAlerts.findFirst({
                    where: and(
                        eq(inventoryAlerts.companyId, companyId),
                        eq(inventoryAlerts.branchId, branchId),
                        eq(inventoryAlerts.itemId, itemId),
                        eq(inventoryAlerts.type, type as any),
                        eq(inventoryAlerts.status, 'ACTIVE')
                    )
                });

                if (existingAlert) {
                    return { existed: true as const, data: existingAlert };
                }

                const [newAlert] = await tx.insert(inventoryAlerts).values({
                    companyId,
                    branchId,
                    itemId,
                    type,
                    severity,
                    currentStock,
                    minLevel,
                    batchId: batchId || null,
                    status: 'ACTIVE',
                }).returning();

                return { existed: false as const, data: newAlert };
            }
        );

        return NextResponse.json({
            success: true,
            data: result.data,
            ...(result.existed ? { message: "Alert already exists" } : {}),
        });
    } catch (error) {
        console.error("Failed to create alert:", error);
        return NextResponse.json(
            { error: "Failed to create alert" },
            { status: 500 }
        );
    }
}
