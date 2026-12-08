import { z } from "zod";
import { withRoleAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import type { UserRole } from "@/lib/rbac/permissions";
import {
  getFund,
  openFund,
  registerOutflow,
  replenishFund,
} from "@/lib/services/petty-cash-service";
import { isPeriodClosed } from "@/lib/services/financial-period-service";

const PETTY_CASH_ROLES: UserRole[] = ["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR"];
const PETTY_CASH_FUND_ADMIN_ROLES: UserRole[] = ["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE"];

const registerOutflowSchema = z.object({
  branchId: z.string().uuid("La sucursal es inválida."),
  amountCents: z.number().int().positive("El monto debe ser mayor a cero."),
  concept: z.string().min(1, "El concepto es requerido."),
  category: z
    .enum(["RENTA", "SERVICIOS", "MANTENIMIENTO", "PUBLICIDAD", "SERVICIOS_PROFESIONALES", "OTROS"])
    .optional(),
  /**
   * Partida presupuestal contra la que corre la salida (A4.2). Opcional: el
   * hielo y el taxi no tienen centro de costo. Cuando viene, la salida consume
   * el presupuesto de esa partida igual que un gasto operativo — es dinero que
   * ya salió, aunque no haya pasado por la cola de autorización.
   */
  costCenterId: z.string().uuid("El centro de costo es inválido.").optional().nullable(),
  evidenceUrl: z.string().trim().min(1, "Adjunta la foto del ticket o comprobante del retiro."),
  workflowInstanceId: z.string().optional().nullable(),
  approvedBy: z.string().optional().nullable(),
  authorizationNotes: z.string().optional().nullable(),
  movementDate: z.string().optional().nullable(),
});

const openFundSchema = z.object({
  branchId: z.string().uuid("La sucursal es inválida."),
  fundAmountCents: z
    .number()
    .int()
    .positive("Indica el efectivo que se entregó a la sucursal."),
  lowThresholdCents: z.number().int().nonnegative().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const replenishSchema = z.object({
  branchId: z.string().uuid("La sucursal es inválida."),
  amountCents: z.number().int().positive("El monto debe ser mayor a cero."),
  notes: z.string().optional().nullable(),
});

export const GET = withRoleAuth(PETTY_CASH_ROLES, async (req, { auth }) => {
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId");

  const branchId = enforceBranchScope(
    auth.user.role as Role,
    auth.branchId,
    requestedBranchId
  );

  if (!branchId) {
    throw ApiError.badRequest("El parámetro branchId es requerido.");
  }

  await assertBranchOfCompany(auth.tenantId, branchId);

  const fund = await getFund(auth.tenantId, branchId);
  return ApiHandler.success(fund);
});

export const POST = withRoleAuth(PETTY_CASH_ROLES, async (req, { auth }) => {
  const body = await req.json();

  if (body.type === "OPEN") {
    if (!PETTY_CASH_FUND_ADMIN_ROLES.includes(auth.user.role)) {
      throw ApiError.forbidden("Sólo gerencia o dirección puede abrir un fondo de caja chica.");
    }
    const data = openFundSchema.parse(body);
    const branchId = enforceBranchScope(auth.user.role as Role, auth.branchId, data.branchId);
    if (!branchId) {
      throw ApiError.badRequest("La sucursal es inválida.");
    }
    await assertBranchOfCompany(auth.tenantId, branchId);

    if (
      data.lowThresholdCents != null &&
      data.lowThresholdCents > data.fundAmountCents
    ) {
      throw ApiError.badRequest(
        "El umbral de alerta no puede ser mayor al fondo entregado."
      );
    }
    const fund = await openFund({
      companyId: auth.tenantId,
      branchId,
      fundAmountCents: data.fundAmountCents,
      lowThresholdCents: data.lowThresholdCents ?? undefined,
      openedBy: auth.user.id,
      notes: data.notes || undefined,
    });
    return ApiHandler.success(fund, 201);
  } else if (body.type === "REPLENISHMENT") {
    if (!PETTY_CASH_FUND_ADMIN_ROLES.includes(auth.user.role)) {
      throw ApiError.forbidden("Sólo gerencia o dirección puede reponer un fondo de caja chica.");
    }
    const data = replenishSchema.parse(body);
    const branchId = enforceBranchScope(auth.user.role as Role, auth.branchId, data.branchId);
    if (!branchId) {
      throw ApiError.badRequest("La sucursal es inválida.");
    }
    await assertBranchOfCompany(auth.tenantId, branchId);

    const result = await replenishFund({
      companyId: auth.tenantId,
      branchId,
      amountCents: data.amountCents,
      registeredBy: auth.user.id,
      notes: data.notes || undefined,
    });
    return ApiHandler.success(result);
  } else {
    const data = registerOutflowSchema.parse(body);
    const branchId = enforceBranchScope(auth.user.role as Role, auth.branchId, data.branchId);
    if (!branchId) {
      throw ApiError.badRequest("La sucursal es inválida.");
    }
    await assertBranchOfCompany(auth.tenantId, branchId);

    // Block movements in closed accounting periods
    const effectiveDate = data.movementDate ? new Date(data.movementDate) : new Date();
    if (await isPeriodClosed(auth.tenantId, effectiveDate)) {
      throw ApiError.conflict("No se pueden registrar movimientos de caja chica en un periodo cerrado.");
    }

    // Segregation of duties: the person registering the outflow cannot self-approve it
    if (data.approvedBy && data.approvedBy === auth.user.id) {
      throw ApiError.forbidden("Quien registra el retiro no puede auto-aprobarlo (segregación de funciones).");
    }

    const result = await registerOutflow({
      companyId: auth.tenantId,
      branchId,
      amountCents: data.amountCents,
      concept: data.concept,
      category: data.category,
      costCenterId: data.costCenterId || null,
      evidenceUrl: data.evidenceUrl,
      workflowInstanceId: data.workflowInstanceId || undefined,
      registeredBy: auth.user.id,
      approvedBy: data.approvedBy || undefined,
      authorizationNotes: data.authorizationNotes || undefined,
    });
    return ApiHandler.success(result);
  }
});
