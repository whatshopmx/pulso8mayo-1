"use client";

import * as React from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { ShoppingCart, Package, RefreshCw, Loader2, AlertCircle, Building2, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, PageContainer, EmptyState } from "@/components/shared";
import { ParByDayDialog } from "@/components/inventory/par-by-day-dialog";
import { useBranch } from "@/lib/branch-context";
import { useSession } from "@/hooks/use-session";
import {
  formatPurchaseEquivalent,
  formatPurchasePackLabel,
  formatUnitLabel,
} from "@/lib/inventory/purchase-unit";

interface SuggestedItem {
  itemId: string;
  itemName: string;
  sku: string | null;
  unit?: string | null;
  purchaseUnit?: string | null;
  purchaseUnitFactor?: string | number | null;
  presentation?: string | null;
  currentStock: number;
  inTransitQty?: number;
  minLevel: number;
  maxLevel: number | null;
  leadTimeDays: number;
  avgDailyConsumption: number;
  reorderPoint: number;
  suggestedQty: number;
  supplierId?: string | null;
  supplierName?: string | null;
}

interface ConsolidatedItem {
  itemId: string;
  itemName: string;
  sku: string | null;
  unit?: string | null;
  purchaseUnit?: string | null;
  purchaseUnitFactor?: string | number | null;
  presentation?: string | null;
  totalSuggestedQty: number;
  supplierId: string | null;
  supplierName: string | null;
  unitCostCents: number;
  branches: Array<{ branchId: string; branchName: string; suggestedQty: number }>;
}

interface ConsolidatedData {
  operatingModel: {
    purchasingStructure: string;
    consolidatedEnabled: boolean;
    defaultCedisBranchId?: string | null;
    managerAuthLimitCents: number | null;
    doubleApprovalThresholdCents: number | null;
    emergencyPurchaseCapCents: number | null;
  };
  consolidatedByItem: ConsolidatedItem[];
}

export default function SuggestedOrdersPage() {
  const { branches, selectedBranchId } = useBranch();
  const { session } = useSession();
  const role = (session?.user?.role ?? "").toUpperCase();
  const isCorporate = role === "SUPER_ADMIN" || role === "OWNER" || role === "ADMIN";
  const isConsolidatedView = isCorporate && selectedBranchId == null;

  const [suggestions, setSuggestions] = React.useState<SuggestedItem[]>([]);
  const [targetDay, setTargetDay] = React.useState<string>("auto");
  const [resolvedTargetDay, setResolvedTargetDay] = React.useState<string | null>(null);
  const [consolidated, setConsolidated] = React.useState<ConsolidatedData | null>(null);
  const [consolidatedMode, setConsolidatedMode] = React.useState<"PER_BRANCH" | "CEDIS">("PER_BRANCH");
  const [cedisBranchId, setCedisBranchId] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [creating, setCreating] = React.useState(false);
  const [editingParItem, setEditingParItem] = React.useState<SuggestedItem | null>(null);
  const effectiveBranchId = selectedBranchId ?? session?.user?.branchId ?? null;

  const fetchSuggestions = React.useCallback(async () => {
    setLoading(true);
    setSelectedIds(new Set());
    try {
      if (isConsolidatedView) {
        const res = await fetch("/api/inventory/suggested-orders/consolidated");
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Error al cargar consolidado");
        setConsolidated(json.data ?? null);
        if (json?.data?.operatingModel?.defaultCedisBranchId) {
          setCedisBranchId((prev) => prev || json.data.operatingModel.defaultCedisBranchId);
        }
        setSuggestions([]);
      } else {
        const params = new URLSearchParams();
        if (selectedBranchId) params.set("branchId", selectedBranchId);
        if (targetDay !== "auto") params.set("targetDay", targetDay);
        const qs = params.toString();
        const url = qs ? `/api/inventory/suggested-orders?${qs}` : "/api/inventory/suggested-orders";
        const res = await fetch(url);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Error al cargar sugerencias");
        setSuggestions(data.suggestions || []);
        setResolvedTargetDay(data.targetDay ?? null);
        setConsolidated(null);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al cargar sugerencias");
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId, isConsolidatedView, targetDay]);

  React.useEffect(() => {
    fetchSuggestions();
  }, [fetchSuggestions]);

  const groupedSuggestions = React.useMemo(() => {
    const groups: Record<string, { supplierId: string | null; supplierName: string; items: SuggestedItem[] }> = {};
    suggestions.forEach(item => {
      const key = item.supplierId || item.supplierName || "Sin Proveedor";
      if (!groups[key]) {
        groups[key] = {
          supplierId: item.supplierId || null,
          supplierName: item.supplierName || "Sin Proveedor",
          items: [],
        };
      }
      groups[key].items.push(item);
    });
    return groups;
  }, [suggestions]);

  const consolidatedItems = React.useMemo(
    () => consolidated?.consolidatedByItem ?? [],
    [consolidated],
  );

  const toggleItem = (itemId: string) => {
    const next = new Set(selectedIds);
    if (next.has(itemId)) {
      next.delete(itemId);
    } else {
      next.add(itemId);
    }
    setSelectedIds(next);
  };

  const toggleAll = () => {
    const allIds = isConsolidatedView
      ? consolidatedItems.map(i => i.itemId)
      : suggestions.map(s => s.itemId);
    if (selectedIds.size === allIds.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(allIds));
    }
  };

  const toggleSupplierGroup = (groupItems: SuggestedItem[]) => {
    const next = new Set(selectedIds);
    const itemIds = groupItems.map(i => i.itemId);
    const allSelected = itemIds.every(id => next.has(id));

    if (allSelected) {
      itemIds.forEach(id => next.delete(id));
    } else {
      itemIds.forEach(id => next.add(id));
    }
    setSelectedIds(next);
  };

  const createPurchaseOrders = async () => {
    if (selectedIds.size === 0) {
      toast.error("Selecciona al menos un item");
      return;
    }

    if (isConsolidatedView && consolidatedMode === "CEDIS" && !cedisBranchId) {
      toast.error("Selecciona la sucursal CEDIS/Comisariato destino");
      return;
    }

    setCreating(true);
    try {
      if (isConsolidatedView) {
        const items = consolidatedItems
          .filter(i => selectedIds.has(i.itemId))
          .flatMap(i =>
            i.branches.map(b => ({
              itemId: i.itemId,
              branchId: b.branchId,
              suggestedQty: b.suggestedQty,
            })),
          );

        const res = await fetch("/api/inventory/suggested-orders/consolidated", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: consolidatedMode,
            ...(consolidatedMode === "CEDIS" ? { cedisBranchId } : {}),
            items,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Error al crear órdenes consolidadas");
        const ordersCount = json?.data?.ordersCount ?? 0;
        const transfersCount = json?.data?.transfersCount ?? 0;
        toast.success(
          transfersCount > 0
            ? `${ordersCount} OC(s) en CEDIS y ${transfersCount} borrador(es) de transferencia creados`
            : `${ordersCount} orden(es) de compra generadas en lote por sucursal`,
        );
      } else {
        const items = suggestions
          .filter(s => selectedIds.has(s.itemId))
          .map(s => ({ itemId: s.itemId, suggestedQty: s.suggestedQty }));

        const res = await fetch("/api/inventory/suggested-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items, branchId: selectedBranchId ?? undefined }),
        });

        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.error || "Error al crear órdenes");
        }

        toast.success(
          data.count === 1
            ? "1 orden de compra consolidada creada"
            : `${data.count} órdenes de compra creadas (1 consolidada por proveedor)`
        );
      }
      setSelectedIds(new Set());
      fetchSuggestions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al crear órdenes");
    } finally {
      setCreating(false);
    }
  };

  const activeCount = isConsolidatedView ? consolidatedItems.length : suggestions.length;
  const canGenerateConsolidated =
    !isConsolidatedView || Boolean(consolidated?.operatingModel?.consolidatedEnabled);

  return (
    <PageContainer>
      <PageHeader
        title={isConsolidatedView ? "Compras Sugeridas Consolidadas" : "Órdenes Sugeridas (PAR)"}
        description={
          isConsolidatedView
            ? "Resumen multi-sucursal descontando OCs abiertas y transferencias en tránsito"
            : "Artículos que necesitan reorden según nivel mínimo, consumo, tránsito y lead time"
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          {!isConsolidatedView && (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>PAR día:</span>
              <select
                aria-label="Día objetivo de PAR Level"
                value={targetDay}
                onChange={(e) => setTargetDay(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
              >
                <option value="auto">
                  Mañana{resolvedTargetDay ? ` (${resolvedTargetDay.toUpperCase()})` : ""}
                </option>
                <option value="mon">Lunes</option>
                <option value="tue">Martes</option>
                <option value="wed">Miércoles</option>
                <option value="thu">Jueves</option>
                <option value="fri">Viernes</option>
                <option value="sat">Sábado</option>
                <option value="sun">Domingo</option>
              </select>
            </label>
          )}
          <Button variant="outline" onClick={fetchSuggestions} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? "animate-spin" : ""}`} />
            Recalcular
          </Button>
          <Button
            onClick={createPurchaseOrders}
            disabled={creating || selectedIds.size === 0 || !canGenerateConsolidated}
          >
            {creating ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <ShoppingCart className="h-4 w-4 mr-2" />
            )}
            {isConsolidatedView
              ? consolidatedMode === "CEDIS"
                ? `Crear OC CEDIS (${selectedIds.size})`
                : `Crear OCs en lote (${selectedIds.size})`
              : `Crear PO (${selectedIds.size})`}
          </Button>
        </div>
      </PageHeader>

      {isConsolidatedView && consolidated?.operatingModel && (
        <Card className="mb-4">
          <CardContent className="pt-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-sm">
              <Building2 className="h-4 w-4 text-primary" />
              <span className="font-medium">Estructura de compras:</span>
              <Badge variant="secondary">{consolidated.operatingModel.purchasingStructure}</Badge>
              {!consolidated.operatingModel.consolidatedEnabled && (
                <span className="text-xs text-muted-foreground">
                  Modo POR_SUCURSAL activo: selecciona una sucursal específica en el selector superior para generar OCs.
                </span>
              )}
            </div>
            {consolidated.operatingModel.consolidatedEnabled && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Modo de generación consolidada"
                  value={consolidatedMode}
                  onChange={e => setConsolidatedMode(e.target.value as "PER_BRANCH" | "CEDIS")}
                  className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                >
                  <option value="PER_BRANCH">Lote: 1 OC por proveedor/sucursal</option>
                  <option value="CEDIS">CEDIS: 1 OC consolidada + transferencias</option>
                </select>
                {consolidatedMode === "CEDIS" && (
                  <select
                    aria-label="Sucursal CEDIS destino"
                    value={cedisBranchId}
                    onChange={e => setCedisBranchId(e.target.value)}
                    className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                  >
                    <option value="">Seleccionar sucursal CEDIS</option>
                    {branches.map(b => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <Package className="h-5 w-5" />
              {isConsolidatedView ? "Necesidades consolidadas de la cadena" : "Artículos por reordenar"}
            </CardTitle>
            <CardDescription>
              Basado en niveles PAR, stock disponible e inventario ya en tránsito
            </CardDescription>
          </div>
          {!loading && activeCount > 0 && (
            <div className="flex items-center gap-2 px-3 py-1.5 border rounded-md bg-muted/30">
              <Checkbox
                id="select-all-suggestions"
                checked={selectedIds.size === activeCount && activeCount > 0}
                onCheckedChange={toggleAll}
              />
              <label htmlFor="select-all-suggestions" className="text-xs font-medium cursor-pointer select-none">
                Seleccionar todo ({activeCount})
              </label>
            </div>
          )}
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : activeCount === 0 ? (
            <EmptyState
              icon={AlertCircle}
              title="Sin sugerencias"
              description="No hay artículos que necesiten reorden en este momento"
            />
          ) : isConsolidatedView ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10"></TableHead>
                  <TableHead>Artículo</TableHead>
                  <TableHead>Unidad</TableHead>
                  <TableHead>Proveedor</TableHead>
                  <TableHead>Desglose por sucursal</TableHead>
                  <TableHead className="text-right font-bold">Total sugerido</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {consolidatedItems.map(item => {
                  const unitLabel = formatUnitLabel(item.unit);
                  const packLabel = formatPurchasePackLabel(item);
                  const purchaseEq = formatPurchaseEquivalent(item.totalSuggestedQty, item);
                  return (
                  <TableRow key={item.itemId}>
                    <TableCell>
                      <Checkbox
                        checked={selectedIds.has(item.itemId)}
                        onCheckedChange={() => toggleItem(item.itemId)}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-sm">{item.itemName}</div>
                      {item.sku && <div className="text-xs text-muted-foreground">{item.sku}</div>}
                      {(packLabel || item.presentation) && (
                        <div className="text-xs text-muted-foreground">
                          {packLabel ? `Compra: ${packLabel}` : null}
                          {packLabel && item.presentation ? " · " : null}
                          {item.presentation}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs font-mono">
                        {unitLabel}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm">{item.supplierName || "Sin proveedor"}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {item.branches.map(b => (
                          <Badge key={b.branchId} variant="outline" className="text-xs">
                            {b.branchName}: {b.suggestedQty} {unitLabel}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-bold text-base">
                      <div>
                        {item.totalSuggestedQty}{" "}
                        <span className="text-xs font-normal text-muted-foreground">{unitLabel}</span>
                      </div>
                      {purchaseEq && (
                        <div className="text-xs font-normal text-muted-foreground">≈ {purchaseEq}</div>
                      )}
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="space-y-8">
              {Object.entries(groupedSuggestions).map(([key, group]) => {
                const groupItems = group.items;
                const supplierName = group.supplierName;
                const groupItemIds = groupItems.map(i => i.itemId);
                const allGroupSelected = groupItemIds.every(id => selectedIds.has(id));
                const someGroupSelected = groupItemIds.some(id => selectedIds.has(id)) && !allGroupSelected;

                return (
                  <div key={key} className="border border-border rounded-md overflow-hidden bg-card text-card-foreground">
                    {/* Supplier Group Header */}
                    <div className="flex items-center justify-between px-4 py-2.5 bg-muted/40 border-b">
                      <div className="flex items-center gap-3">
                        <Checkbox
                          checked={allGroupSelected ? true : someGroupSelected ? "indeterminate" : false}
                          onCheckedChange={() => toggleSupplierGroup(groupItems)}
                        />
                        <span className="font-semibold text-sm">{supplierName}</span>
                        <Badge variant="outline" className="text-xs bg-background/50">
                          {groupItems.length} {groupItems.length === 1 ? "artículo" : "artículos"}
                        </Badge>
                      </div>
                    </div>

                    {/* Supplier Items Table */}
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10"></TableHead>
                          <TableHead>Artículo</TableHead>
                          <TableHead>Unidad</TableHead>
                          <TableHead className="text-right">Stock Actual</TableHead>
                          <TableHead className="text-right">En Tránsito</TableHead>
                          <TableHead className="text-right">Min</TableHead>
                          <TableHead className="text-right">Max</TableHead>
                          <TableHead className="text-right">Consumo Prom.</TableHead>
                          <TableHead className="text-right">Lead Time</TableHead>
                          <TableHead className="text-right">Punto Reorden</TableHead>
                          <TableHead className="text-right font-bold">Sugerido</TableHead>
                          {effectiveBranchId && <TableHead className="w-12 text-right">PAR</TableHead>}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {groupItems.map((item) => {
                          const unitLabel = formatUnitLabel(item.unit);
                          const packLabel = formatPurchasePackLabel(item);
                          const purchaseEq = formatPurchaseEquivalent(item.suggestedQty, item);
                          return (
                          <TableRow key={item.itemId}>
                            <TableCell>
                              <Checkbox
                                checked={selectedIds.has(item.itemId)}
                                onCheckedChange={() => toggleItem(item.itemId)}
                              />
                            </TableCell>
                            <TableCell>
                              <div className="font-medium text-sm">{item.itemName}</div>
                              {item.sku && (
                                <div className="text-xs text-muted-foreground">{item.sku}</div>
                              )}
                              {(packLabel || item.presentation) && (
                                <div className="text-xs text-muted-foreground">
                                  {packLabel ? `Compra: ${packLabel}` : null}
                                  {packLabel && item.presentation ? " · " : null}
                                  {item.presentation}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs font-mono">
                                {unitLabel}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">
                              <Badge variant={item.currentStock <= item.minLevel ? "destructive" : "secondary"}>
                                {item.currentStock} {unitLabel}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right text-sm">{item.inTransitQty ?? 0}</TableCell>
                            <TableCell className="text-right text-sm">{item.minLevel}</TableCell>
                            <TableCell className="text-right text-sm">{item.maxLevel ?? "—"}</TableCell>
                            <TableCell className="text-right text-sm">{item.avgDailyConsumption}</TableCell>
                            <TableCell className="text-right text-sm">{item.leadTimeDays}d</TableCell>
                            <TableCell className="text-right text-sm">{item.reorderPoint}</TableCell>
                            <TableCell className="text-right font-bold text-base">
                              <div>
                                {item.suggestedQty}{" "}
                                <span className="text-xs font-normal text-muted-foreground">{unitLabel}</span>
                              </div>
                              {purchaseEq && (
                                <div className="text-xs font-normal text-muted-foreground">≈ {purchaseEq}</div>
                              )}
                            </TableCell>
                            {effectiveBranchId && (
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  title="Configurar PAR por día"
                                  aria-label={`Configurar PAR por día para ${item.itemName}`}
                                  onClick={() => setEditingParItem(item)}
                                >
                                  <SlidersHorizontal className="h-4 w-4" />
                                </Button>
                              </TableCell>
                            )}
                          </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {effectiveBranchId && (
        <ParByDayDialog
          open={editingParItem !== null}
          onOpenChange={(open) => {
            if (!open) setEditingParItem(null);
          }}
          branchId={effectiveBranchId}
          item={editingParItem}
          onSaved={fetchSuggestions}
        />
      )}
    </PageContainer>
  );
}
