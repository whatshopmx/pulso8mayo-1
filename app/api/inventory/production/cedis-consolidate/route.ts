import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { consolidateRequisitionsForCedis } from "@/lib/services/cedis-consolidation-service";

const consolidateSchema = z.object({
  cedisBranchId: z.string().uuid(),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  shift: z.enum(["MATUTINO", "VESPERTINO", "NOCTURNO", "MIXTO"]).optional(),
  requisitionIds: z.array(z.string().uuid()).optional(),
});

/**
 * POST /api/inventory/production/cedis-consolidate
 * Consolida requisiciones abiertas de las sucursales en un Plan de Producción
 * del CEDIS + borradores de transferencia FEFO hacia cada sucursal solicitante.
 */
export async function POST(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    const role = user.role as Role;
    if (!hasPermission(role, "inventory", "manage")) {
      return NextResponse.json(
        { error: "No tienes permisos para consolidar producción de CEDIS." },
        { status: 403 },
      );
    }

    const body = consolidateSchema.parse(await req.json());
    const scope = resolveBranchScope(role, user.branchId, body.cedisBranchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== body.cedisBranchId)) {
      return NextResponse.json(
        { error: "No tienes acceso a la sucursal CEDIS seleccionada." },
        { status: 403 },
      );
    }
    await assertBranchOfCompany(tenantId, body.cedisBranchId);

    const targetDate = body.targetDate
      ? new Date(`${body.targetDate}T00:00:00.000Z`)
      : new Date();

    const result = await consolidateRequisitionsForCedis({
      companyId: tenantId,
      cedisBranchId: body.cedisBranchId,
      targetDate,
      shift: body.shift,
      requisitionIds: body.requisitionIds,
      actorId: user.id,
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Parámetros inválidos", details: error.issues },
        { status: 400 },
      );
    }
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json(
      { error: "Error al consolidar requisiciones en CEDIS" },
      { status: 500 },
    );
  }
}
