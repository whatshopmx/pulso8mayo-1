import { getSession } from "@/lib/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { resolveBranchScope } from "@/lib/branch-scope";
import { BRANCH_COOKIE_NAME } from "@/lib/branch-cookies";
import { withCompanyContext } from "@/lib/db/tenant-context";
import {
    branches,
    inventoryBatches,
    inventoryItems,
    inventoryMovements,
    inventoryPriceHistory,
    storageLocations,
    users,
} from "@/lib/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Role } from "@/lib/permissions";
import { StockManager } from "@/components/inventory/stock-manager";
import { UnitConversionManager } from "@/components/inventory/unit-conversion-manager";
import { ItemSuppliersManager } from "@/components/inventory/item-suppliers-manager";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ChevronLeft, Package } from "lucide-react";
import Link from "next/link";
import { Metadata } from "next";
import { PageHeader, PageContainer } from "@/components/shared";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Props {
    params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
    title: "Detalle de Producto | Pulso",
};

function ProductNotFoundView() {
    return (
        <PageContainer>
            <Card>
                <CardContent className="p-8 text-center space-y-4">
                    <Package className="h-10 w-10 text-muted-foreground mx-auto" />
                    <div>
                        <h2 className="text-xl font-semibold">Producto no encontrado</h2>
                        <p className="text-sm text-muted-foreground mt-1">
                            El producto solicitado no existe o no pertenece a tu empresa.
                        </p>
                    </div>
                    <Button asChild variant="outline">
                        <Link href="/dashboard/inventory/products">Volver al catálogo</Link>
                    </Button>
                </CardContent>
            </Card>
        </PageContainer>
    );
}

function SelectBranchView() {
    return (
        <PageContainer>
            <Card>
                <CardContent className="p-8 text-center space-y-3">
                    <h2 className="text-xl font-semibold">Selecciona una Sucursal</h2>
                    <p className="text-sm text-muted-foreground">
                        Necesitas seleccionar una sucursal en el encabezado para ver el detalle de stock por sucursal.
                    </p>
                    <Button asChild variant="outline">
                        <Link href="/dashboard/inventory">Volver al inventario</Link>
                    </Button>
                </CardContent>
            </Card>
        </PageContainer>
    );
}

export default async function ProductDetailPage({ params }: Props) {
    const { id } = await params;
    const session = await getSession();

    if (!session?.user) {
        redirect("/sign-in");
    }

    const companyId = session.user.companyId;
    if (!companyId) {
        redirect("/onboarding");
    }

    if (!UUID_RE.test(id)) {
        return <ProductNotFoundView />;
    }

    // Alcance del header (cookie), con fijado de GERENTE/SUPERVISOR desde la
    // sesión y validación de UUID para no pasar centinelas como "all" a Postgres.
    const cookieStore = await cookies();
    const rawRequestedBranch = cookieStore.get(BRANCH_COOKIE_NAME)?.value ?? null;
    const requestedBranchId = rawRequestedBranch && UUID_RE.test(rawRequestedBranch) ? rawRequestedBranch : null;
    const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
    const scope = resolveBranchScope(role, session.user.branchId, requestedBranchId);

    if (scope.kind !== "BRANCH" || !UUID_RE.test(scope.branchId)) {
        return <SelectBranchView />;
    }

    const branchId = scope.branchId;

    const data = await withCompanyContext(
        { companyId, branchId, actorId: session.user.id },
        async (tx) => {
            const [branchRow] = await tx
                .select({ id: branches.id })
                .from(branches)
                .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)))
                .limit(1);

            if (!branchRow) {
                return { kind: "INVALID_BRANCH" as const };
            }

            const [item] = await tx
                .select()
                .from(inventoryItems)
                .where(and(eq(inventoryItems.id, id), eq(inventoryItems.companyId, companyId)))
                .limit(1);

            if (!item) {
                return { kind: "NOT_FOUND" as const };
            }

            const [batchRows, stockRows, movements, priceHistory] = await Promise.all([
                tx
                    .select({
                        batch: inventoryBatches,
                        storageLocationName: storageLocations.name,
                    })
                    .from(inventoryBatches)
                    .leftJoin(storageLocations, eq(inventoryBatches.storageLocationId, storageLocations.id))
                    .where(
                        and(
                            eq(inventoryBatches.itemId, id),
                            eq(inventoryBatches.branchId, branchId),
                        ),
                    )
                    .orderBy(desc(inventoryBatches.expirationDate)),
                tx
                    .select({
                        total: sql<number>`sum(${inventoryBatches.currentQuantity})`,
                    })
                    .from(inventoryBatches)
                    .where(
                        and(
                            eq(inventoryBatches.itemId, id),
                            eq(inventoryBatches.branchId, branchId),
                            eq(inventoryBatches.status, "AVAILABLE"),
                        ),
                    ),
                tx
                    .select()
                    .from(inventoryMovements)
                    .where(
                        and(
                            eq(inventoryMovements.itemId, id),
                            eq(inventoryMovements.branchId, branchId),
                        ),
                    )
                    .orderBy(desc(inventoryMovements.timestamp)),
                tx
                    .select({
                        id: inventoryPriceHistory.id,
                        previousCost: inventoryPriceHistory.previousCost,
                        newCost: inventoryPriceHistory.newCost,
                        changedAt: inventoryPriceHistory.changedAt,
                        changedByName: users.name,
                    })
                    .from(inventoryPriceHistory)
                    .leftJoin(users, eq(inventoryPriceHistory.changedBy, users.id))
                    .where(eq(inventoryPriceHistory.itemId, id))
                    .orderBy(desc(inventoryPriceHistory.changedAt)),
            ]);

            const batches = batchRows.map((row) => ({
                ...row.batch,
                storageLocationName: row.storageLocationName ?? null,
            }));

            return {
                kind: "OK" as const,
                item,
                batches,
                stock: Number(stockRows[0]?.total || 0),
                movements,
                priceHistory,
            };
        },
    );

    if (data.kind === "INVALID_BRANCH") {
        return <SelectBranchView />;
    }

    if (data.kind === "NOT_FOUND") {
        return <ProductNotFoundView />;
    }

    const { item, batches, stock, movements, priceHistory } = data;

    const STORAGE_TYPE_LABELS: Record<string, string> = {
        DRY: "Seco",
        REFRIGERATED: "Refrigerado",
        FROZEN: "Congelado",
    };

    return (
        <PageContainer>
            <PageHeader
                title={item.name}
                description={`${item.category ?? "General"} ${item.brand ? `• Marca: ${item.brand} ` : ""}${item.presentation ? `• ${item.presentation} ` : ""}• Unidad: ${item.unit}${item.storageArea ? ` • Ubicación: ${item.storageArea}` : ""}${item.storageType ? ` • ${STORAGE_TYPE_LABELS[item.storageType] ?? item.storageType}` : ""}${item.lastCost ? ` • Costo Actual: $${(item.lastCost / 100).toFixed(2)}` : ""}`}
                actions={
                    <div className="flex items-center gap-2">
                        <Link href="/dashboard/inventory">
                            <Button variant="ghost" size="icon" aria-label="Volver al inventario">
                                <ChevronLeft className="w-5 h-5" />
                            </Button>
                        </Link>
                        <Link href={`/dashboard/inventory/${id}/edit`}>
                            <Button variant="outline">Editar Producto</Button>
                        </Link>
                    </div>
                }
            />
            {item.photoUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={item.photoUrl} alt={item.name} className="h-20 w-20 rounded-lg object-cover border shrink-0" />
            )}

            <Tabs defaultValue="stock" className="mt-6">
                <TabsList>
                    <TabsTrigger value="stock">Stock y Movimientos</TabsTrigger>
                    <TabsTrigger value="conversions">Conversiones de Unidad</TabsTrigger>
                    <TabsTrigger value="suppliers">Proveedores</TabsTrigger>
                </TabsList>
                <TabsContent value="stock">
                    <StockManager
                        branchId={branchId}
                        item={item}
                        batches={batches}
                        movements={movements}
                        totalStock={stock}
                        priceHistory={priceHistory}
                    />
                </TabsContent>
                <TabsContent value="conversions">
                    <UnitConversionManager />
                </TabsContent>
                <TabsContent value="suppliers">
                    <ItemSuppliersManager itemId={id} />
                </TabsContent>
            </Tabs>
        </PageContainer>
    );
}
