"use client";

import { useCallback, useEffect, useState } from "react";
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
import { AlertCircle, CalendarClock, CheckCircle2, RefreshCw } from "lucide-react";
import { toDisplayDate } from "@/lib/business-date";

interface MaintenanceScheduleRow {
  id: string;
  branchId: string;
  equipmentId: string;
  maintenanceType: string;
  frequency: string;
  zone: string | null;
  nextScheduledDate: string | null;
  isActive: boolean;
}

export function MaintenanceSchedulesPanel() {
  const [schedules, setSchedules] = useState<MaintenanceScheduleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/equipment/maintenance/schedules");
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudieron cargar las recurrencias.");
        return;
      }
      const data = json?.data ?? json;
      setSchedules(Array.isArray(data?.schedules) ? data.schedules : []);
    } catch {
      setError("Error de red al consultar recurrencias de mantenimiento.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggle = async (row: MaintenanceScheduleRow) => {
    setTogglingId(row.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/equipment/maintenance/schedules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduleId: row.id,
          branchId: row.branchId,
          isActive: !row.isActive,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo actualizar la recurrencia.");
        return;
      }
      setFeedback(`Recurrencia ${row.isActive ? "pausada" : "reactivada"}.`);
      await load();
    } catch {
      setError("Error de red al actualizar recurrencia.");
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-muted-foreground" />
            Recurrencias Programadas (OPE-01)
          </CardTitle>
          <CardDescription>
            Reglas recurrentes por equipo, zona y vigencia que generan órdenes de forma durable.
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs">
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Recargar
        </Button>
      </CardHeader>

      <CardContent className="space-y-3">
        {error && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {feedback && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {!loading && schedules.length === 0 ? (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            No hay recurrencias de mantenimiento configuradas.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Frecuencia</TableHead>
                  <TableHead>Zona</TableHead>
                  <TableHead>Próxima ejecución</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {schedules.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="text-xs font-medium">{s.maintenanceType}</TableCell>
                    <TableCell className="text-xs">{s.frequency}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{s.zone || "—"}</TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {s.nextScheduledDate ? toDisplayDate(s.nextScheduledDate).toLocaleDateString("es-MX") : "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant={s.isActive ? "secondary" : "outline"} className="text-[10px]">
                        {s.isActive ? "ACTIVA" : "PAUSADA"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={togglingId === s.id}
                        onClick={() => handleToggle(s)}
                        className="h-7 text-xs"
                      >
                        {s.isActive ? "Pausar" : "Activar"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
