import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

const INVENTORY_INSIGHTS_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

const questionSchema = z.object({
  question: z.string().min(3, "La pregunta debe tener al menos 3 caracteres"),
  branchId: z.string().uuid().optional(),
});

export async function POST(req: Request) {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session?.user?.id) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
    if (!INVENTORY_INSIGHTS_ROLES.has(role)) {
      return NextResponse.json(
        { error: "No tienes permisos para consultar analítica de inventario." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { question, branchId } = questionSchema.parse(body);
    const companyId = session.user.companyId;
    if (!companyId) {
      return new NextResponse(JSON.stringify({ error: "No company found" }), { status: 400 });
    }

    const scope = resolveBranchScope(role, session.user.branchId ?? null, branchId ?? null);
    if (
      scope.kind === "NONE" ||
      (scope.kind === "BRANCH" && branchId && branchId !== scope.branchId)
    ) {
      return NextResponse.json(
        { error: "No tienes permiso para consultar inventario de otra sucursal." },
        { status: 403 }
      );
    }

    const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : undefined;
    if (effectiveBranchId) {
      await assertBranchOfCompany(companyId, effectiveBranchId);
    }

    const { IntelligenceService } = await import("@/lib/services/intelligence-service");
    const result = await IntelligenceService.answerQuestion({
      question,
      companyId,
      branchId: effectiveBranchId,
    });

    return NextResponse.json({
      answer: result.answer,
      data: result.data,
      sources: result.sources,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[Inventory Insights] Error:", error);

    if (error instanceof z.ZodError) {
      return new NextResponse(JSON.stringify({
        error: "Invalid request",
        details: error.issues,
      }), { status: 400 });
    }

    const message = error instanceof Error ? error.message : "Insights failed";
    return new NextResponse(JSON.stringify({
      error: "Internal server error",
      message,
    }), { status: 500 });
  }
}
