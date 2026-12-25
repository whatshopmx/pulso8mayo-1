"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatCents } from "@/lib/utils";
import { Activity, AlertCircle } from "lucide-react";

interface MaintenanceAnalytics {
  totalOrders: number;
  completedOrders: number;
  correctiveOrEmergencyCount: number;
  recentRecurrenceCount: number;
  recurrenceWindowDays: number;
  totalDowntimeMinutes: number | null;
  downtimeMeasuredOrders: number;
  unmeasuredDowntimeOrders: number;
  totalCostCents: number;
  purchasePriceCents: number | null;
  costToPurchaseRatio: number | null;
  recommendation: "INSUFFICIENT_HISTORY" | "MAINTAIN" | "REPAIR" | "REPLACE";
  reasons: string[];
}

interface Props {
  equipmentId: string;
}

const RECOMMENDATION_LABELS: Record<MaintenanceAnalytics["recommendation"], string> = {
  INSUFFICIENT_HISTORY: "Historial insuficiente",
  MAINTAIN: "Mantener plan preventivo",
  REPAIR: "Evaluar reparación mayor",
  REPLACE: "Evaluar reemplazo",
};

export function EquipmentMaintenanceAnalyticsCard({ equipmentId }: Props) {
  const [analytics, setAnalytics] = useState<MaintenanceAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!equipmentId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/equipment/${encodeURIComponent(equipmentId)}/maintenance/analytics`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo calcular la analítica de mantenimiento.");
        return;
      }
      const data = json?.data ?? json;
      setAnalytics(data?.analytics ?? null);
    } catch {
      setError("Error de red al consultar analítica del equipo.");
    } finally {
      setLoading(false);
    }
  }, [equipmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <Card className="border-border bg-card shadow-none">
        <CardContent className="py-4 text-xs text-muted-foreground">
          Calculando analítica de mantenimiento...
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Activity className="h-4 w-4 text-muted-foreground" />
              Analítica de Mantenimiento y Recomendación
            </CardTitle>
            <CardDescription>Indisponibilidad medida, costos históricos y reincidencia reciente. Las recomendaciones requieren evaluar el estado operativo actual.</CardDescription>
          </div>
          {analytics && (
            <Badge
              variant={analytics.recommendation === "REPLACE" ? "destructive" : "secondary"}
              className="text-xs"
            >
              {RECOMMENDATION_LABELS[analytics.recommendation]}
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {error && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {analytics && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-md border border-border bg-muted/20 p-2.5">
                <div className="text-xs text-muted-foreground">Órdenes completadas</div>
                <div className="text-base font-semibold tabular-nums">
                  {analytics.completedOrders} / {analytics.totalOrders}
                </div>
              </div>
              <div className="rounded-md border border-border bg-muted/20 p-2.5">
                <div className="text-xs text-muted-foreground">Indisponibilidad medida</div>
                <div className="text-base font-semibold tabular-nums">{analytics.totalDowntimeMinutes == null ? "Sin medición" : `${analytics.totalDowntimeMinutes} min`}</div>
                <p className="text-xs text-muted-foreground">Cobertura: {analytics.downtimeMeasuredOrders ?? 0}/{analytics.completedOrders} órdenes. {analytics.unmeasuredDowntimeOrders > 0 ? "Suma parcial." : ""}</p>
              </div>
              <div className="rounded-md border border-border bg-muted/20 p-2.5">
                <div className="text-xs text-muted-foreground">Costo acumulado</div>
                <div className="text-base font-semibold tabular-nums">{formatCents(analytics.totalCostCents)}</div>
              </div>
              <div className="rounded-md border border-border bg-muted/20 p-2.5">
                <div className="text-xs text-muted-foreground">
                  Reincidencias ({analytics.recurrenceWindowDays}d)
                </div>
                <div className="text-base font-semibold tabular-nums">{analytics.recentRecurrenceCount}</div>
              </div>
            </div>

            {analytics.reasons.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1">
                {analytics.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">Reglas: revisar costo desde 25% del precio de compra; evaluar reemplazo desde 50%, 4 fallas o 3 con 240 minutos medidos dentro de {analytics.recurrenceWindowDays} días. Las estimaciones y duraciones antiguas no cuentan como indisponibilidad.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
