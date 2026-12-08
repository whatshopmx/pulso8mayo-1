import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { dailySalesCuts, branches } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { SmartLinkService } from "@/lib/services/smart-link-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { checkCashVarianceAndAlertSafe } from "@/lib/services/cash-variance-alert-service";
import { buildAggregatorSalesMap } from "@/lib/sales/aggregator-sales-map";

const corteSchema = z.object({
  token: z.string().min(1).optional(),
  workflowInstanceId: z.string().optional(),
  stepId: z.string().optional(),
  branchId: z.string().uuid("Sucursal inválida.").optional(),
  /** Unidad de los montos enviados: PESOS (default del formulario) o CENTS. */
  unit: z.enum(["PESOS", "CENTS"]).default("PESOS"),
  efectivo: z.number().min(0),
  tarjeta: z.number().min(0),
  cupones: z.number().min(0).default(0),
  rappi: z.number().min(0).default(0),
  uber: z.number().min(0).default(0),
  didi: z.number().min(0).default(0),
  plataformas: z.record(z.string(), z.number().min(0)).optional(),
  tickets: z.number().int().min(0).default(0),
  arqueo: z.number().min(0).optional(),
  deposito: z.number().min(0).optional(),
});

export function toCentsAmount(value: number, unit: "PESOS" | "CENTS"): number {
  return unit === "CENTS" ? Math.round(value) : Math.round(value * 100);
}

export function resolveLocalDateAndShift(
  now: Date = new Date(),
  timeZone: string = "America/Mexico_City"
): { businessDate: string; shift: "MATUTINO" | "VESPERTINO" } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const businessDate = `${get("year")}-${get("month")}-${get("day")}`;
  const hour = Number(get("hour")) % 24;
  const shift = hour < 16 ? "MATUTINO" : "VESPERTINO";
  return { businessDate, shift };
}

/**
 * POST /api/workflows/smart-links/corte-caja
 * Receives cashier's sales cut data from the smart link form.
 * Creates a dailySalesCuts record for the branch and date.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = corteSchema.parse(body);

    const smartToken = data.token || req.headers.get("x-smart-link-token")?.trim();

    let companyId: string;
    let resolvedBranchId: string;
    let actorId: string | null = null;
    let resolvedWorkflowInstanceId = data.workflowInstanceId;

    if (smartToken) {
      // Field execution via signed Smart Link: works without web login
      const linkData = await SmartLinkService.validateSmartLink(smartToken);
      if (!linkData?.instance?.branchId) {
        throw ApiError.unauthorized("Enlace inteligente inválido o expirado.");
      }
      const [branchRow] = await db
        .select({ id: branches.id, companyId: branches.companyId })
        .from(branches)
        .where(eq(branches.id, linkData.instance.branchId))
        .limit(1);
      if (!branchRow?.companyId) {
        throw ApiError.notFound("Sucursal no encontrada para el enlace inteligente.");
      }
      companyId = branchRow.companyId;
      resolvedBranchId = branchRow.id;
      actorId = linkData.decoded.assignedTo ?? linkData.instance.assigneeId ?? null;
      resolvedWorkflowInstanceId = resolvedWorkflowInstanceId ?? linkData.instance.id;
    } else {
      const tenant = await requireTenant();
      if (!tenant.id) {
        throw ApiError.badRequest("No hay una empresa seleccionada.");
      }
      const { user } = await requireAuth();
      if (!data.branchId) {
        throw ApiError.badRequest("Sucursal inválida.");
      }
      companyId = tenant.id;
      resolvedBranchId = data.branchId;
      actorId = user.id;
    }

    // Fase 2: el arqueo es obligatorio cuando hay efectivo declarado — sin él
    // el corte no es fiable (cashSales sería solo lo que el cajero declara).
    if (data.efectivo > 0 && data.arqueo === undefined) {
      throw ApiError.badRequest(
        "Captura el arqueo de caja (efectivo contado físicamente) para poder registrar el corte."
      );
    }

    // Convert amounts from MXN pesos to integer cents (unless unit === "CENTS")
    const efectivoCents = toCentsAmount(data.efectivo, data.unit);
    const tarjetaCents = toCentsAmount(data.tarjeta, data.unit);
    const cuponesCents = toCentsAmount(data.cupones, data.unit);
    const plataformasCents = data.plataformas
      ? Object.fromEntries(
          Object.entries(data.plataformas).map(([k, v]) => [k, toCentsAmount(v, data.unit)])
        )
      : undefined;
    const aggregatorSales = buildAggregatorSalesMap({
      rappi: toCentsAmount(data.rappi, data.unit),
      uber: toCentsAmount(data.uber, data.unit),
      didi: toCentsAmount(data.didi, data.unit),
      plataformas: plataformasCents,
    });
    const aggregatorsCents = Object.values(aggregatorSales ?? {}).reduce((a, b) => a + b, 0);
    const otherPayments = cuponesCents + aggregatorsCents;
    const totalSales = efectivoCents + tarjetaCents + otherPayments;

    if (totalSales <= 0) {
      throw ApiError.badRequest("El total de ventas debe ser mayor a cero.");
    }

    // Determine business date and shift in the branch's local timezone (never raw UTC)
    const [branchMeta] = await db
      .select({ timezone: branches.timezone })
      .from(branches)
      .where(eq(branches.id, resolvedBranchId))
      .limit(1);
    const { businessDate: today, shift } = resolveLocalDateAndShift(
      new Date(),
      branchMeta?.timezone || "America/Mexico_City"
    );

    const [cut] = await db
      .insert(dailySalesCuts)
      .values({
        companyId,
        branchId: resolvedBranchId,
        businessDate: today,
        shift,
        channel: "TOTAL",
        totalSales,
        cashSales: efectivoCents,
        cardSales: tarjetaCents,
        otherPayments,
        cashCountedCents: data.arqueo !== undefined ? toCentsAmount(data.arqueo, data.unit) : null,
        depositedCents: data.deposito !== undefined ? toCentsAmount(data.deposito, data.unit) : null,
        aggregatorSales,
        ticketCount: data.tickets || null,
        source: "MANUAL_FORM",
        status: "PENDING_REVIEW",
        receivedBy: actorId,
        receivedAt: new Date(),
      })
      .returning();

    // El cajero acaba de declarar efectivo y contarlo. Si no cuadra, es el
    // momento en que alguien todavía puede recontar la caja.
    checkCashVarianceAndAlertSafe({
      id: cut.id,
      companyId: cut.companyId,
      branchId: cut.branchId,
      businessDate: cut.businessDate,
      shift: cut.shift,
      cashSales: cut.cashSales,
      cashCountedCents: cut.cashCountedCents,
    });

    return ApiHandler.success({
      cut,
      message: "Corte de caja registrado exitosamente.",
      workflowInstanceId: resolvedWorkflowInstanceId,
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
}
