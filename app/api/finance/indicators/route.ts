import { NextRequest } from "next/server";
import { z } from "zod";
import { assertFunctionalPermission, withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { hasPermission } from "@/lib/permissions";
import {
  computeAverageTicket,
  computeContributionMargin,
  computePrimeCost,
  computeUnitEconomics,
} from "@/lib/services/economic-indicators-service";

const postSchema = z.object({
  netSalesCents: z.number().nullable(),
  orderCount: z.number().int().nullable(),
  foodCostCents: z.number().nullable(),
  wasteCents: z.number().nullable(),
  laborCostCents: z.number().nullable(),
  commissionsCents: z.number().nullable(),
  fixedCostsCents: z.number().nullable(),
  provenance: z.string().optional(),
  coveragePercent: z.number().min(0).max(100).optional(),
});

/**
 * POST /api/finance/indicators (FIN-07)
 * Evalúa los 4 indicadores económicos (ticket, prime-cost, contribución y
 * unit-economics) con fórmula, base, unidad, procedencia y límites explícitos.
 */
export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "financial-summary", "read")) {
    throw ApiError.forbidden("No tienes permisos para consultar indicadores económicos.");
  }
  assertFunctionalPermission(
    auth.user,
    "financial-summary",
    "read",
    "No tienes permisos para consultar indicadores económicos.",
  );
  const raw = await req.json().catch(() => null);
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de indicadores inválidos.", {
      issues: parsed.error.issues,
    });
  }
  const d = parsed.data;
  const variableCostsCents =
    d.foodCostCents !== null && d.wasteCents !== null
      ? d.foodCostCents + d.wasteCents
      : null;

  return ApiHandler.success({
    ticket: computeAverageTicket({
      netSalesCents: d.netSalesCents,
      orderCount: d.orderCount,
      salesProvenance: d.provenance,
      coveragePercent: d.coveragePercent,
    }),
    primeCost: computePrimeCost({
      netSalesCents: d.netSalesCents,
      foodCostCents: d.foodCostCents,
      wasteCents: d.wasteCents,
      laborCostCents: d.laborCostCents,
      provenance: d.provenance,
      coveragePercent: d.coveragePercent,
    }),
    contribution: computeContributionMargin({
      netSalesCents: d.netSalesCents,
      variableCostsCents,
      commissionsCents: d.commissionsCents,
      provenance: d.provenance,
      coveragePercent: d.coveragePercent,
    }),
    unitEconomics: computeUnitEconomics({
      netSalesCents: d.netSalesCents,
      orderCount: d.orderCount,
      variableCostsCents,
      commissionsCents: d.commissionsCents,
      fixedCostsCents: d.fixedCostsCents,
      provenance: d.provenance,
      coveragePercent: d.coveragePercent,
    }),
  });
});
