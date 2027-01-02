"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertCircle,
  Loader2,
  Package,
  CookingPot,
  RefreshCw,
  Trash2,
  ArrowRightLeft,
  Calendar,
} from "lucide-react";
import type { BatchStatus, InventoryBatch } from "@/hooks/queries/use-lots";
import { BatchLabelsButton } from "@/components/inventory/batch-labels-button";
import { toDisplayDate } from "@/lib/business-date";

const STATUS_LABELS: Record<BatchStatus, string> = {
  AVAILABLE: "Disponible",
  RESERVED: "Reservado",
  EXPIRED: "Vencido",
  QUARANTINED: "Cuarentena",
  DEPLETED: "Agotado",
};

interface ProductionTrace {
  id: string;
  actualQuantity: number;
  unit: string;
  recipeName: string | null;
  producedQuantity: number;
  producedAt: string;
}

interface WasteTrace {
  id: string;
  quantity: number;
  unit: string;
  reason: string;
  totalLoss: number | null;
  createdAt: string;
}

interface MovementTrace {
  id: string;
  type: string;
  quantityChange: number;
  reason: string | null;
  timestamp: string;
}

interface TraceData {
  productions: ProductionTrace[];
  waste: WasteTrace[];
  movements: MovementTrace[];
}

interface TraceBatchMeta {
  supplierName?: string | null;
  origin?: string | null;
}

export function BatchTraceDialog({
  batch,
  open,
  onOpenChange,
}: {
  batch: InventoryBatch | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [trace, setTrace] = useState<TraceData | null>(null);
  const [batchMeta, setBatchMeta] = useState<TraceBatchMeta | null>(null);
  const [traceError, setTraceError] = useState<string | null>(null);

  const batchId = batch?.id;

  const fetchTrace = useCallback(async () => {
    if (!batchId) return;
    setLoading(true);
    setTraceError(null);
    try {
      const res = await fetch(`/api/inventory/batches?id=${batchId}&trace=true`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "No se pudo consultar la trazabilidad del lote.");
      }
      setTrace(data.trace);
      setBatchMeta({
        supplierName: data.batch?.supplierName ?? null,
        origin: data.batch?.origin ?? null,
      });
    } catch (err) {
      setTrace(null);
      setTraceError(
        err instanceof Error ? err.message : "No se pudo consultar la trazabilidad del lote."
      );
    } finally {
      setLoading(false);
    }
  }, [batchId]);

  useEffect(() => {
    if (!open || !batchId) {
      setTrace(null);
      setBatchMeta(null);
      setTraceError(null);
      return;
    }
    void fetchTrace();
  }, [open, batchId, fetchTrace]);

  if (!batch) return null;

  const remainingPct =
    batch.initialQuantity > 0
      ? Math.min(100, Math.max(0, Math.round((batch.currentQuantity / batch.initialQuantity) * 100)))
      : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="text-lg flex items-center gap-2">
              <Package className="h-5 w-5 text-primary" />
              Trazabilidad de Lote: <span className="font-mono">{batch.lotNumber || "Sin folio"}</span>
            </DialogTitle>
            <div className="flex items-center gap-2">
              <Badge variant="outline">{STATUS_LABELS[batch.status] ?? batch.status}</Badge>
              <BatchLabelsButton batchId={batch.id} className="h-7 text-xs gap-1.5" />
            </div>
          </div>
          <DialogDescription>
            {batch.itemName} {batch.itemSku && `(${batch.itemSku})`} · Sucursal: {batch.branchName}
            {batch.storageLocationName ? ` · Ubicación: ${batch.storageLocationName}` : ""}
          </DialogDescription>
        </DialogHeader>

        {/* Resumen del Lote */}
        <div className="border rounded-lg p-4 bg-muted/20 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-muted-foreground block">Caducidad</span>
              <span className="font-semibold">
                {batch.expirationDate
                  ? toDisplayDate(batch.expirationDate).toLocaleDateString("es-MX")
                  : "Sin fecha"}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block">Recibido</span>
              <span className="font-semibold">
                {batch.receivedAt
                  ? new Date(batch.receivedAt).toLocaleDateString("es-MX")
                  : "—"}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block">Costo unitario</span>
              <span className="font-semibold">
                {batch.unitCost != null ? `$${(batch.unitCost / 100).toFixed(2)}` : "—"}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block">Saldo actual</span>
              <span className="font-semibold tabular-nums">
                {batch.currentQuantity.toLocaleString("es-MX")} / {batch.initialQuantity.toLocaleString("es-MX")} {batch.itemUnit}
              </span>
            </div>
          </div>

          <div className="space-y-1 pt-1">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Consumo del lote</span>
              <span>{remainingPct}% restante</span>
            </div>
            <Progress value={remainingPct} className="h-1.5" />
          </div>

          {(batchMeta?.supplierName || batchMeta?.origin) && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 border-t text-xs text-muted-foreground">
              {batchMeta.supplierName && (
                <span>
                  Proveedor: <strong className="text-foreground font-medium">{batchMeta.supplierName}</strong>
                </span>
              )}
              {batchMeta.origin && (
                <span>
                  Origen: <strong className="text-foreground font-medium">{batchMeta.origin}</strong>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Detalle de Trazabilidad */}
        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center text-muted-foreground text-sm gap-2">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <span>Consultando historial y consumos del lote...</span>
          </div>
        ) : traceError ? (
          <div role="alert" className="p-6 border rounded-lg bg-destructive/5 text-center space-y-3">
            <div className="flex items-center justify-center gap-2 text-destructive text-sm font-medium">
              <AlertCircle className="h-4 w-4" />
              <span>{traceError}</span>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void fetchTrace()}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Reintentar
            </Button>
          </div>
        ) : (
          <Tabs defaultValue="productions" className="space-y-3">
            <TabsList className="grid grid-cols-3 w-full">
              <TabsTrigger value="productions" className="gap-1.5 text-xs">
                <CookingPot className="h-3.5 w-3.5" />
                Producción ({trace?.productions.length || 0})
              </TabsTrigger>
              <TabsTrigger value="waste" className="gap-1.5 text-xs">
                <Trash2 className="h-3.5 w-3.5" />
                Mermas ({trace?.waste.length || 0})
              </TabsTrigger>
              <TabsTrigger value="movements" className="gap-1.5 text-xs">
                <ArrowRightLeft className="h-3.5 w-3.5" />
                Kardex ({trace?.movements.length || 0})
              </TabsTrigger>
            </TabsList>

            {/* Producciones */}
            <TabsContent value="productions" className="space-y-2">
              {!trace?.productions || trace.productions.length === 0 ? (
                <div className="p-6 text-center border rounded-lg bg-card text-muted-foreground text-xs">
                  Este lote no ha sido consumido en ninguna orden de producción de cocina.
                </div>
              ) : (
                <div className="border rounded-lg divide-y bg-card">
                  {trace.productions.map((p) => (
                    <div key={p.id} className="p-3 flex items-center justify-between text-xs gap-3">
                      <div>
                        <p className="font-semibold">{p.recipeName || "Receta"}</p>
                        <p className="text-muted-foreground flex items-center gap-1 mt-0.5 font-mono">
                          <Calendar className="h-3 w-3" />
                          {new Date(p.producedAt).toLocaleString("es-MX")}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="font-mono font-medium text-destructive">
                          -{p.actualQuantity.toFixed(2)} {p.unit}
                        </span>
                        <span className="text-muted-foreground block text-xs">
                          para {p.producedQuantity} porciones
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            {/* Mermas */}
            <TabsContent value="waste" className="space-y-2">
              {!trace?.waste || trace.waste.length === 0 ? (
                <div className="p-6 text-center border rounded-lg bg-card text-muted-foreground text-xs">
                  No se han registrado mermas o descartes de este lote.
                </div>
              ) : (
                <div className="border rounded-lg divide-y bg-card">
                  {trace.waste.map((w) => (
                    <div key={w.id} className="p-3 flex items-center justify-between text-xs gap-3">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <Badge variant="destructive" className="text-xs uppercase">
                            {w.reason}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground flex items-center gap-1 mt-1 font-mono">
                          <Calendar className="h-3 w-3" />
                          {new Date(w.createdAt).toLocaleString("es-MX")}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="font-mono font-medium text-destructive">
                          -{w.quantity.toFixed(2)} {w.unit}
                        </span>
                        {w.totalLoss != null && (
                          <span className="text-muted-foreground block text-xs font-mono">
                            Pérdida: ${(w.totalLoss / 100).toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            {/* Movimientos Kardex */}
            <TabsContent value="movements" className="space-y-2">
              {!trace?.movements || trace.movements.length === 0 ? (
                <div className="p-6 text-center border rounded-lg bg-card text-muted-foreground text-xs">
                  Sin movimientos registrados en kardex para este lote.
                </div>
              ) : (
                <div className="border rounded-lg divide-y bg-card">
                  {trace.movements.map((m) => (
                    <div key={m.id} className="p-3 flex items-center justify-between text-xs gap-3">
                      <div>
                        <Badge variant="secondary" className="text-xs">
                          {m.type}
                        </Badge>
                        {m.reason && <p className="text-muted-foreground mt-0.5">{m.reason}</p>}
                        <p className="text-muted-foreground text-xs font-mono mt-0.5">
                          {new Date(m.timestamp).toLocaleString("es-MX")}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-medium ${
                          m.quantityChange >= 0 ? "text-success" : "text-destructive"
                        }`}
                      >
                        {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
