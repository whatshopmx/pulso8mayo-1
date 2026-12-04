// app/api/inventory/suppliers/[id]/scorecard/route.ts
import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { isApiError } from "@/lib/api/error";
import { hasFunctionalActorPermission, hasPermission } from "@/lib/permissions";
import { SupplierScorecardService } from "@/lib/services/supplier-scorecard-service";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: supplierId } = await params;
    const { user, tenantId, branchId: sessionBranchId } = await requireTenantAuth();

    const canRead =
      user.role === "ADMIN" && user.functionalProfile !== undefined
        ? hasFunctionalActorPermission(
            { role: user.role, functionalProfile: user.functionalProfile },
            "suppliers",
            "read",
          )
        : hasPermission(user.role, "inventory", "read");

    if (!canRead) {
      return NextResponse.json(
        { error: "No tienes permisos para ver el inventario" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const branchId = searchParams.get("branchId") || sessionBranchId || undefined;
    const daysParam = searchParams.get("days");
    const days = daysParam ? parseInt(daysParam, 10) : 90;

    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const endDate = new Date();

    const scorecard = await SupplierScorecardService.calculateScorecard(
      tenantId,
      supplierId,
      {
        startDate,
        endDate,
        branchId,
      }
    );

    return NextResponse.json({
      success: true,
      data: scorecard,
    });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Get supplier scorecard error:", error);
    return NextResponse.json(
      { error: "Error al calcular el scorecard del proveedor" },
      { status: 500 }
    );
  }
}
