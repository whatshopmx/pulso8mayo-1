import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { shiftApprovals, users } from "@/lib/db/schema";
import { ShiftApprovalService, ApprovalDecision } from "@/lib/services/shift-approval-service";
import { auth } from "@/lib/auth";
import { requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { ApiError, isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

const APPROVER_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
]);

const CORPORATE_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
]);

async function assertBranchInActorScope(
    companyId: string,
    role: Role,
    actorBranchId: string | null,
    targetBranchId: string | null | undefined,
): Promise<string> {
    const scope = resolveBranchScope(role, actorBranchId, null);
    if (scope.kind === "NONE") {
        throw ApiError.forbidden("Tu usuario no tiene sucursal asignada para operar aprobaciones");
    }
    if (scope.kind === "BRANCH") {
        if (targetBranchId && targetBranchId !== scope.branchId) {
            throw ApiError.forbidden("No puedes operar aprobaciones de otra sucursal");
        }
        await assertBranchOfCompany(companyId, scope.branchId);
        return scope.branchId;
    }
    if (!targetBranchId) {
        throw ApiError.badRequest("branchId requerido");
    }
    await assertBranchOfCompany(companyId, targetBranchId);
    return targetBranchId;
}

async function assertTargetUserInScope(
    companyId: string,
    role: Role,
    actorBranchId: string | null,
    targetUserId: string,
): Promise<void> {
    const [target] = await db
        .select({ id: users.id, branchId: users.branchId })
        .from(users)
        .where(and(eq(users.id, targetUserId), eq(users.companyId, companyId)))
        .limit(1);

    if (!target) {
        throw ApiError.notFound("Usuario no encontrado");
    }

    if (!CORPORATE_ROLES.has(role)) {
        const scope = resolveBranchScope(role, actorBranchId, null);
        if (scope.kind !== "BRANCH" || !target.branchId || target.branchId !== scope.branchId) {
            throw ApiError.forbidden("No puedes consultar u operar solicitudes de otra sucursal");
        }
    }
}

/**
 * GET /api/approvals
 * Get approval requests
 */
export async function GET(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session?.user?.id) {
            return NextResponse.json({ error: "No autorizado" }, { status: 401 });
        }

        const tenant = await requireTenant();
        const companyId = tenant.id;
        
        if (!companyId) {
            return NextResponse.json({ error: "Company not configured" }, { status: 400 });
        }

        const actorRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
        const actorBranchId = (session.user as { branchId?: string | null }).branchId ?? null;
        
        const searchParams = req.nextUrl.searchParams;
        const branchId = searchParams.get("branchId");
        const userId = searchParams.get("userId");
        const status = searchParams.get("status") as never;

        // Get pending approvals for branch (managers/supervisors only)
        if (branchId && !userId) {
            if (!APPROVER_ROLES.has(actorRole)) {
                return NextResponse.json({ error: "No tienes permiso para consultar aprobaciones de sucursal" }, { status: 403 });
            }
            const scopedBranchId = await assertBranchInActorScope(companyId, actorRole, actorBranchId, branchId);
            const approvals = await ShiftApprovalService.getPendingApprovals(scopedBranchId, companyId);
            return NextResponse.json({ approvals });
        }

        // Get approvals for specific user
        if (userId) {
            if (userId !== session.user.id) {
                if (!APPROVER_ROLES.has(actorRole)) {
                    return NextResponse.json({ error: "No tienes permiso para consultar solicitudes de otros empleados" }, { status: 403 });
                }
                await assertTargetUserInScope(companyId, actorRole, actorBranchId, userId);
            }
            const approvals = await ShiftApprovalService.getUserApprovals(
                userId,
                companyId,
                status
            );
            return NextResponse.json({ approvals });
        }

        // Default: get approvals for current user
        const approvals = await ShiftApprovalService.getUserApprovals(
            session.user.id,
            companyId,
            status
        );
        return NextResponse.json({ approvals });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching approvals:", error);
        return NextResponse.json({ error: "Error interno" }, { status: 500 });
    }
}

/**
 * POST /api/approvals
 * Create a new approval request
 */
export async function POST(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session?.user?.id) {
            return NextResponse.json({ error: "No autorizado" }, { status: 401 });
        }

        const actorRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
        const actorBranchId = (session.user as { branchId?: string | null }).branchId ?? null;

        if (actorRole === "READONLY") {
            return NextResponse.json({ error: "Tu rol de sólo lectura no puede crear solicitudes" }, { status: 403 });
        }

        const tenant = await requireTenant();
        const companyId = tenant.id;
        
        if (!companyId) {
            return NextResponse.json({ error: "Company not configured" }, { status: 400 });
        }
        
        let body: Record<string, unknown>;
        try {
            body = (await req.json()) as Record<string, unknown>;
        } catch {
            return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
        }

        const requestedFor = (typeof body.requestedFor === "string" && body.requestedFor) || session.user.id;
        if (requestedFor !== session.user.id) {
            if (!APPROVER_ROLES.has(actorRole)) {
                return NextResponse.json({ error: "No puedes crear solicitudes a nombre de otro empleado" }, { status: 403 });
            }
            await assertTargetUserInScope(companyId, actorRole, actorBranchId, requestedFor);
        }

        const scopedBranchId = await assertBranchInActorScope(
            companyId,
            actorRole,
            actorBranchId,
            typeof body.branchId === "string" ? body.branchId : null,
        );

        const approval = await ShiftApprovalService.createApproval({
            companyId: companyId,
            branchId: scopedBranchId,
            approvalType: body.approvalType as never,
            requestedBy: session.user.id,
            requestedFor,
            title: body.title as string,
            description: body.description as string | undefined,
            reason: body.reason as string | undefined,
            shiftSessionId: body.shiftSessionId as string | undefined,
            plannedShiftId: body.plannedShiftId as string | undefined,
            startTime: body.startTime ? new Date(String(body.startTime)) : undefined,
            endTime: body.endTime ? new Date(String(body.endTime)) : undefined,
            durationMinutes: body.durationMinutes as number | undefined,
            overtimeMinutes: body.overtimeMinutes as number | undefined,
            extraData: body.extraData as Record<string, unknown> | undefined
        });

        return NextResponse.json({ success: true, approval });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error creating approval:", error);
        return NextResponse.json({ error: "Error al crear solicitud" }, { status: 500 });
    }
}

/**
 * PATCH /api/approvals?id=:id
 * Approve or reject an approval request
 */
export async function PATCH(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session?.user?.id) {
            return NextResponse.json({ error: "No autorizado" }, { status: 401 });
        }

        const actorRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
        const actorBranchId = (session.user as { branchId?: string | null }).branchId ?? null;

        if (!APPROVER_ROLES.has(actorRole)) {
            return NextResponse.json({ error: "No tienes permiso para aprobar o rechazar solicitudes" }, { status: 403 });
        }

        const tenant = await requireTenant();
        const companyId = tenant.id;
        
        if (!companyId) {
            return NextResponse.json({ error: "Company not configured" }, { status: 400 });
        }
        
        const searchParams = req.nextUrl.searchParams;
        const approvalId = searchParams.get("id");

        if (!approvalId) {
            return NextResponse.json({ error: "Approval ID requerido" }, { status: 400 });
        }

        let body: { status?: unknown; rejectionReason?: string };
        try {
            body = (await req.json()) as { status?: unknown; rejectionReason?: string };
        } catch {
            return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
        }

        if (typeof body.status !== "string" || !['APPROVED', 'REJECTED'].includes(body.status)) {
            return NextResponse.json(
                { error: "Status debe ser APPROVED o REJECTED" },
                { status: 400 }
            );
        }

        const [existing] = await db
            .select()
            .from(shiftApprovals)
            .where(and(eq(shiftApprovals.id, approvalId), eq(shiftApprovals.companyId, companyId)))
            .limit(1);

        if (!existing) {
            return NextResponse.json({ error: "Approval no encontrado" }, { status: 404 });
        }

        // Segregación de funciones (SoD): nadie puede decidir su propia solicitud
        if (existing.requestedBy === session.user.id || existing.requestedFor === session.user.id) {
            return NextResponse.json(
                { error: "No puedes aprobar o rechazar tu propia solicitud (segregación de funciones)" },
                { status: 403 }
            );
        }

        if (!CORPORATE_ROLES.has(actorRole)) {
            const scope = resolveBranchScope(actorRole, actorBranchId, null);
            if (scope.kind !== "BRANCH" || !existing.branchId || existing.branchId !== scope.branchId) {
                return NextResponse.json(
                    { error: "No puedes decidir solicitudes de otra sucursal" },
                    { status: 403 }
                );
            }
        }

        if (existing.status !== "PENDING") {
            return NextResponse.json(
                { error: "La solicitud ya fue procesada" },
                { status: 409 }
            );
        }

        const decision: ApprovalDecision = {
            status: body.status as 'APPROVED' | 'REJECTED',
            approvedBy: session.user.id,
            rejectionReason: body.rejectionReason
        };

        const approval = await ShiftApprovalService.decideApproval(
            approvalId,
            companyId,
            decision
        );

        if (!approval) {
            return NextResponse.json({ error: "Approval no encontrado" }, { status: 404 });
        }

        return NextResponse.json({ success: true, approval });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error deciding approval:", error);
        return NextResponse.json({ error: "Error al procesar solicitud" }, { status: 500 });
    }
}

/**
 * DELETE /api/approvals?id=:id
 * Cancel an approval request
 */
export async function DELETE(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session?.user?.id) {
            return NextResponse.json({ error: "No autorizado" }, { status: 401 });
        }

        const actorRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
        if (actorRole === "READONLY") {
            return NextResponse.json({ error: "Tu rol de sólo lectura no puede cancelar solicitudes" }, { status: 403 });
        }

        const tenant = await requireTenant();
        const companyId = tenant.id;
        
        if (!companyId) {
            return NextResponse.json({ error: "Company not configured" }, { status: 400 });
        }
        
        const searchParams = req.nextUrl.searchParams;
        const approvalId = searchParams.get("id");

        if (!approvalId) {
            return NextResponse.json({ error: "Approval ID requerido" }, { status: 400 });
        }

        const approval = await ShiftApprovalService.cancelApproval(
            approvalId,
            companyId,
            session.user.id
        );

        if (!approval) {
            return NextResponse.json({ error: "Approval no encontrado o ya procesado" }, { status: 404 });
        }

        return NextResponse.json({ success: true, approval });
    } catch (error: unknown) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error cancelling approval:", error);
        return NextResponse.json({ error: error instanceof Error ? error.message : "Error al cancelar solicitud" }, { status: 500 });
    }
}
