import { NextRequest } from "next/server";
import { inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { workflowInstances, workflowInstanceSteps } from "@/lib/db/schema";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { WorkflowTodayService } from "@/lib/services/workflow-today-service";
import {
  evaluateOperationalRoutineCompliance,
  type RoutineComplianceStatus,
  type RoutineStepRecord,
} from "@/lib/services/operational-routine-compliance";

function stepRequiresEvidence(step: { type: string | null; definition: unknown }): boolean {
  const upperType = (step.type ?? "").toUpperCase();
  if (upperType === "PHOTO" || upperType === "IMAGE" || upperType === "VIDEO") return true;
  if (step.definition && typeof step.definition === "object") {
    const def = step.definition as Record<string, unknown>;
    const defType = typeof def.type === "string" ? def.type.toUpperCase() : "";
    if (defType === "PHOTO" || defType === "IMAGE" || defType === "VIDEO") return true;
    if (def.requiresPhoto === true || def.requiresEvidence === true) return true;
    if (def.validation && typeof def.validation === "object") {
      const val = def.validation as Record<string, unknown>;
      if (val.requiresPhoto === true || val.requiresEvidence === true) return true;
    }
  }
  return false;
}

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  const { searchParams } = new URL(req.url);
  const rawBranchId = searchParams.get("branchId");
  const requestedBranchId = rawBranchId && rawBranchId !== "all" ? rawBranchId : null;

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    return ApiHandler.success({
      summary: {
        total: 0,
        compliant: 0,
        notExecuted: 0,
        incomplete: 0,
        missingEvidence: 0,
        rejected: 0,
        unverified: 0,
      },
      routines: [],
      reviewQueue: [],
    });
  }

  if (scope.kind === "BRANCH") {
    await assertBranchOfCompany(auth.tenantId, scope.branchId);
  }

  const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : null;
  const todayBoard = await WorkflowTodayService.getToday(auth.tenantId, effectiveBranchId);

  const executionIds = Array.from(
    new Set(
      todayBoard.branches
        .flatMap((b) => b.items)
        .map((item) => item.executionId)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const instanceMap = new Map<
    string,
    {
      id: string;
      branchId: string;
      status: string | null;
      assigneeId: string | null;
      reviewedBy: string | null;
      reviewStatus: string | null;
      completedAt: Date | null;
      score: number | null;
    }
  >();
  const stepsByInstance = new Map<string, RoutineStepRecord[]>();

  if (executionIds.length > 0) {
    const [instances, steps] = await Promise.all([
      db
        .select({
          id: workflowInstances.id,
          branchId: workflowInstances.branchId,
          status: workflowInstances.status,
          assigneeId: workflowInstances.assigneeId,
          reviewedBy: workflowInstances.reviewedBy,
          reviewStatus: workflowInstances.reviewStatus,
          completedAt: workflowInstances.completedAt,
          score: workflowInstances.score,
        })
        .from(workflowInstances)
        .where(inArray(workflowInstances.id, executionIds)),
      db
        .select({
          instanceId: workflowInstanceSteps.instanceId,
          stepId: workflowInstanceSteps.stepId,
          status: workflowInstanceSteps.status,
          evidenceUrl: workflowInstanceSteps.evidenceUrl,
          type: workflowInstanceSteps.type,
          definition: workflowInstanceSteps.definition,
        })
        .from(workflowInstanceSteps)
        .where(inArray(workflowInstanceSteps.instanceId, executionIds)),
    ]);

    for (const inst of instances) {
      instanceMap.set(inst.id, inst);
    }

    for (const step of steps) {
      const parent = instanceMap.get(step.instanceId);
      const list = stepsByInstance.get(step.instanceId) ?? [];
      list.push({
        stepId: step.stepId,
        status: step.status ?? "PENDING",
        requiresEvidence: stepRequiresEvidence(step),
        evidenceUrl: step.evidenceUrl,
        verificationStatus:
          parent?.reviewStatus === "REJECTED"
            ? "REJECTED"
            : parent?.reviewStatus === "APPROVED"
              ? "APPROVED"
              : null,
      });
      stepsByInstance.set(step.instanceId, list);
    }
  }

  const summary = {
    total: 0,
    compliant: 0,
    notExecuted: 0,
    incomplete: 0,
    missingEvidence: 0,
    rejected: 0,
    unverified: 0,
  };

  const routines: Array<{
    scheduleId: string;
    branchId: string;
    branchName: string;
    templateId: string;
    title: string;
    shift: string | null;
    timeOfDay: string | null;
    assigneeName: string | null;
    executionId: string | null;
    complianceStatus: RoutineComplianceStatus;
    compliant: boolean;
    reasons: string[];
    completedAt: string | null;
    score: number | null;
  }> = [];

  const reviewQueue: Array<{
    executionId: string;
    branchId: string;
    branchName: string;
    title: string;
    assigneeName: string | null;
    completedAt: string | null;
    score: number | null;
  }> = [];

  for (const branch of todayBoard.branches) {
    for (const item of branch.items) {
      const inst = item.executionId ? instanceMap.get(item.executionId) ?? null : null;
      const instSteps = inst ? stepsByInstance.get(inst.id) ?? [] : [];

      const result = evaluateOperationalRoutineCompliance({
        templateId: item.templateId,
        expectedBranchId: branch.branchId,
        station: item.shift || "OPERACION",
        instance: inst
          ? {
              id: inst.id,
              branchId: inst.branchId,
              status: inst.status ?? "PENDING",
              assigneeId: inst.assigneeId,
              verifiedBy: inst.reviewStatus === "APPROVED" ? inst.reviewedBy : null,
              completedAt: inst.completedAt,
            }
          : null,
        steps: instSteps,
        requireIndependentVerifier: true,
      });

      summary.total += 1;
      switch (result.status) {
        case "COMPLIANT":
          summary.compliant += 1;
          break;
        case "NOT_EXECUTED":
          summary.notExecuted += 1;
          break;
        case "MISSING_EVIDENCE":
          summary.missingEvidence += 1;
          break;
        case "REJECTED":
          summary.rejected += 1;
          break;
        case "UNVERIFIED":
          summary.unverified += 1;
          break;
        default:
          summary.incomplete += 1;
          break;
      }

      routines.push({
        scheduleId: item.scheduleId,
        branchId: branch.branchId,
        branchName: branch.branchName,
        templateId: item.templateId,
        title: item.title,
        shift: item.shift,
        timeOfDay: item.timeOfDay,
        assigneeName: item.assignee?.name ?? null,
        executionId: item.executionId,
        complianceStatus: result.status,
        compliant: result.compliant,
        reasons: result.reasons,
        completedAt: item.completedAt,
        score: inst?.score ?? null,
      });

      if (inst && inst.status === "COMPLETED" && result.status === "UNVERIFIED") {
        reviewQueue.push({
          executionId: inst.id,
          branchId: branch.branchId,
          branchName: branch.branchName,
          title: item.title,
          assigneeName: item.assignee?.name ?? null,
          completedAt: inst.completedAt ? inst.completedAt.toISOString() : item.completedAt,
          score: inst.score,
        });
      }
    }
  }

  return ApiHandler.success({
    summary,
    routines,
    reviewQueue,
  });
});
