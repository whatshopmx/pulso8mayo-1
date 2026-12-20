import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { z } from "zod";
import { ExternalReportService, ExternalReportType } from "@/lib/services/external-report-service";

const EXTERNAL_REPORT_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
]);

const generateTokenSchema = z.object({
    reportType: z.enum(["NOM-251", "NOM-035", "LABOR_LAW"]),
    branchId: z.string().uuid(),
    startDate: z.string().refine((v) => !isNaN(Date.parse(v)), "startDate inválida"),
    endDate: z.string().refine((v) => !isNaN(Date.parse(v)), "endDate inválida"),
    recipientName: z.string().min(1, "recipientName requerido"),
    recipientRole: z.string().min(1, "recipientRole requerido"),
    expiresInDays: z.number().int().min(1).max(7).optional(),
});

/**
 * POST /api/external-reports/generate
 * Minta un token JWT de corta duración (máx. 7 días, AD-4) para que un
 * externo (auditor, contador, proveedor) acceda de solo lectura a un reporte.
 * Solo SUPER_ADMIN/OWNER/ADMIN/GERENTE/SUPERVISOR dentro de su alcance de sucursal.
 */
export async function POST(req: NextRequest) {
    try {
        const { user } = await requireAuth();
        const tenant = await requireTenant();

        if (!tenant.id) {
            return ApiHandler.error(new Error("Unauthorized: Company ID required"), 401);
        }

        const role = user.role as Role;
        if (!EXTERNAL_REPORT_ROLES.has(role)) {
            return ApiHandler.error(ApiError.forbidden("Forbidden: Insufficient permissions"));
        }

        const body = await req.json();
        const parsed = generateTokenSchema.parse(body);

        const scope = resolveBranchScope(role, user.branchId ?? tenant.branchId ?? null, parsed.branchId);
        if (
            scope.kind === "NONE" ||
            (scope.kind === "BRANCH" && scope.branchId !== parsed.branchId)
        ) {
            return ApiHandler.error(
                ApiError.forbidden("No tienes permiso para emitir reportes externos de otra sucursal.")
            );
        }

        await assertBranchOfCompany(tenant.id, parsed.branchId);

        const result = await ExternalReportService.generateExternalToken({
            reportType: parsed.reportType as ExternalReportType,
            companyId: tenant.id,
            branchId: parsed.branchId,
            startDate: new Date(parsed.startDate),
            endDate: new Date(parsed.endDate),
            recipientName: parsed.recipientName,
            recipientRole: parsed.recipientRole,
            expiresInDays: parsed.expiresInDays,
        });

        return ApiHandler.success(result, 201);
    } catch (error) {
        console.error("Error generating external report token:", error);
        if (error instanceof z.ZodError) {
            return ApiHandler.error(
                new Error(`Validación: ${error.issues.map((e) => e.message).join(", ")}`),
                400
            );
        }
        return ApiHandler.error(error);
    }
}