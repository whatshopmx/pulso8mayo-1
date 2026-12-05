import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { db } from "@/lib/db";
import { recipes } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { CostingService } from "@/lib/services/costing-service";

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const tenant = await requireTenant();
        const { user } = await requireAuth();
        const role = user.role as Role;

        if (!hasPermission(role, 'inventory', 'read')) {
            return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
        }

        if (!tenant.id) {
            return NextResponse.json({ error: "Usuario no asignado a una empresa" }, { status: 403 });
        }

        const { id } = await params;
        const { searchParams } = new URL(req.url);
        const branchId = enforceBranchScope(role, user.branchId ?? tenant.branchId, searchParams.get("branchId"));

        if (!branchId) {
            return NextResponse.json({ error: "branchId es requerido" }, { status: 400 });
        }

        await assertBranchOfCompany(tenant.id, branchId);

        const [recipe] = await db
            .select({ id: recipes.id })
            .from(recipes)
            .where(and(eq(recipes.id, id), eq(recipes.companyId, tenant.id)))
            .limit(1);

        if (!recipe) {
            return NextResponse.json({ error: "Receta no encontrada" }, { status: 404 });
        }

        const detail = await CostingService.getRecipeCostDetail(id, branchId);
        return NextResponse.json(detail);
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("[CostingRecipe] Error:", error);
        return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
    }
}
