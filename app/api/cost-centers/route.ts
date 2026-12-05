import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { costCenters } from "@/lib/db/schema";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasFunctionalActorPermission, hasPermission, roleIsAtLeast } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";

import { seedStandardQSRCostCenters } from "@/lib/services/cost-center-service";

const createCostCenterSchema = z.object({
    code: z.string().min(1).max(20).optional(),
    name: z.string().min(1).max(120).optional(),
    accountingLine: z.string().max(40).nullable().optional(),
    seedDefaults: z.boolean().optional(),
});

/** GET /api/cost-centers — catálogo del tenant (?includeInactive=1 para todo). */
export async function GET(req: NextRequest) {
    try {
        const { user, tenantId } = await requireTenantAuth();

        const canRead =
            user.role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "budgets",
                      "read",
                  ) ||
                  hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "purchase-orders",
                      "read",
                  )
                : hasPermission(user.role, "inventory", "read");

        if (!canRead) {
            return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
        }

        const includeInactive = new URL(req.url).searchParams.get("includeInactive") === "1";
        const conditions = [eq(costCenters.companyId, tenantId)];
        if (!includeInactive) conditions.push(eq(costCenters.active, true));

        const centers = await db
            .select()
            .from(costCenters)
            .where(and(...conditions))
            .orderBy(asc(costCenters.code));

        return NextResponse.json({ costCenters: centers });
    } catch (error: unknown) {
        console.error("Failed to list cost centers", error);
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
    }
}

/** POST /api/cost-centers — crea centro de costo (ADMIN+). Código único por empresa. */
export async function POST(req: NextRequest) {
    try {
        const { user, tenantId } = await requireTenantAuth();

        const canCreate =
            user.role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "budgets",
                      "create",
                  )
                : roleIsAtLeast(user.role, "ADMIN");

        if (!canCreate) {
            return NextResponse.json(
                { error: "No tienes permisos para crear centros de costo" },
                { status: 403 },
            );
        }

        const data = createCostCenterSchema.parse(await req.json());

        if (data.seedDefaults) {
            const list = await seedStandardQSRCostCenters(tenantId);
            return NextResponse.json({ costCenters: list, message: "Catálogo estándar QSR cargado con éxito" }, { status: 200 });
        }

        if (!data.code || !data.name) {
            return NextResponse.json(
                { error: "El código y el nombre son obligatorios" },
                { status: 400 },
            );
        }

        const [center] = await db
            .insert(costCenters)
            .values({
                companyId: tenantId,
                code: data.code.trim().toUpperCase(),
                name: data.name,
                accountingLine: data.accountingLine ?? null,
            })
            .returning();

        return NextResponse.json({ costCenter: center }, { status: 201 });
    } catch (error: unknown) {
        console.error("Failed to create cost center", error);
        if (error instanceof z.ZodError) {
            return NextResponse.json(
                { error: "Datos inválidos", details: error.issues },
                { status: 400 },
            );
        }
        if (typeof error === "object" && error !== null && (error as { code?: string }).code === "23505") {
            return NextResponse.json(
                { error: "Ya existe un centro de costo con ese código" },
                { status: 409 },
            );
        }
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
    }
}
