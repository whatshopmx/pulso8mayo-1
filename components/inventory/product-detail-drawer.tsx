"use client";

import { useCallback, useEffect, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Package, Calendar, Tag, Clock, ShieldAlert, RefreshCw, ShoppingCart, Trash2, Pencil, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import Link from "next/link";
import { toDisplayDate } from "@/lib/business-date";

interface Batch {
  id: string;
  lotNumber: string | null;
  currentQuantity: number;
  expirationDate: string | null;
  unitCost: number | null;
  receivedAt: string | null;
  storageLocationName?: string | null;
}

const STORAGE_TYPE_LABELS: Record<string, string> = {
  DRY: "Seco",
  REFRIGERATED: "Refrigerado (0–4°C)",
  FROZEN: "Congelado (≤ -18°C)",
};

interface ProductDetails {
  id: string;
  name: string;
  sku: string | null;
  category: string | null;
  unit: string;
  minLevel: number | null;
  maxLevel: number | null;
  lastCost: number | null;
  storageArea: string | null;
  storageType?: "DRY" | "REFRIGERATED" | "FROZEN" | null;
  storageRequirements: string | null;
  allergenInfo: string | null;
  typicalShelfLifeDays: number | null;
  totalStock: number;
  brand: string | null;
  presentation: string | null;
  standardCost: number | null;
}

interface ProductDetailDrawerProps {
  productId: string | null;
  branchId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ProductDetailDrawer({ productId, branchId, open, onOpenChange }: ProductDetailDrawerProps) {
  const [product, setProduct] = useState<ProductDetails | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const fetchData = useCallback(async () => {
    if (!productId) return;
    setLoading(true);
    setError(false);
    try {
      const prodRes = await fetch(`/api/inventory/products/${productId}`);
      if (!prodRes.ok) throw new Error("Error al cargar producto");
      const prodData = await prodRes.json();
      setProduct(prodData);

      if (branchId) {
        const batchRes = await fetch(`/api/inventory/batches?itemId=${productId}&branchId=${branchId}`);
        if (batchRes.ok) {
          const batchData = await batchRes.json();
          setBatches(batchData.batches || []);
        }
      }
    } catch (err) {
      console.error("Error loading product detail in drawer:", err);
      setProduct(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [productId, branchId]);

  useEffect(() => {
    if (!open || !productId) return;
    fetchData();
  }, [productId, branchId, open, fetchData]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-lg w-full flex flex-col gap-6 overflow-y-auto bg-background p-6">
        <SheetHeader className={loading || !product ? "sr-only" : "p-0"}>
          {loading ? (
            <>
              <SheetTitle>Cargando detalles...</SheetTitle>
              <SheetDescription>Cargando información del producto</SheetDescription>
            </>
          ) : product ? (
            <>
              <div className="flex items-center gap-2">
                <Badge variant={product.totalStock < (product.minLevel || 0) ? "destructive" : "secondary"}>
                  {product.totalStock < (product.minLevel || 0) ? "Bajo Stock" : "Stock OK"}
                </Badge>
                {product.category && (
                  <Badge variant="outline" className="capitalize">
                    {product.category}
                  </Badge>
                )}
              </div>
              <SheetTitle className="text-xl mt-2">{product.name}</SheetTitle>
              <SheetDescription className="font-mono text-xs">
                SKU: {product.sku || "N/A"}
              </SheetDescription>
            </>
          ) : (
            <>
              <SheetTitle>Error</SheetTitle>
              <SheetDescription>No se pudo cargar el producto</SheetDescription>
            </>
          )}
        </SheetHeader>

        {loading ? (
          <div className="space-y-6" aria-busy="true" aria-label="Cargando producto">
            <div className="space-y-3">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-7 w-3/4" />
              <Skeleton className="h-4 w-32" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
            <div className="space-y-3">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-24 w-full" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-14 w-full" />
            </div>
          </div>
        ) : product ? (
          <>
            <div className="grid grid-cols-3 gap-4 bg-muted/20 p-4 rounded-lg border">
              <div>
                <span className="text-xs text-muted-foreground block">Stock Actual</span>
                <span className="text-2xl font-bold font-mono">
                  {product.totalStock} {product.unit}
                </span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Último Costo</span>
                <span className="text-2xl font-bold font-mono">
                  ${product.lastCost ? (product.lastCost / 100).toFixed(2) : "0.00"}
                </span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Costo Estándar</span>
                <span className="text-2xl font-bold font-mono">
                  ${product.standardCost ? (product.standardCost / 100).toFixed(2) : "0.00"}
                </span>
              </div>
            </div>

            <div className="space-y-4">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                <Tag className="h-4 w-4 text-muted-foreground" /> Especificaciones del Producto
              </h4>
              <dl className="grid grid-cols-2 gap-y-3 gap-x-4 text-sm">
                <div>
                  <dt className="text-muted-foreground text-xs">Stock Mínimo</dt>
                  <dd className="font-medium font-mono">{product.minLevel || 0} {product.unit}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Stock Máximo</dt>
                  <dd className="font-medium font-mono">{product.maxLevel || "N/A"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Marca</dt>
                  <dd className="font-medium">{product.brand || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Presentación</dt>
                  <dd className="font-medium truncate" title={product.presentation || "—"}>
                    {product.presentation || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Ubicación de Almacenamiento</dt>
                  <dd className="font-medium truncate" title={product.storageArea || "Sin asignar"}>
                    {product.storageArea || "Sin asignar"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Tipo de Almacenamiento</dt>
                  <dd className="font-medium">
                    {product.storageType ? (STORAGE_TYPE_LABELS[product.storageType] ?? product.storageType) : "Sin clasificar"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Vida Útil</dt>
                  <dd className="font-medium">{product.typicalShelfLifeDays ? `${product.typicalShelfLifeDays} días` : "N/A"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Conservación</dt>
                  <dd className="font-medium truncate" title={product.storageRequirements || "N/A"}>
                    {product.storageRequirements || "N/A"}
                  </dd>
                </div>
              </dl>
              {product.allergenInfo && (
                <div className="flex gap-2 p-3 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <span className="font-semibold block mb-0.5">Alérgenos</span>
                    {product.allergenInfo}
                  </div>
                </div>
              )}
            </div>

            <Separator />

            <div className="space-y-4 flex-1">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" /> Control de Lotes (FIFO)
              </h4>
              {batches.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">
                  No hay lotes disponibles en esta sucursal.
                </p>
              ) : (
                <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                  {batches.map((batch) => {
                    const isExpiring = batch.expirationDate 
                      ? Math.ceil((new Date(batch.expirationDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24)) < 7 
                      : false;
                    return (
                      <div key={batch.id} className="flex justify-between items-center p-3 rounded-lg border bg-card text-xs font-mono">
                        <div>
                          <div className="font-semibold text-foreground flex items-center gap-1.5">
                            <Package className="h-3 w-3 text-muted-foreground" />
                            {batch.lotNumber || "Sin lote"}
                          </div>
                          {batch.storageLocationName && (
                            <div className="text-xs mt-0.5 flex items-center gap-1 text-muted-foreground font-sans">
                              <MapPin className="h-2.5 w-2.5" />
                              {batch.storageLocationName}
                            </div>
                          )}
                          {batch.expirationDate && (
                            <div className={`text-xs mt-0.5 flex items-center gap-1 ${isExpiring ? "text-red-500 font-semibold" : "text-muted-foreground"}`}>
                              <Clock className="h-2.5 w-2.5" />
                              Expira: {toDisplayDate(batch.expirationDate).toLocaleDateString("es-MX", { day: "2-digit", month: "2-digit", year: "numeric" })}
                            </div>
                          )}
                        </div>
                        <div className="text-right">
                          <span className="font-bold text-foreground">{batch.currentQuantity} {product.unit}</span>
                          {batch.unitCost && (
                            <div className="text-xs text-muted-foreground mt-0.5">
                              Costo: ${(batch.unitCost / 100).toFixed(2)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <Separator />

            <div className="flex gap-2 pb-2">
              <Button
                asChild
                variant="outline"
                size="icon"
                className="min-h-[44px] min-w-[44px] shrink-0"
                aria-label="Editar producto"
                title="Editar producto"
              >
                <Link href={`/dashboard/inventory/${product.id}/edit`}>
                  <Pencil className="h-4 w-4" />
                </Link>
              </Button>
              <Button asChild className="flex-1 min-h-[44px] gap-2">
                <Link href={`/dashboard/inventory/purchase-orders?new=1&item=${product.id}`}>
                  <ShoppingCart className="h-4 w-4" />
                  Crear OC
                </Link>
              </Button>
              <Button asChild variant="outline" className="flex-1 min-h-[44px] gap-2">
                <Link href={`/dashboard/inventory/waste?item=${product.id}`}>
                  <Trash2 className="h-4 w-4" />
                  Registrar merma
                </Link>
              </Button>
            </div>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
            <Package className="h-10 w-10 text-muted-foreground/50" />
            <p className="text-muted-foreground">
              No se pudo cargar la información del producto.
            </p>
            <Button variant="outline" onClick={fetchData} className="gap-2 min-h-[44px]">
              <RefreshCw className="h-4 w-4" />
              Reintentar
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
