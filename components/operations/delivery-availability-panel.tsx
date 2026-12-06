"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  branchName?: string | null;
  channel: DeliveryChannel;
  status: "ONLINE" | "OFFLINE";
  reason: string | null;
  estimatedDowntimeMinutes: number | null;
  recordedAt: string;
}

const CHANNEL_LABELS: Record<DeliveryChannel, string> = {
  UBER_EATS: "Uber Eats",
  RAPPI: "Rappi",
  DIDI_FOOD: "DiDi Food",
  PROPIO: "Propio",
  OTRO: "Otro",
};

interface Props {
  branchId: string;
}

export function DeliveryAvailabilityPanel({ branchId }: Props) {
  const showBranchColumn = !branchId || branchId === "all";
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
  const [reactivatingKey, setReactivatingKey] = useState<string | null>(null);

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

  // Estado vigente por (sucursal, canal): `records` ya viene ordenado del más reciente al más antiguo.
  const currentChannelStates = useMemo(() => {
    const seen = new Map<string, DeliveryRecord>();
    for (const r of records) {
      const key = `${r.branchId}:${r.channel}`;
      if (!seen.has(key)) {
        seen.set(key, r);
      }
    }
    return Array.from(seen.values()).sort((a, b) => {
      if (a.status !== b.status) return a.status === "OFFLINE" ? -1 : 1;
      return new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime();
    });
  }, [records]);

  const offlineCount = currentChannelStates.filter((s) => s.status === "OFFLINE").length;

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

  const handleReactivate = async (row: DeliveryRecord) => {
    const key = `${row.branchId}:${row.channel}`;
    setReactivatingKey(key);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/operations/delivery-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: row.branchId,
          channel: row.channel,
          status: "ONLINE",
          reason: "Reactivado desde panel operativo",
          estimatedDowntimeMinutes: null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo reactivar el canal.");
        return;
      }
      setFeedback(`${CHANNEL_LABELS[row.channel] ?? row.channel} marcado como activo.`);
      await load();
    } catch {
      setError("Error de red al reactivar canal delivery.");
    } finally {
      setReactivatingKey(null);
    }
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex flex-wrap items-center gap-2">
            <Radio className="h-4 w-4 text-muted-foreground" />
            Disponibilidad de Canales Delivery
            <Badge variant="outline" className="text-xs font-normal">Reporte manual</Badge>
            {offlineCount > 0 && (
              <Badge variant="destructive" className="text-xs">
                {offlineCount} canal{offlineCount === 1 ? "" : "es"} pausado{offlineCount === 1 ? "" : "s"}
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            Estado vigente por sucursal y bitácora manual de desconexiones con alertas por umbral (sin control remoto).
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
                <option value="OFFLINE">Pausado (Offline)</option>
                <option value="ONLINE">Activo (Online)</option>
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

        {currentChannelStates.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-xs font-medium text-muted-foreground">Estado actual por canal</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {currentChannelStates.map((item) => {
                const key = `${item.branchId}:${item.channel}`;
                const isOffline = item.status === "OFFLINE";
                return (
                  <div
                    key={key}
                    className={`rounded-md border p-3 flex items-start justify-between gap-2 ${
                      isOffline ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/20"
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-foreground">
                          {CHANNEL_LABELS[item.channel] ?? item.channel}
                        </span>
                        <Badge variant={isOffline ? "destructive" : "secondary"} className="text-xs">
                          {isOffline ? "Pausado" : "Activo"}
                        </Badge>
                      </div>
                      {showBranchColumn && (
                        <p className="text-xs text-muted-foreground truncate">{item.branchName || "Sucursal"}</p>
                      )}
                      {isOffline && item.reason && (
                        <p className="text-xs text-muted-foreground">{item.reason}</p>
                      )}
                    </div>
                    {isOffline && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={reactivatingKey === key}
                        onClick={() => handleReactivate(item)}
                        className="h-8 text-xs shrink-0"
                      >
                        {reactivatingKey === key && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
                        Marcar activo
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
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
                  {showBranchColumn && <TableHead>Sucursal</TableHead>}
                  <TableHead>Canal</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Motivo</TableHead>
                  <TableHead className="text-right">Tiempo est.</TableHead>
                  <TableHead>Fecha</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map((r) => (
                  <TableRow key={r.id}>
                    {showBranchColumn && (
                      <TableCell className="text-xs font-medium">{r.branchName || "Sucursal"}</TableCell>
                    )}
                    <TableCell className="text-xs font-medium">{CHANNEL_LABELS[r.channel] ?? r.channel}</TableCell>
                    <TableCell>
                      <Badge variant={r.status === "ONLINE" ? "secondary" : "destructive"} className="text-xs">
                        {r.status === "ONLINE" ? "Activo" : "Pausado"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{r.reason || "—"}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {r.estimatedDowntimeMinutes !== null ? `${r.estimatedDowntimeMinutes} min` : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {new Date(r.recordedAt).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}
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
