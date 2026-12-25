import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { configChangeLogs, severanceSimulations, users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { AISeveranceCalculator } from "@/lib/services/ai-severance-calculator";
import type { MinimumWageZone } from "@/lib/services/severance-minimum-wage";

export interface SimulateSeveranceInput {
  userId: string;
  effectiveDate: string; // YYYY-MM-DD
  wageZone: MinimumWageZone;
  dailyIntegratedSalaryMXN: number;
  registeredSalaryMXN?: number | null;
  tenureYears: number;
  isAiReplacement: boolean;
  /** Política interna opt-in: por defecto false (la iniciativa IA NO aumenta el importe exigible). */
  aiPremiumPolicyEnabled?: boolean;
}

export async function listSeveranceSimulations(companyId: string, userId?: string | null) {
  const whereClause = userId
    ? and(eq(severanceSimulations.companyId, companyId), eq(severanceSimulations.userId, userId))
    : eq(severanceSimulations.companyId, companyId);

  return db
    .select()
    .from(severanceSimulations)
    .where(whereClause)
    .orderBy(desc(severanceSimulations.createdAt));
}

export async function simulateAndSaveSeverance(
  companyId: string,
  actorId: string,
  input: SimulateSeveranceInput,
) {
  return withCompanyContext({ companyId, actorId }, async (tx) => {
    const [employee] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, input.userId), eq(users.companyId, companyId)))
      .limit(1);

    if (!employee) {
      throw ApiError.notFound("Colaborador no encontrado en esta empresa.");
    }

    const calc = AISeveranceCalculator.calculateSeveranceForDate({
      effectiveDate: input.effectiveDate,
      wageZone: input.wageZone,
      dailyIntegratedSalaryMXN: input.dailyIntegratedSalaryMXN,
      registeredSalaryMXN: input.registeredSalaryMXN ?? null,
      tenureYears: input.tenureYears,
      isAiReplacement: input.isAiReplacement,
    });

    const constitutionalCents = Math.round(calc.constitutionalIndemnityMXN * 100);
    const seniorityCents = Math.round(calc.seniorityPremiumMXN * 100);
    const legalTotalCents = constitutionalCents + seniorityCents;
    const aiPremiumCents = Math.round(calc.aiReplacementPremiumMXN * 100);
    const aiPolicyEnabled = Boolean(input.aiPremiumPolicyEnabled && input.isAiReplacement);
    // La prima IA pendiente jamás incrementa el importe exigible si la política no está activada.
    const authorizedAmountCents = legalTotalCents + (aiPolicyEnabled ? aiPremiumCents : 0);

    const [saved] = await tx
      .insert(severanceSimulations)
      .values({
        companyId,
        userId: input.userId,
        effectiveDate: input.effectiveDate,
        wageZone: input.wageZone,
        isAiReplacement: input.isAiReplacement,
        aiPremiumPolicyEnabled: aiPolicyEnabled,
        legalTotalCents,
        aiPremiumCents,
        authorizedAmountCents,
        minimumWageDailyCents: calc.minimumWageRule.dailyCents,
        minimumWageSource: calc.minimumWageRule.sourceUrl,
        aiPremiumLegalStatus: calc.breakdown.aiReplacementPremiumStatus,
        status: "SIMULATED",
        inputsSnapshot: { ...input },
        breakdownSnapshot: {
          constitutionalIndemnityCents: constitutionalCents,
          seniorityPremiumCents: seniorityCents,
          aiReplacementPremiumCents: aiPremiumCents,
          legalTotalCents,
          authorizedAmountCents,
          legalNote: calc.breakdown.legalNote,
          registeredSalaryDeclared: calc.breakdown.registeredSalaryDeclared,
        },
        createdBy: actorId,
      })
      .returning();

    await tx.insert(configChangeLogs).values({
      companyId,
      userId: actorId,
      fieldName: `severance_simulation:${saved.id}`,
      oldValue: null,
      newValue: {
        userId: input.userId,
        legalTotalCents,
        aiPremiumCents,
        aiPolicyEnabled,
        authorizedAmountCents,
      },
    });

    return saved;
  });
}

export async function authorizeSeveranceSimulation(
  companyId: string,
  actorId: string,
  simulationId: string,
) {
  return withCompanyContext({ companyId, actorId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(severanceSimulations)
      .where(
        and(eq(severanceSimulations.id, simulationId), eq(severanceSimulations.companyId, companyId)),
      )
      .limit(1);

    if (!existing) {
      throw ApiError.notFound("Simulación de finiquito no encontrada en esta empresa.");
    }
    if (existing.status === "LINKED_TO_TERMINATION") {
      throw ApiError.conflict("Este finiquito ya fue vinculado a una baja.");
    }
    if (existing.status === "AUTHORIZED") {
      return existing;
    }

    const now = new Date();
    const [updated] = await tx
      .update(severanceSimulations)
      .set({
        status: "AUTHORIZED",
        authorizedBy: actorId,
        authorizedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(severanceSimulations.id, existing.id),
          eq(severanceSimulations.companyId, companyId),
          eq(severanceSimulations.status, "SIMULATED"),
        ),
      )
      .returning();

    if (!updated) {
      throw ApiError.conflict("La simulación cambió de estado de forma concurrente.");
    }

    await tx.insert(configChangeLogs).values({
      companyId,
      userId: actorId,
      fieldName: `severance_authorize:${existing.id}`,
      oldValue: { status: existing.status },
      newValue: { status: "AUTHORIZED", authorizedAmountCents: existing.authorizedAmountCents },
    });

    return updated;
  });
}

export async function linkAuthorizedSeveranceToTermination(
  companyId: string,
  actorId: string,
  userId: string,
  simulationId: string,
) {
  return withCompanyContext({ companyId, actorId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(severanceSimulations)
      .where(
        and(
          eq(severanceSimulations.id, simulationId),
          eq(severanceSimulations.companyId, companyId),
          eq(severanceSimulations.userId, userId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw ApiError.notFound("Finiquito autorizado no encontrado para este colaborador.");
    }
    // Idempotencia: repetir la baja sobre el mismo finiquito no duplica ni falla.
    if (existing.status === "LINKED_TO_TERMINATION") {
      return existing;
    }
    if (existing.status !== "AUTHORIZED") {
      throw ApiError.conflict(
        "El finiquito debe estar autorizado por RH/Admin antes de vincularse a la baja.",
      );
    }

    const now = new Date();
    const [linked] = await tx
      .update(severanceSimulations)
      .set({
        status: "LINKED_TO_TERMINATION",
        terminationLinkedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(severanceSimulations.id, existing.id),
          eq(severanceSimulations.companyId, companyId),
          eq(severanceSimulations.status, "AUTHORIZED"),
        ),
      )
      .returning();

    if (!linked) {
      throw ApiError.conflict("El finiquito ya fue modificado por otra operación concurrente.");
    }

    await tx.insert(configChangeLogs).values({
      companyId,
      userId: actorId,
      fieldName: `severance_termination_link:${existing.id}`,
      oldValue: { status: "AUTHORIZED" },
      newValue: {
        status: "LINKED_TO_TERMINATION",
        userId,
        legalTotalCents: existing.legalTotalCents,
        authorizedAmountCents: existing.authorizedAmountCents,
        aiPremiumPolicyEnabled: existing.aiPremiumPolicyEnabled,
      },
    });

    return linked;
  });
}
