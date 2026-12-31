"use client";

import * as React from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ShieldCheck, Shuffle, Loader2, ArrowRight } from "lucide-react";
import { toast } from "sonner";

interface CrossAuditResponse {
  instance: { id: string };
  plan: {
    branch: { id: string; name: string };
    auditor: { id: string; name: string; role: string };
    items: Array<{ id: string; name: string; sku: string | null; category: string }>;
    categories: string[];
    separationOfDutiesVerified: true;
  };
}

export function CrossAuditTrigger({
  branches,
}: {
  branches: Array<{ id: string; name: string }>;
}) {
  const [branchId, setBranchId] = React.useState("");
  const [sampleSize, setSampleSize] = React.useState(5);
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<CrossAuditResponse | null>(null);

  const handleSchedule = async () => {
    setRunning(true);
    try {
      const res = await fetch("/api/inventory/stock-count/cross-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(branchId ? { branchId } : {}),
          sampleSize,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "No se pudo programar la auditoría cruzada.");
      }
      const payload = (json?.data ?? json) as CrossAuditResponse;
      setResult(payload);
      toast.success(
        `Auditoría cruzada asignada a ${payload.plan.auditor.name} en ${payload.plan.branch.name}`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo programar la auditoría cruzada.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-primary" />
          Auditoría Cruzada Aleatoria (Top 10 SKUs)
        </CardTitle>
        <CardDescription>
          Asigna un conteo de SKUs críticos a un auditor independiente (ajeno a la sucursal) para reforzar separación de funciones.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-xs text-muted-foreground flex-1 min-w-[160px]">
            <span>Sucursal</span>
            <select
              aria-label="Sucursal para auditoría cruzada"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
            >
              <option value="">Aleatoria (priorizar sin auditoría reciente)</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs text-muted-foreground w-28">
            <span>Muestra SKUs</span>
            <select
              aria-label="Cantidad de SKUs críticos"
              value={sampleSize}
              onChange={(e) => setSampleSize(Number(e.target.value))}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
            >
              <option value={3}>3 SKUs</option>
              <option value={5}>5 SKUs</option>
              <option value={10}>Top 10</option>
            </select>
          </label>

          <Button type="button" onClick={handleSchedule} disabled={running}>
            {running ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Shuffle className="h-4 w-4 mr-2" />
            )}
            Programar auditoría
          </Button>
        </div>

        {result && (
          <div className="rounded-lg border bg-muted/30 p-3 space-y-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold">{result.plan.branch.name}</span>
                <span className="text-muted-foreground"> · Auditor: </span>
                <span className="font-medium">{result.plan.auditor.name}</span>
              </div>
              <Badge variant="outline" className="text-xs">
                Separación verificada
              </Badge>
            </div>
            <div className="flex flex-wrap gap-1">
              {result.plan.items.map((item) => (
                <Badge key={item.id} variant="secondary" className="text-xs font-normal">
                  {item.name}
                </Badge>
              ))}
            </div>
            <div className="pt-1">
              <Button asChild variant="outline" size="sm">
                <Link href={`/dashboard/workflows/${result.instance.id}/execute`}>
                  Abrir conteo asignado
                  <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
                </Link>
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
