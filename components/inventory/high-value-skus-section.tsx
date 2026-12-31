"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Star, ArrowRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type AbcCadenceFilter = "ALL" | "DAILY" | "WEEKLY" | "MONTHLY";

interface HighValueItem {
  id: string;
  name: string;
  sku: string | null;
  category: string | null;
  unit: string;
  lastCost: number | null;
  averageCost: number | null;
  unitCostCents: number | null;
  lastCountedAt: string | null;
  daysSinceLastCount: number | null;
  abcClass?: "A_CRITICAL" | "B_HIGH_TURN" | "C_GENERAL";
  cadence?: "DAILY" | "WEEKLY" | "MONTHLY";
  responsibleRole?: string;
}

const CADENCE_TABS: Array<{ value: AbcCadenceFilter; label: string }> = [
  { value: "ALL", label: "Todos" },
  { value: "DAILY", label: "Diario (Top 10)" },
  { value: "WEEKLY", label: "Semanal (A/B)" },
  { value: "MONTHLY", label: "Mensual" },
];

const ABC_LABELS: Record<NonNullable<HighValueItem["abcClass"]>, string> = {
  A_CRITICAL: "Crítico · Diario",
  B_HIGH_TURN: "Alto giro · Semanal",
  C_GENERAL: "General · Mensual",
};

/**
 * Fase 4 (capa dinero) + Cadencia ABC 3 niveles: sección "SKUs de alto valor"
 * con filtro Diario (Críticos Top 10) / Semanal (A/B) / Mensual.
 */
export function HighValueSkusSection({ branchId }: { branchId?: string }) {
  const [items, setItems] = useState<HighValueItem[] | null>(null);
  const [cadence, setCadence] = useState<AbcCadenceFilter>("ALL");
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (branchId) params.set("branchId", branchId);
    if (cadence !== "ALL") params.set("cadence", cadence);
    const qs = params.toString();
    const url = qs ? `/api/inventory/high-value?${qs}` : "/api/inventory/high-value";
    fetch(url)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data) => {
        if (!cancelled) setItems(data.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [branchId, cadence]);

  if (error) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <Star className="h-4 w-4 text-primary" /> SKUs de alto valor
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="py-4 space-y-2">
            <p className="text-sm text-muted-foreground">
              No se pudieron cargar los SKUs de alto valor.
            </p>
            <Button variant="outline" size="sm" onClick={() => { setError(false); setItems(null); }}>
              Reintentar
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const formatMXN = (cents: number | null) =>
    cents == null
      ? "—"
      : (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

  const countBadge = (days: number | null, lastCountedAt: string | null) => {
    if (lastCountedAt == null) {
      return <Badge variant="outline" className="bg-muted/40 text-muted-foreground">Sin contar aún</Badge>;
    }
    if (days === null) return null;
    if (days > 14) return <Badge variant="destructive">{days} días sin contar</Badge>;
    if (days > 7) return <Badge variant="outline" className="border-warning text-warning-text">{days} días</Badge>;
    return <Badge variant="outline" className="text-success">Hace {days === 0 ? "hoy" : `${days} día${days > 1 ? "s" : ""}`}</Badge>;
  };

  return (
    <Card>
      <CardHeader className="pb-3 flex-row items-start justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <Star className="h-4 w-4 text-primary" /> SKUs de alto valor
            {items != null && (
              <span className="text-xs font-normal text-muted-foreground">({items.length} de 30 máx.)</span>
            )}
          </CardTitle>
        </div>
        <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
          <Link href="/dashboard/inventory/stock-count">
            Contear <ArrowRight className="ml-1 h-3 w-3" />
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="pt-0">
        <div
          role="tablist"
          aria-label="Cadencia de conteo ABC"
          className="flex flex-wrap gap-1.5 pb-3 border-b"
        >
          {CADENCE_TABS.map((tab) => {
            const active = cadence === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setItems(null);
                  setCadence(tab.value);
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/60 text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        {items == null ? (
          <p className="text-sm text-muted-foreground py-4">Cargando SKUs de alto valor…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4">
            {cadence === "ALL"
              ? "Aún no marcas SKUs de alto valor. Al dar de alta un producto, actívalo en el formulario para que entre al conteo priorizado (80% del costo)."
              : "No hay SKUs clasificados en esta cadencia de conteo."}
          </p>
        ) : (
          <ul className="divide-y">
            {items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium truncate">{item.name}</p>
                    {item.abcClass && (
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {ABC_LABELS[item.abcClass]}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {item.sku ? `${item.sku} · ` : ""}{item.unit}
                    {item.responsibleRole ? ` · ${item.responsibleRole}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs text-muted-foreground">{formatMXN(item.unitCostCents)}</span>
                  {countBadge(item.daysSinceLastCount, item.lastCountedAt)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}