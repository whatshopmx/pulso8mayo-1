"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCents } from "@/lib/utils";
import { AlertCircle, Calculator, Loader2 } from "lucide-react";

interface IndicatorResult {
  code: string;
  formula: string;
  base: string;
  unit: string;
  provenance: string;
  coveragePercent: number;
  status: "COMPUTED" | "MISSING_DATA" | "INVALID_INPUT";
  value: number | null;
  secondaryValue?: number | null;
  limits: string[];
}

interface IndicatorsBundle {
  ticket: IndicatorResult;
  primeCost: IndicatorResult;
  contribution: IndicatorResult;
  unitEconomics: IndicatorResult;
}

const LABELS: Record<string, string> = {
  TICKET: "Ticket Promedio",
  PRIME_COST: "Prime Cost %",
  CONTRIBUTION: "Margen de Contribución",
  UNIT_ECONOMICS: "Unit Economics",
};

function parseMxnToCents(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) : null;
}

function formatIndicatorValue(ind: IndicatorResult): string {
  if (ind.value === null) return "Sin datos";
  if (ind.unit.includes("PERCENT")) return `${ind.value.toFixed(2)}%`;
  if (ind.unit.includes("CENTS")) return formatCents(ind.value);
  return String(ind.value);
}

export function EconomicIndicatorsPanel() {
  const [netSales, setNetSales] = useState("100000");
  const [orders, setOrders] = useState("400");
  const [foodCost, setFoodCost] = useState("30000");
  const [waste, setWaste] = useState("2000");
  const [laborCost, setLaborCost] = useState("26000");
  const [commissions, setCommissions] = useState("4500");
  const [fixedCosts, setFixedCosts] = useState("22000");
  const [result, setResult] = useState<IndicatorsBundle | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleEvaluate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const orderCount = orders.trim() ? Number.parseInt(orders, 10) : null;
      const res = await fetch("/api/finance/indicators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          netSalesCents: parseMxnToCents(netSales),
          orderCount: Number.isInteger(orderCount) ? orderCount : null,
          foodCostCents: parseMxnToCents(foodCost),
          wasteCents: parseMxnToCents(waste),
          laborCostCents: parseMxnToCents(laborCost),
          commissionsCents: parseMxnToCents(commissions),
          fixedCostsCents: parseMxnToCents(fixedCosts),
          provenance: "MANUAL_SIMULATION",
          coveragePercent: 100,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudieron calcular los indicadores.");
        return;
      }
      setResult((json?.data ?? json) as IndicatorsBundle);
    } catch {
      setError("Error de red al evaluar indicadores económicos.");
    } finally {
      setLoading(false);
    }
  };

  const cards = result
    ? [result.ticket, result.primeCost, result.contribution, result.unitEconomics]
    : [];

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold flex items-center gap-2">
          <Calculator className="h-4 w-4 text-muted-foreground" />
          Indicadores Económicos con Fórmula y Límites
        </CardTitle>
        <CardDescription>
          Evalúa ticket promedio, prime cost, margen de contribución y unit economics con fórmula, base y límites explícitos.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleEvaluate} className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 items-end">
          <div className="space-y-1">
            <Label htmlFor="ind-sales" className="text-xs">Venta neta ($)</Label>
            <Input id="ind-sales" value={netSales} onChange={(e) => setNetSales(e.target.value)} className="h-8 text-xs tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ind-orders" className="text-xs">Órdenes</Label>
            <Input id="ind-orders" value={orders} onChange={(e) => setOrders(e.target.value)} className="h-8 text-xs tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ind-food" className="text-xs">Insumos ($)</Label>
            <Input id="ind-food" value={foodCost} onChange={(e) => setFoodCost(e.target.value)} className="h-8 text-xs tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ind-waste" className="text-xs">Merma ($)</Label>
            <Input id="ind-waste" value={waste} onChange={(e) => setWaste(e.target.value)} className="h-8 text-xs tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ind-labor" className="text-xs">Nómina ($)</Label>
            <Input id="ind-labor" value={laborCost} onChange={(e) => setLaborCost(e.target.value)} className="h-8 text-xs tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ind-comm" className="text-xs">Comisiones ($)</Label>
            <Input id="ind-comm" value={commissions} onChange={(e) => setCommissions(e.target.value)} className="h-8 text-xs tabular-nums" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ind-fixed" className="text-xs">Fijos ($)</Label>
            <Input id="ind-fixed" value={fixedCosts} onChange={(e) => setFixedCosts(e.target.value)} className="h-8 text-xs tabular-nums" />
          </div>
          <Button type="submit" size="sm" disabled={loading} className="h-8 text-xs">
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
            Evaluar
          </Button>
        </form>

        {error && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {cards.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {cards.map((ind) => (
              <div key={ind.code} className="rounded-md border border-border bg-muted/20 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {LABELS[ind.code] ?? ind.code}
                  </span>
                  <Badge variant={ind.status === "COMPUTED" ? "secondary" : "destructive"} className="text-[10px]">
                    {ind.status}
                  </Badge>
                </div>
                <div className="text-lg font-semibold tabular-nums">{formatIndicatorValue(ind)}</div>
                <div className="text-[11px] font-mono text-muted-foreground truncate" title={ind.formula}>
                  {ind.formula}
                </div>
                <div className="text-[11px] text-muted-foreground">{ind.base}</div>
                {ind.limits.length > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">{ind.limits.join(" ")}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
