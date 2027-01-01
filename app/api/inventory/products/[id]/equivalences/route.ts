import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, inventoryItemEquivalences } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { hasPermission } from "@/lib/permissions";
import { ApiError, isApiError } from "@/lib/api/error";
import { normalizeUnit } from "@/lib/inventory/ingredient-cost";
import { isUniqueViolation } from "@/lib/inventory/sku";

const createEquivalenceSchema = z.object({
  fromUnit: z.string(),
  toUnit: z.string(),
  factor: z.union([z.number(), z.string()]),
  description: z.string().nullable().optional(),
});

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const tenant = await requireTenant();
    const { user } = await requireAuth();

    if (!hasPermission(user.role, "inventory", "read")) {
      return NextResponse.json(
        { error: "No tienes permisos para ver equivalencias de inventario" },
        { status: 403 },
      );
    }

    const companyId = tenant.id ?? user.companyId;
    if (!companyId) {
      return NextResponse.json(
        { error: "Usuario no asignado a una empresa" },
        { status: 403 },
      );
    }

    const equivalences = await withCompanyContext(
      { companyId, actorId: user.id },
      async (tx) => {
        const item = await tx.query.inventoryItems.findFirst({
          where: and(
            eq(inventoryItems.id, id),
            eq(inventoryItems.companyId, companyId),
          ),
        });
        if (!item) return null;

        return tx
          .select()
          .from(inventoryItemEquivalences)
          .where(
            and(
              eq(inventoryItemEquivalences.companyId, companyId),
              eq(inventoryItemEquivalences.itemId, id),
            ),
          )
          .orderBy(inventoryItemEquivalences.fromUnit, inventoryItemEquivalences.toUnit);
      },
    );

    if (!equivalences) {
      return NextResponse.json(
        { error: "Producto no encontrado" },
        { status: 404 },
      );
    }

    return NextResponse.json(equivalences);
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Failed to fetch item equivalences", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const tenant = await requireTenant();
    const { user } = await requireAuth();

    if (!hasPermission(user.role, "inventory", "create")) {
      return NextResponse.json(
        { error: "No tienes permisos para crear equivalencias de inventario" },
        { status: 403 },
      );
    }

    const companyId = tenant.id ?? user.companyId;
    if (!companyId) {
      return NextResponse.json(
        { error: "Usuario no asignado a una empresa" },
        { status: 403 },
      );
    }

    const body = await req.json();
    const data = createEquivalenceSchema.parse(body);

    const fromUnit = normalizeUnit(data.fromUnit);
    const toUnit = normalizeUnit(data.toUnit);
    if (!fromUnit || !toUnit) {
      throw ApiError.badRequest("Las unidades de origen y destino son obligatorias.");
    }
    if (fromUnit === toUnit) {
      throw ApiError.badRequest("La unidad de origen y la unidad de destino deben ser diferentes.");
    }

    const factorRaw =
      typeof data.factor === "number" ? data.factor : Number(String(data.factor).trim());
    if (!Number.isFinite(factorRaw) || factorRaw <= 0) {
      throw ApiError.badRequest("El factor debe ser un número mayor que 0.");
    }
    if (factorRaw >= 1_000_000) {
      throw ApiError.badRequest("El factor excede el rango permitido.");
    }
    const factor = factorRaw.toFixed(6);
    if (!(Number(factor) > 0)) {
      throw ApiError.badRequest("El factor debe ser un número mayor que 0.");
    }

    const description =
      typeof data.description === "string" && data.description.trim()
        ? data.description.trim()
        : null;

    const outcome = await withCompanyContext(
      { companyId, actorId: user.id },
      async (tx) => {
        const item = await tx.query.inventoryItems.findFirst({
          where: and(
            eq(inventoryItems.id, id),
            eq(inventoryItems.companyId, companyId),
          ),
        });
        if (!item) return { kind: "not_found" as const };

        const [created] = await tx
          .insert(inventoryItemEquivalences)
          .values({
            companyId,
            itemId: id,
            fromUnit,
            toUnit,
            factor,
            description,
          })
          .returning();

        return { kind: "ok" as const, created };
      },
    );

    if (outcome.kind === "not_found") {
      return NextResponse.json(
        { error: "Producto no encontrado" },
        { status: 404 },
      );
    }

    return NextResponse.json(outcome.created, { status: 201 });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Datos inválidos", details: error.issues },
        { status: 400 },
      );
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: "Ya existe una equivalencia para ese insumo con las mismas unidades." },
        { status: 409 },
      );
    }
    console.error("Failed to create item equivalence", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 },
    );
  }
}
