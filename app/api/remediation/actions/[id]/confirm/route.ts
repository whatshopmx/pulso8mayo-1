import { db } from "@/lib/db";
import {
  remediationActions,
  incidents,
  workflowSchedules,
  complianceServiceHistory,
  branchComplianceServices,
  serviceProviders,
} from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { getWorkflowTemplateForServiceType, getServiceNameForType } from "@/lib/compliance-mapping";
import { withRoleAuth } from "@/lib/api/with-auth";
import { ApiError } from "@/lib/api/error";
import { ApiHandler } from "@/lib/api/response";
import {
  findRemediationActionForTenant,
  remediationBranchScope,
} from "@/lib/api/remediation-access";

/**
 * Confirmar una visita agenda a un proveedor externo: es una decisión de
 * gerencia con costo asociado, no una acción de piso. De ahí el filtro de rol.
 */
export const POST = withRoleAuth(
  ["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE"],
  async (req, { params, auth }) => {
    const { id } = await params;

    let body: { scheduledDate?: unknown; providerId?: unknown; notes?: unknown };
    try {
      body = (await req.json()) as { scheduledDate?: unknown; providerId?: unknown; notes?: unknown };
    } catch {
      throw ApiError.badRequest("Cuerpo JSON inválido");
    }

    const { scheduledDate, providerId, notes } = body;

    if (!scheduledDate || typeof scheduledDate !== "string") {
      throw ApiError.badRequest("Fecha programada requerida");
    }

    const scheduleDateTime = new Date(scheduledDate);
    if (isNaN(scheduleDateTime.getTime())) {
      throw ApiError.badRequest("Fecha inválida");
    }

    // 1. Fetch action — acotada al tenant de sesión y, para GERENTE, a su
    // sucursal. Una acción ajena da 404, indistinguible de una inexistente.
    // Un GERENTE sin sucursal asignada resuelve a `NONE` y no alcanza ninguna:
    // el helper devuelve null y esto cae en el mismo 404.
    const branchScope = remediationBranchScope(auth.user.role, auth.branchId);
    const action = await findRemediationActionForTenant(id, auth.tenantId, branchScope);

    if (!action) {
      throw ApiError.notFound("Acción de remediación no encontrada");
    }

    if (action.status !== "PENDING") {
      throw ApiError.badRequest("La acción ya no está pendiente");
    }

    const normalizedProviderId =
      typeof providerId === "string" && providerId.trim() !== "" ? providerId.trim() : undefined;

    if (normalizedProviderId) {
      const [provider] = await db
        .select({ id: serviceProviders.id })
        .from(serviceProviders)
        .where(
          and(
            eq(serviceProviders.id, normalizedProviderId),
            eq(serviceProviders.companyId, auth.tenantId),
          ),
        )
        .limit(1);

      if (!provider) {
        throw ApiError.badRequest("El proveedor seleccionado no pertenece a esta empresa");
      }
    }

    const normalizedNotes = typeof notes === "string" ? notes : undefined;

    // Resolve template ID
    const templateId = getWorkflowTemplateForServiceType(
      action.serviceType,
      action.workflowTemplateId || undefined
    );

    const { updatedAction, scheduleId } = await db.transaction(async (tx) => {
      // Claim PENDING status atomically first to prevent concurrent duplicate schedules
      const [claimed] = await tx
        .update(remediationActions)
        .set({
          status: "CONFIRMED",
          confirmedBy: auth.user.id,
          confirmedAt: new Date(),
          scheduledDate: scheduleDateTime,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(remediationActions.id, id),
            eq(remediationActions.companyId, auth.tenantId),
            eq(remediationActions.status, "PENDING"),
          ),
        )
        .returning();

      if (!claimed) {
        throw ApiError.badRequest("La acción ya no está pendiente");
      }

      // Create workflow schedule ONCE
      const [schedule] = await tx
        .insert(workflowSchedules)
        .values({
          templateId,
          branchId: action.branchId,
          frequency: "ONCE",
          startDate: scheduleDateTime,
          nextExecutionAt: scheduleDateTime,
          title: `Remediación Externa: ${getServiceNameForType(action.serviceType)}`,
          description: normalizedNotes || `Visita programada por gerencia para atender incidente`,
          priority: "HIGH",
          assignmentType: "ROLE",
          assignedRole: "EMPLEADO",
          createdBy: auth.user.id,
        })
        .returning();

      // Link scheduleId onto claimed action
      const [finalAction] = await tx
        .update(remediationActions)
        .set({
          scheduleId: schedule.id,
          updatedAt: new Date(),
        })
        .where(eq(remediationActions.id, id))
        .returning();

      // Create complianceServiceHistory if serviceConfigId exists
      if (action.serviceConfigId) {
        const [serviceConfig] = await tx
          .select()
          .from(branchComplianceServices)
          .where(eq(branchComplianceServices.id, action.serviceConfigId))
          .limit(1);

        await tx.insert(complianceServiceHistory).values({
          serviceConfigId: action.serviceConfigId,
          companyId: action.companyId,
          branchId: action.branchId,
          serviceType: action.serviceType as never,
          serviceName: serviceConfig?.serviceName || action.serviceType,
          scheduledDate: scheduleDateTime,
          result: "PENDING",
          providerId: normalizedProviderId,
          description: normalizedNotes || `Remediación derivada de incidente`,
          createdBy: auth.user.id,
        });
      }

      // Update incident status to CONFIRMED
      await tx
        .update(incidents)
        .set({
          status: "CONFIRMED",
          updatedAt: new Date(),
        })
        .where(eq(incidents.id, action.incidentId));

      return { updatedAction: finalAction, scheduleId: schedule.id };
    });

    return ApiHandler.success({
      action: updatedAction,
      scheduleId,
    });
  }
);
