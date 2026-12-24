import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, recipes, recipeItems } from "@/lib/db/schema";
import { RecipeService } from "@/lib/services/recipe-service";
import { updateRecipeSchema } from "@/lib/validators/recipes";
import { eq, and, inArray } from "drizzle-orm";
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
        const detail = await withCompanyContext(
            { companyId: session.user.companyId, actorId: session.user.id },
            async (tx) => {
                const [recipe] = await tx.select()
                    .from(recipes)
                    .where(
                        and(
                            eq(recipes.id, resolvedParams.id),
                            eq(recipes.companyId, session.user.companyId!)
                        )
                    );
                if (!recipe) return null;

                const items = await tx.select()
                    .from(recipeItems)
                    .where(eq(recipeItems.recipeId, resolvedParams.id));

                return { ...recipe, items };
            }
        );

        if (!detail) {
            return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
        }

        return NextResponse.json(detail);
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
        const [existingRecipe] = await withCompanyContext(
            { companyId: session.user.companyId, actorId: session.user.id },
            (tx) => tx.select({ id: recipes.id })
                .from(recipes)
                .where(and(eq(recipes.id, resolvedParams.id), eq(recipes.companyId, session.user.companyId!)))
                .limit(1)
        );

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

        const updateOutcome = await withCompanyContext(
            { companyId: session.user.companyId, actorId: session.user.id },
            async (tx) => {
                if (validated.outputItemId) {
                    const [outItem] = await tx
                        .select({ id: inventoryItems.id })
                        .from(inventoryItems)
                        .where(
                            and(
                                eq(inventoryItems.id, validated.outputItemId),
                                eq(inventoryItems.companyId, session.user.companyId!),
                            )
                        )
                        .limit(1);
                    if (!outItem) {
                        return { kind: "invalid_output" as const };
                    }
                }

                const ingredientIds = Array.from(
                    new Set(validated.items.filter(i => !i.isSubRecipe).map(i => i.itemId))
                );
                if (ingredientIds.length > 0) {
                    const ownedIngredients = await tx
                        .select({ id: inventoryItems.id })
                        .from(inventoryItems)
                        .where(
                            and(
                                inArray(inventoryItems.id, ingredientIds),
                                eq(inventoryItems.companyId, session.user.companyId!),
                            )
                        );
                    if (ownedIngredients.length !== ingredientIds.length) {
                        return { kind: "invalid_item" as const };
                    }
                }

                const subRecipeIds = Array.from(
                    new Set(validated.items.filter(i => i.isSubRecipe).map(i => i.itemId))
                );
                if (subRecipeIds.length > 0) {
                    const ownedSubRecipes = await tx
                        .select({ id: recipes.id })
                        .from(recipes)
                        .where(
                            and(
                                inArray(recipes.id, subRecipeIds),
                                eq(recipes.companyId, session.user.companyId!),
                            )
                        );
                    if (ownedSubRecipes.length !== subRecipeIds.length) {
                        return { kind: "invalid_item" as const };
                    }
                }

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
                            eq(recipes.companyId, session.user.companyId!)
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

                return { kind: "ok" as const };
            }
        );

        if (updateOutcome.kind === "invalid_output") {
            return NextResponse.json(
                { error: "El insumo de salida (outputItemId) no pertenece a esta empresa" },
                { status: 400 }
            );
        }
        if (updateOutcome.kind === "invalid_item") {
            return NextResponse.json(
                { error: "Uno o más insumos o subrecetas no pertenecen a esta empresa" },
                { status: 400 }
            );
        }

        // 4. Calculate cost AFTER the transaction commits
        await RecipeService.calculateRecipeCost(resolvedParams.id, 'LAST_COST');

        // 5. Inmutable version snapshot for audit & cost tracking (Módulo 1.2.2)
        await RecipeService.createRecipeVersion(
            resolvedParams.id,
            session.user.id,
            body.changeReason || "Actualización de ficha técnica"
        );

        // Fetch and return the updated recipe details
        const result = await withCompanyContext(
            { companyId: session.user.companyId, actorId: session.user.id },
            async (tx) => {
                const [updatedRecipe] = await tx.select()
                    .from(recipes)
                    .where(eq(recipes.id, resolvedParams.id));

                const updatedItems = await tx.select()
                    .from(recipeItems)
                    .where(eq(recipeItems.recipeId, resolvedParams.id));

                return { ...updatedRecipe, items: updatedItems };
            }
        );

        return NextResponse.json(result);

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

        const deleted = await withCompanyContext(
            { companyId: session.user.companyId, actorId: session.user.id },
            async (tx) => {
                const [recipe] = await tx.select()
                    .from(recipes)
                    .where(
                        and(
                            eq(recipes.id, resolvedParams.id),
                            eq(recipes.companyId, session.user.companyId!)
                        )
                    );

                if (!recipe) return false;

                await tx.delete(recipeItems)
                    .where(eq(recipeItems.recipeId, resolvedParams.id));
                await tx.delete(recipes)
                    .where(and(eq(recipes.id, resolvedParams.id), eq(recipes.companyId, session.user.companyId!)));
                return true;
            }
        );

        if (!deleted) {
            return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("DELETE recipe error:", error);
        return NextResponse.json({ error: "Failed to delete recipe" }, { status: 500 });
    }
}
