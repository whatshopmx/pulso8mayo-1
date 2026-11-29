/**
 * CMP-01 — Servicio de cierre, reapertura e historial append-only de planes
 * correctivos (`nom035_action_plans` + `corrective_plan_events`).
 *
 * Garantías:
 * 1. Cerrar un plan exige: acción documentada (>= 4 chars), evidencia real en
 *    `evidence` de la MISMA empresa (`409` si no existe o es de otro tenant) y
 *    verificador independiente (`verifiedBy !== assignedTo` -> `403`).
 * 2. Reabrir exige motivo >= 10 caracteres, cambia el plan a `IN_PROGRESS` y
 *    conserva intacto el historial de cierres/reaperturas en `corrective_plan_events`.
 * 3. Desacoplamiento explícito: cerrar el plan NO cierra automáticamente ninguna
 *    excepción canónica (`exceptions`) ni viceversa; cada uno exige sus criterios.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  correctivePlanEvents,
  evidence,
  nom035ActionPlans,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";

export async function closeCorrectivePlan(params: {
  companyId: string;
  planId: string;
  actorId: string;
  verifierId: string;
  actionSummary: string;
  evidenceId: string;
}) {
  const action = params.actionSummary.trim();
  if (action.length < 4) {
    throw ApiError.badRequest("La acción correctiva documentada debe tener al menos 4 caracteres.");
  }
  if (!params.evidenceId.trim()) {
    throw ApiError.conflict("No se puede cerrar un plan correctivo sin evidencia verificada (CMP-01).");
  }
  if (!params.verifierId.trim()) {
    throw ApiError.conflict("No se puede cerrar un plan correctivo sin verificador explícito (CMP-01).");
  }

  return db.transaction(async (tx) => {
    const [plan] = await tx
      .select()
      .from(nom035ActionPlans)
      .where(
        and(
          eq(nom035ActionPlans.id, params.planId),
          eq(nom035ActionPlans.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!plan) {
      throw ApiError.notFound("Plan correctivo no encontrado.");
    }

    if (plan.assignedTo && plan.assignedTo === params.verifierId) {
      throw ApiError.forbidden(
        "Segregación de funciones (CMP-01): el verificador debe ser distinto del responsable asignado al plan.",
      );
    }

    const [ev] = await tx
      .select({ id: evidence.id, url: evidence.url })
      .from(evidence)
      .where(
        and(
          eq(evidence.id, params.evidenceId),
          eq(evidence.companyId, params.companyId),
          isNull(evidence.deletedAt),
        ),
      )
      .limit(1);

    if (!ev) {
      throw ApiError.conflict(
        "La evidencia indicada no existe o pertenece a otra empresa; el plan permanece abierto (CMP-01).",
      );
    }

    const [cycleRow] = await tx
      .select({
        maxCycle: sql<number>`COALESCE(MAX(${correctivePlanEvents.cycleNumber}), 0)::int`,
      })
      .from(correctivePlanEvents)
      .where(
        and(
          eq(correctivePlanEvents.companyId, params.companyId),
          eq(correctivePlanEvents.planId, plan.id),
          eq(correctivePlanEvents.eventType, "CLOSED"),
        ),
      );
    const nextCycle = Number(cycleRow?.maxCycle ?? 0) + 1;

    const now = new Date();
    const [updatedPlan] = await tx
      .update(nom035ActionPlans)
      .set({
        status: "COMPLETED",
        completedAt: now,
        evidenceUrl: ev.url,
        updatedAt: now,
      })
      .where(eq(nom035ActionPlans.id, plan.id))
      .returning();

    const [event] = await tx
      .insert(correctivePlanEvents)
      .values({
        companyId: params.companyId,
        branchId: plan.branchId ?? null,
        planId: plan.id,
        eventType: "CLOSED",
        cycleNumber: nextCycle,
        actionSummary: action,
        evidenceId: ev.id,
        verifiedBy: params.verifierId,
        actorId: params.actorId,
        reason: action,
      })
      .returning();

    // IMPORTANTE (CMP-01): NO cerramos `exceptions` automáticamente; cada entidad
    // se verifica y cierra según sus propios criterios.
    return { plan: updatedPlan, event };
  });
}

export async function reopenCorrectivePlan(params: {
  companyId: string;
  planId: string;
  actorId: string;
  reason: string;
}) {
  const trimmed = params.reason.trim();
  if (trimmed.length < 10 || trimmed.length > 500) {
    throw ApiError.badRequest("El motivo de reapertura es obligatorio (10 a 500 caracteres).");
  }

  return db.transaction(async (tx) => {
    const [plan] = await tx
      .select()
      .from(nom035ActionPlans)
      .where(
        and(
          eq(nom035ActionPlans.id, params.planId),
          eq(nom035ActionPlans.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!plan) {
      throw ApiError.notFound("Plan correctivo no encontrado.");
    }
    if (plan.status !== "COMPLETED") {
      throw ApiError.conflict("Solo se puede reabrir un plan correctivo que esté cerrado (COMPLETED).");
    }

    const [cycleRow] = await tx
      .select({
        maxCycle: sql<number>`COALESCE(MAX(${correctivePlanEvents.cycleNumber}), 1)::int`,
      })
      .from(correctivePlanEvents)
      .where(
        and(
          eq(correctivePlanEvents.companyId, params.companyId),
          eq(correctivePlanEvents.planId, plan.id),
        ),
      );

    const [updatedPlan] = await tx
      .update(nom035ActionPlans)
      .set({
        status: "IN_PROGRESS",
        completedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(nom035ActionPlans.id, plan.id))
      .returning();

    const [event] = await tx
      .insert(correctivePlanEvents)
      .values({
        companyId: params.companyId,
        branchId: plan.branchId ?? null,
        planId: plan.id,
        eventType: "REOPENED",
        cycleNumber: Number(cycleRow?.maxCycle ?? 1),
        actorId: params.actorId,
        reason: trimmed,
      })
      .returning();

    return { plan: updatedPlan, event };
  });
}

export async function getCorrectivePlanHistory(params: {
  companyId: string;
  planId: string;
}) {
  const [plan] = await db
    .select()
    .from(nom035ActionPlans)
    .where(
      and(
        eq(nom035ActionPlans.id, params.planId),
        eq(nom035ActionPlans.companyId, params.companyId),
      ),
    )
    .limit(1);

  if (!plan) {
    throw ApiError.notFound("Plan correctivo no encontrado.");
  }

  const events = await db
    .select()
    .from(correctivePlanEvents)
    .where(
      and(
        eq(correctivePlanEvents.companyId, params.companyId),
        eq(correctivePlanEvents.planId, plan.id),
      ),
    )
    .orderBy(asc(correctivePlanEvents.createdAt));

  return { plan, events };
}
