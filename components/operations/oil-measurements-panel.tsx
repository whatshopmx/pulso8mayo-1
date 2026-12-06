"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AlertCircle, CheckCircle2, Droplets, Loader2, Plus, RefreshCw } from "lucide-react";

type OilUnit = "TPM_PERCENT" | "TEST_STRIP_LEVEL" | "COLOR_SCALE";
type OilActionRequired = "NONE" | "REPLACE_OIL" | "DISCARD_AND_CLEAN";

interface OilMeasurementRow {
  id: string;
  branchId: string;
  branchName?: string | null;
  stationName: string;
  readingValue: string | number;
  unit: OilUnit;
  maxAllowedValue: string | number;
  outOfRange: boolean;
  actionRequired: OilActionRequired;
  oilReplaced: boolean;
  replacedAt?: string | null;
  notes?: string | null;
  measuredAt: string;
}

const UNIT_LABELS: Record<OilUnit, string> = {
  TPM_PERCENT: "% TPM",
  TEST_STRIP_LEVEL: "Tira reactiva",
  COLOR_SCALE: "Escala color",
};

function getOilStatusBadge(row: OilMeasurementRow): {
  label: string;
  variant: "secondary" | "destructive" | "outline";
} {
  if (!row.outOfRange) {
    return { label: "En rango", variant: "secondary" };
  }
  if (row.actionRequired === "DISCARD_AND_CLEAN") {
    return { label: "Descartar y limpiar", variant: "destructive" };
  }
  return { label: "Cambiar aceite", variant: "destructive" };
}

interface Props {
  branchId: string;
}

export function OilMeasurementsPanel({ branchId }: Props) {
  const showBranchColumn = !branchId || branchId === "all";
  const [measurements, setMeasurements] = useState<OilMeasurementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [stationName, setStationName] = useState("Freidora 1");
  const [readingValue, setReadingValue] = useState("18");
  const [unit, setUnit] = useState<OilUnit>("TPM_PERCENT");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [replacingId, setReplacingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = branchId && branchId !== "all" ? `?branchId=${encodeURIComponent(branchId)}` : "";
      const res = await fetch(`/api/operations/oil-measurements${qs}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudieron cargar las mediciones de aceite.");
        return;
      }
      const data = json?.data ?? json;
      setMeasurements(Array.isArray(data?.measurements) ? data.measurements : []);
    } catch {
      setError("Error de red al consultar mediciones de aceite.");
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId || branchId === "all") {
      setError("Selecciona una sucursal específica en el encabezado para registrar una medición.");
      return;
    }
    const numericVal = Number(readingValue);
    if (!stationName.trim() || !Number.isFinite(numericVal) || numericVal < 0) {
      setError("Indica estación y una lectura numérica válida.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/operations/oil-measurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          stationName: stationName.trim(),
          readingValue: numericVal,
          unit,
          notes: notes.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo registrar la medición.");
        return;
      }
      setFeedback("Medición de aceite registrada.");
      setNotes("");
      setShowForm(false);
      await load();
    } catch {
      setError("Error de red al registrar medición de aceite.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkReplaced = async (row: OilMeasurementRow) => {
    setReplacingId(row.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/operations/oil-measurements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          measurementId: row.id,
          branchId: row.branchId,
          notes: "Recambio registrado desde panel operativo",
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo registrar el recambio.");
        return;
      }
      setFeedback("Recambio de aceite registrado y alerta actualizada.");
      await load();
    } catch {
      setError("Error de red al registrar recambio de aceite.");
    } finally {
      setReplacingId(null);
    }
  };

  const pendingReplacements = measurements.filter((m) => m.outOfRange && !m.oilReplaced).length;

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <Droplets className="h-4 w-4 text-muted-foreground" />
            Control de Calidad de Aceite
            {pendingReplacements > 0 && (
              <Badge variant="destructive" className="text-xs">
                {pendingReplacements} recambio{pendingReplacements === 1 ? "" : "s"} pendiente{pendingReplacements === 1 ? "" : "s"}
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            Registro de TPM / tiras / color con límite vigente, alertas automáticas fuera de rango y recambio trazable.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Recargar
          </Button>
          <Button size="sm" onClick={() => setShowForm((v) => !v)} className="h-8 text-xs">
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Nueva lectura
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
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

        {showForm && (
          <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-5 gap-3 rounded-md border border-border bg-muted/20 p-3 items-end">
            <div className="space-y-1">
              <Label htmlFor="oil-station" className="text-xs">Estación / Freidora</Label>
              <Input id="oil-station" value={stationName} onChange={(e) => setStationName(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="oil-val" className="text-xs">Lectura</Label>
              <Input id="oil-val" type="number" step="0.1" min="0" value={readingValue} onChange={(e) => setReadingValue(e.target.value)} className="h-8 text-xs tabular-nums" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="oil-unit" className="text-xs">Unidad</Label>
              <select
                id="oil-unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value as OilUnit)}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="TPM_PERCENT">% TPM</option>
                <option value="TEST_STRIP_LEVEL">Tira reactiva</option>
                <option value="COLOR_SCALE">Escala color</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="oil-notes" className="text-xs">Notas (opcional)</Label>
              <Input id="oil-notes" placeholder="Color oscuro / espuma" value={notes} onChange={(e) => setNotes(e.target.value)} className="h-8 text-xs" />
            </div>
            <Button type="submit" size="sm" disabled={submitting} className="h-8 text-xs">
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              Registrar
            </Button>
          </form>
        )}

        {!loading && measurements.length === 0 ? (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            Sin mediciones de aceite registradas en el alcance actual.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  {showBranchColumn && <TableHead>Sucursal</TableHead>}
                  <TableHead>Estación</TableHead>
                  <TableHead className="text-right">Lectura</TableHead>
                  <TableHead className="text-right">Límite</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Recambio</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead className="text-right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {measurements.map((m) => {
                  const statusBadge = getOilStatusBadge(m);
                  const unitLabel = UNIT_LABELS[m.unit] ?? m.unit;
                  return (
                    <TableRow key={m.id}>
                      {showBranchColumn && (
                        <TableCell className="text-xs font-medium">{m.branchName || "Sucursal"}</TableCell>
                      )}
                      <TableCell className="text-xs font-medium">
                        <div>{m.stationName}</div>
                        {m.notes && <div className="text-xs text-muted-foreground font-normal">{m.notes}</div>}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {m.readingValue} {unitLabel}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {m.maxAllowedValue} {unitLabel}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusBadge.variant} className="text-xs">
                          {statusBadge.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">
                        {m.oilReplaced ? (
                          <span className="text-foreground">Reemplazado</span>
                        ) : m.outOfRange ? (
                          <span className="font-medium text-destructive">Pendiente</span>
                        ) : (
                          <span className="text-muted-foreground">No requerido</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {new Date(m.measuredAt).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}
                      </TableCell>
                      <TableCell className="text-right">
                        {!m.oilReplaced && (
                          <Button
                            variant={m.outOfRange ? "default" : "outline"}
                            size="sm"
                            disabled={replacingId === m.id}
                            onClick={() => handleMarkReplaced(m)}
                            className="h-8 text-xs"
                          >
                            {replacingId === m.id && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                            Marcar recambio
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
