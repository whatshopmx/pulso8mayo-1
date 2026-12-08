import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { dailySalesCuts } from "@/lib/db/schema";
import { withRoleAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope } from "@/lib/branch-scope";
import { isPeriodClosed } from "@/lib/services/financial-period-service";
import { checkCashVarianceAndAlertSafe } from "@/lib/services/cash-variance-alert-service";
import type { Role } from "@/lib/permissions";

const ROLES_ARQUEO = ["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR"] as const;

const patchCutArqueoSchema = z.object({
  cashCountedCents: z.number().int().min(0, "El arqueo debe ser >= 0 en centavos."),
  depositedCents: z.number().int().min(0).optional().nullable(),
});

/**
 * PATCH /api/sales/cuts/[id]
 * Captura el arqueo físico (`cashCountedCents`) y depósito en cortes POS subidos por archivo.
 */
export const PATCH = withRoleAuth(
  [...ROLES_ARQUEO],
  async (req: NextRequest, { auth, params }) => {
    try {
      const { id } = await params;
      const body = await req.json();
      const data = patchCutArqueoSchema.parse(body);

      const [existing] = await db
        .select()
        .from(dailySalesCuts)
        .where(
          and(
            eq(dailySalesCuts.id, id),
            eq(dailySalesCuts.companyId, auth.tenantId)
          )
        )
        .limit(1);

      if (!existing) {
        throw ApiError.notFound("Corte de ventas no encontrado.");
      }

      const effectiveBranchId = enforceBranchScope(
        auth.user.role as Role,
        auth.branchId,
        existing.branchId
      );
      if (effectiveBranchId && existing.branchId !== effectiveBranchId) {
        throw ApiError.forbidden("No tienes permiso para capturar arqueo de otra sucursal.");
      }

      if (await isPeriodClosed(auth.tenantId, existing.businessDate)) {
        throw ApiError.conflict("El periodo está cerrado; no se puede modificar el arqueo del corte.");
      }

      const [updated] = await db
        .update(dailySalesCuts)
        .set({
          cashCountedCents: data.cashCountedCents,
          ...(data.depositedCents !== undefined ? { depositedCents: data.depositedCents } : {}),
        })
        .where(
          and(
            eq(dailySalesCuts.id, id),
            eq(dailySalesCuts.companyId, auth.tenantId)
          )
        )
        .returning();

      checkCashVarianceAndAlertSafe({
        id: updated.id,
        companyId: updated.companyId,
        branchId: updated.branchId,
        businessDate: updated.businessDate,
        shift: updated.shift,
        cashSales: updated.cashSales,
        cashCountedCents: updated.cashCountedCents,
      });

      const varianceCents =
        updated.cashCountedCents !== null && updated.cashSales !== null
          ? updated.cashCountedCents - updated.cashSales
          : null;

      return ApiHandler.success({
        cut: updated,
        varianceCents,
      });
    } catch (error) {
      return ApiHandler.error(error);
    }
  }
);
