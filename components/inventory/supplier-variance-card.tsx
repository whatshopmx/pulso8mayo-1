"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronRight, RefreshCw, TrendingDown } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export interface SupplierVariance {
  supplierId: string;
  name: string;
  reports: number;
  shortQty: number;
  orderedQty: number;
  receivedQty: number;
  shortagePct: number;
  shortValueCents: number;
  byDay: Record<string, { shortQty: number; count: number }>;
  peakDay: { day: string; shortQty: number } | null;
}

interface SupplierVarianceCardProps {
  onSelectSupplier?: (supplierId: string) => void;
  onDataLoaded?: (bySupplierId: Record<string, SupplierVariance>) => void;
}

function formatMxnFromCents(cents: number): string {
  return (cents / 100).toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    maximumFractionDigits: 0,
  });
}

/**
 * Fase 5 (capa dinero): card "Faltantes por proveedor" (últimos 90 días) —
 * muestra faltante agregado, impacto estimado en MXN y día pico, con acceso
 * directo a la pestaña de evaluación y reclamos del proveedor.
 */
export function SupplierVarianceCard({
  onSelectSupplier,
  onDataLoaded,
}: SupplierVarianceCardProps) {
  const [data, setData] = useState<SupplierVariance[] | null>(null);
  const [error, setError] = useState(false);

  const loadVariance = useCallback(
    async (signal?: AbortSignal) => {
      setError(false);
      try {
        const res = await fetch("/api/inventory/supplier-variance", { signal });
        if (!res.ok) throw new Error("variance-fetch-failed");
        const j = await res.json();
        const list: SupplierVariance[] = j.suppliers ?? [];
        setData(list);
        if (onDataLoaded) {
          const map: Record<string, SupplierVariance> = {};
          for (const item of list) {
            map[item.supplierId] = item;
          }
          onDataLoaded(map);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setError(true);
        }
      }
    },
    [onDataLoaded]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadVariance(controller.signal);
    return () => controller.abort();
  }, [loadVariance]);

  const withIssues = (data ?? []).filter(
    (s) => s.shortagePct >= 1 && s.shortQty > 0
  );

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <TrendingDown className="h-4 w-4 text-primary" aria-hidden="true" />
            Faltantes por proveedor
          </CardTitle>
          <span className="text-xs text-muted-foreground">Últimos 90 días</span>
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
            <p className="text-destructive">
              No se pudo consultar la varianza de recepciones.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => loadVariance()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reintentar
            </Button>
          </div>
        ) : data == null ? (
          <p className="text-sm text-muted-foreground py-3">
            Consultando varianza por proveedor…
          </p>
        ) : withIssues.length === 0 ? (
          <p className="text-sm text-muted-foreground py-3">
            Sin faltantes relevantes en las recepciones de los últimos 90 días.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {withIssues.slice(0, 6).map((s) => {
              const reportsLabel =
                s.reports === 1 ? "1 recepción" : `${s.reports} recepciones`;
              const canOpen = Boolean(onSelectSupplier && s.supplierId !== "unknown");
              const rowContent = (
                <>
                  <div className="min-w-0 text-left">
                    <p className="text-sm font-medium text-foreground truncate">
                      {s.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {s.shortQty} uds. de faltante en {reportsLabel}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <div className="flex items-center justify-end gap-2 font-mono text-sm font-semibold text-destructive">
                        <span>−{s.shortagePct.toFixed(1)}%</span>
                        {s.shortValueCents > 0 && (
                          <span className="text-foreground font-medium">
                            · {formatMxnFromCents(s.shortValueCents)}
                          </span>
                        )}
                      </div>
                      {s.peakDay && (
                        <p className="text-xs text-muted-foreground capitalize">
                          pico los {s.peakDay.day}
                        </p>
                      )}
                    </div>
                    {canOpen && (
                      <ChevronRight
                        className="h-4 w-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                </>
              );

              return (
                <li key={s.supplierId}>
                  {canOpen ? (
                    <button
                      type="button"
                      onClick={() => onSelectSupplier?.(s.supplierId)}
                      className="flex w-full min-h-11 items-center justify-between gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Ver evaluación y reclamos de ${s.name}`}
                    >
                      {rowContent}
                    </button>
                  ) : (
                    <div className="flex items-center justify-between gap-3 px-2 py-2.5">
                      {rowContent}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
