import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, configChangeLogs, leySillaAssessments } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import {
  LeySillaService,
  type LeySillaEvaluationInput,
} from "@/lib/services/compliance/ley-silla-service";

export const LEY_SILLA_LEGAL_BASIS =
  "LFT Art. 132 fr. V y Art. 133 fr. XVII Bis (Ley Silla — ley vigente DOF 19-dic-2024)";

export async function listLeySillaAssessments(companyId: string, branchId?: string | null) {
  const whereClause = branchId
    ? and(
        eq(leySillaAssessments.companyId, companyId),
        eq(leySillaAssessments.branchId, branchId),
      )
    : eq(leySillaAssessments.companyId, companyId);

  const rows = await db
    .select()
    .from(leySillaAssessments)
    .where(whereClause)
    .orderBy(desc(leySillaAssessments.evaluatedAt));

  const compliantCount = rows.filter((r) => r.isCompliant).length;
  return {
    legalBasis: LEY_SILLA_LEGAL_BASIS,
    legalStatus: "LAW" as const,
    summary: {
      totalEvaluated: rows.length,
      compliantCount,
      nonCompliantCount: rows.length - compliantCount,
    },
    assessments: rows,
  };
}

export async function evaluateAndSaveLeySilla(
  companyId: string,
  actorId: string,
  input: Omit<LeySillaEvaluationInput, "companyId"> & { branchId: string },
) {
  const [branch] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.id, input.branchId), eq(branches.companyId, companyId)))
    .limit(1);

  if (!branch) {
    throw ApiError.notFound("Sucursal no encontrada en esta empresa.");
  }

  const evaluation = LeySillaService.evaluateRoleCompliance({
    ...input,
    companyId,
  });

  const [saved] = await db
    .insert(leySillaAssessments)
    .values({
      companyId,
      branchId: input.branchId,
      jobRole: input.jobRole.trim(),
      standingRiskType: input.standingRiskType,
      hoursStandingPerShift: input.hoursStandingPerShift,
      hasBackrestChair: input.hasBackrestChair,
      seatLocation: input.seatLocation,
      ritPausesConfigured: input.ritPausesConfigured,
      pauseIntervalMinutes: input.pauseIntervalMinutes,
      isCompliant: evaluation.isCompliant,
      riskScore: evaluation.riskScore,
      status: evaluation.status,
      violations: evaluation.violations,
      recommendations: evaluation.recommendations,
      legalBasis: LEY_SILLA_LEGAL_BASIS,
      evaluatedBy: actorId,
    })
    .returning();

  await db.insert(configChangeLogs).values({
    companyId,
    userId: actorId,
    fieldName: `ley_silla_assessment:${input.branchId}:${input.jobRole.trim()}`,
    oldValue: null,
    newValue: {
      id: saved.id,
      status: saved.status,
      riskScore: saved.riskScore,
      isCompliant: saved.isCompliant,
    },
  });

  return saved;
}
