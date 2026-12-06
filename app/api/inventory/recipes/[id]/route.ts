import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { db } from "@/lib/db";
import { inventoryItems, recipes, recipeItems } from "@/lib/db/schema";
import { RecipeService } from "@/lib/services/recipe-service";
import { updateRecipeSchema } from "@/lib/validators/recipes";
import { eq, and } from "drizzle-orm";
import { z } from "zod";

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session?.user?.id || !session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "read")) {
            return NextResponse.json({ error: "No tienes permisos para consultar recetas" }, { status: 403 });
        }

        const resolvedParams = await params;
        const [recipe] = await db.select()
            .from(recipes)
            .where(
                and(
                    eq(recipes.id, resolvedParams.id),
                    eq(recipes.companyId, session.user.companyId)
                )
            );

        if (!recipe) {
            return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
        }

        const items = await db.select()
            .from(recipeItems)
            .where(eq(recipeItems.recipeId, resolvedParams.id));

        return NextResponse.json({
            ...recipe,
            items,
        });
    } catch (error) {
        console.error("GET recipe details error:", error);
        return NextResponse.json({ error: "Failed to fetch recipe details" }, { status: 500 });
    }
}

export async function PUT(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session?.user?.id || !session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "update")) {
            return NextResponse.json({ error: "No tienes permisos para editar recetas" }, { status: 403 });
        }

        const resolvedParams = await params;
        const [existingRecipe] = await db.select({ id: recipes.id })
            .from(recipes)
            .where(and(eq(recipes.id, resolvedParams.id), eq(recipes.companyId, session.user.companyId)))
            .limit(1);

        if (!existingRecipe) {
            return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
        }
        const body = await req.json();
        const validated = updateRecipeSchema.parse(body);

        // Reject cycles before persisting (covers indirect A→B→A, not just A→A)
        const createsCycle = await RecipeService.wouldCreateCycle(
            session.user.companyId,
            resolvedParams.id,
            validated.items
        );
        if (createsCycle) {
            return NextResponse.json(
                { error: "Recipe cannot contain itself as a sub-recipe (cycle detected)" },
                { status: 409 }
            );
        }

        if (validated.outputItemId) {
            const [outItem] = await db
                .select({ id: inventoryItems.id })
                .from(inventoryItems)
                .where(
                    and(
                        eq(inventoryItems.id, validated.outputItemId),
                        eq(inventoryItems.companyId, session.user.companyId),
                    )
                )
                .limit(1);
            if (!outItem) {
                return NextResponse.json(
                    { error: "El insumo de salida (outputItemId) no pertenece a esta empresa" },
                    { status: 400 }
                );
            }
        }

        await db.transaction(async (tx) => {
            // 1. Update recipe header
            await tx.update(recipes)
                .set({
                    name: validated.name,
                    description: validated.description || null,
                    baseYield: validated.baseYield.toFixed(2),
                    unit: validated.unit,
                    priceSelling: Math.round(validated.priceSelling * 100),
                    holdTimeMinutes: validated.holdTimeMinutes ?? null,
                    ...(validated.outputItemId !== undefined
                        ? { outputItemId: validated.outputItemId }
                        : {}),
                    updatedAt: new Date(),
                })
                .where(
                    and(
                        eq(recipes.id, resolvedParams.id),
                        eq(recipes.companyId, session.user.companyId)
                    )
                );

            // 2. Delete existing items
            await tx.delete(recipeItems)
                .where(eq(recipeItems.recipeId, resolvedParams.id));

            // 3. Insert new items
            if (validated.items.length > 0) {
                await tx.insert(recipeItems).values(
                    validated.items.map(item => ({
                        recipeId: resolvedParams.id,
                        itemId: item.itemId,
                        quantity: item.quantity.toFixed(4),
                        unit: item.unit,
                        isSubRecipe: item.isSubRecipe,
                    }))
                );
            }
        });

        // 4. Calculate cost AFTER the transaction commits (it writes with its own connection)
        await RecipeService.calculateRecipeCost(resolvedParams.id, 'LAST_COST');

        // 5. Inmutable version snapshot for audit & cost tracking (Módulo 1.2.2)
        await RecipeService.createRecipeVersion(
            resolvedParams.id,
            session.user.id,
            body.changeReason || "Actualización de ficha técnica"
        );

        // Fetch and return the updated recipe details
        const [updatedRecipe] = await db.select()
            .from(recipes)
            .where(eq(recipes.id, resolvedParams.id));

        const updatedItems = await db.select()
            .from(recipeItems)
            .where(eq(recipeItems.recipeId, resolvedParams.id));

        return NextResponse.json({
            ...updatedRecipe,
            items: updatedItems,
        });

    } catch (error) {
        console.error("PUT recipe error:", error);
        if (error instanceof z.ZodError) {
            return NextResponse.json({ error: "Invalid data", details: error.issues }, { status: 400 });
        }
        return NextResponse.json({ error: "Failed to update recipe" }, { status: 500 });
    }
}

export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session?.user?.id || !session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "delete")) {
            return NextResponse.json({ error: "No tienes permisos para eliminar recetas" }, { status: 403 });
        }

        const resolvedParams = await params;

        // Verify ownership
        const [recipe] = await db.select()
            .from(recipes)
            .where(
                and(
                    eq(recipes.id, resolvedParams.id),
                    eq(recipes.companyId, session.user.companyId)
                )
            );

        if (!recipe) {
            return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
        }

        await db.transaction(async (tx) => {
            // Delete items
            await tx.delete(recipeItems)
                .where(eq(recipeItems.recipeId, resolvedParams.id));
            // Delete recipe header
            await tx.delete(recipes)
                .where(eq(recipes.id, resolvedParams.id));
        });

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("DELETE recipe error:", error);
        return NextResponse.json({ error: "Failed to delete recipe" }, { status: 500 });
    }
}
