import { ProductForm } from "@/components/inventory/product-form";
import { getSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, suppliers as suppliersTable } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { PageContainer } from "@/components/shared";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Package } from "lucide-react";
import Link from "next/link";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Props {
    params: Promise<{ id: string }>;
}

export default async function EditProductPage({ params }: Props) {
    const { id } = await params;
    const session = await getSession();

    if (!session?.user?.companyId) {
        redirect("/sign-in");
    }

    const companyId = session.user.companyId;

    if (!UUID_RE.test(id)) {
        return (
            <PageContainer>
                <Card>
                    <CardContent className="p-8 text-center space-y-4">
                        <Package className="h-10 w-10 text-muted-foreground mx-auto" />
                        <h2 className="text-xl font-semibold">Producto no encontrado</h2>
                        <Button asChild variant="outline">
                            <Link href="/dashboard/inventory/products">Volver al catálogo</Link>
                        </Button>
                    </CardContent>
                </Card>
            </PageContainer>
        );
    }

    const { item, suppliers } = await withCompanyContext(
        { companyId, actorId: session.user.id },
        async (tx) => {
            const [itemRow] = await tx
                .select()
                .from(inventoryItems)
                .where(and(eq(inventoryItems.id, id), eq(inventoryItems.companyId, companyId)))
                .limit(1);

            if (!itemRow) {
                return { item: null, suppliers: [] };
            }

            const supplierRows = await tx
                .select({ id: suppliersTable.id, name: suppliersTable.name })
                .from(suppliersTable)
                .where(
                    and(
                        eq(suppliersTable.companyId, companyId),
                        eq(suppliersTable.active, true),
                    ),
                );

            return { item: itemRow, suppliers: supplierRows };
        },
    );

    if (!item) {
        return (
            <PageContainer>
                <Card>
                    <CardContent className="p-8 text-center space-y-4">
                        <Package className="h-10 w-10 text-muted-foreground mx-auto" />
                        <h2 className="text-xl font-semibold">Producto no encontrado</h2>
                        <Button asChild variant="outline">
                            <Link href="/dashboard/inventory/products">Volver al catálogo</Link>
                        </Button>
                    </CardContent>
                </Card>
            </PageContainer>
        );
    }

    return (
        <div className="max-w-7xl mx-auto p-6">
            <ProductForm suppliers={suppliers} initialData={item} />
        </div>
    );
}
