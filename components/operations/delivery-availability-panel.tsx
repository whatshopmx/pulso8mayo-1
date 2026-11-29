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
import { AlertCircle, CheckCircle2, Loader2, Plus, Radio, RefreshCw } from "lucide-react";

type DeliveryChannel = "UBER_EATS" | "RAPPI" | "DIDI_FOOD" | "PROPIO" | "OTRO";

interface DeliveryRecord {
  id: string;
  branchId: string;
  channel: DeliveryChannel;
  status: "ONLINE" | "OFFLINE";
  reason: string | null;
  estimatedDowntimeMinutes: number | null;
  recordedAt: string;
}

interface Props {
  branchId: string;
}

export function DeliveryAvailabilityPanel({ branchId }: Props) {
  const [records, setRecords] = useState<DeliveryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [channel, setChannel] = useState<DeliveryChannel>("UBER_EATS");
  const [status, setStatus] = useState<"ONLINE" | "OFFLINE">("OFFLINE");
  const [reason, setReason] = useState("");
  const [downtime, setDowntime] = useState("30");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = branchId && branchId !== "all" ? `?branchId=${encodeURIComponent(branchId)}` : "";
      const res = await fetch(`/api/operations/delivery-availability${qs}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo consultar disponibilidad delivery.");
        return;
      }
      const data = json?.data ?? json;
      setRecords(Array.isArray(data?.records) ? data.records : []);
    } catch {
      setError("Error de red al consultar disponibilidad delivery.");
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
      setError("Selecciona una sucursal específica en el encabezado para registrar disponibilidad.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const mins = downtime.trim() ? Number.parseInt(downtime, 10) : null;
      const res = await fetch("/api/operations/delivery-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          channel,
          status,
          reason: reason.trim() || null,
          estimatedDowntimeMinutes: status === "OFFLINE" && Number.isInteger(mins) ? mins : null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo registrar el estado delivery.");
        return;
      }
      setFeedback("Evento de disponibilidad delivery registrado (reporte manual).");
      setReason("");
      setShowForm(false);
      await load();
    } catch {
      setError("Error de red al registrar disponibilidad delivery.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <Radio className="h-4 w-4 text-muted-foreground" />
            Disponibilidad de Canales Delivery
            <Badge variant="outline" className="text-[10px] font-normal">Reporte manual</Badge>
          </CardTitle>
          <CardDescription>
            Bitácora manual de desconexiones y reactivaciones por plataforma con alertas por umbral (sin control remoto).
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Recargar
          </Button>
          <Button size="sm" onClick={() => setShowForm((v) => !v)} className="h-8 text-xs">
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Registrar estado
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
              <Label htmlFor="del-ch" className="text-xs">Canal</Label>
              <select
                id="del-ch"
                value={channel}
                onChange={(e) => setChannel(e.target.value as DeliveryChannel)}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="UBER_EATS">Uber Eats</option>
                <option value="RAPPI">Rappi</option>
                <option value="DIDI_FOOD">DiDi Food</option>
                <option value="PROPIO">Propio</option>
                <option value="OTRO">Otro</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="del-st" className="text-xs">Estado</Label>
              <select
                id="del-st"
                value={status}
                onChange={(e) => setStatus(e.target.value as "ONLINE" | "OFFLINE")}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="OFFLINE">OFFLINE (Pausado)</option>
                <option value="ONLINE">ONLINE (Activo)</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="del-reason" className="text-xs">Motivo</Label>
              <Input id="del-reason" placeholder="Saturación cocina / falta empaque" value={reason} onChange={(e) => setReason(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="del-min" className="text-xs">Min. estimados</Label>
              <Input id="del-min" type="number" min="0" value={downtime} onChange={(e) => setDowntime(e.target.value)} className="h-8 text-xs tabular-nums" />
            </div>
            <Button type="submit" size="sm" disabled={submitting} className="h-8 text-xs">
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              Registrar
            </Button>
          </form>
        )}

        {!loading && records.length === 0 ? (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            Sin eventos de disponibilidad delivery registrados.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Canal</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Motivo</TableHead>
                  <TableHead className="text-right">Downtime est.</TableHead>
                  <TableHead>Fecha</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs font-medium">{r.channel}</TableCell>
                    <TableCell>
                      <Badge variant={r.status === "ONLINE" ? "secondary" : "destructive"} className="text-[10px]">
                        {r.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{r.reason || "—"}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {r.estimatedDowntimeMinutes !== null ? `${r.estimatedDowntimeMinutes} min` : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {new Date(r.recordedAt).toLocaleString("es-MX")}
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
