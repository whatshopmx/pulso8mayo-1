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
import { AlertCircle, ArrowLeftRight, CheckCircle2, Loader2, Plus, RefreshCw } from "lucide-react";

interface ShiftHandoffRow {
  id: string;
  branchId: string;
  handoffKey: string;
  outgoingShift: string;
  incomingShift: string;
  status: string;
  summaryNotes: string | null;
  handedOverBy: string;
  acceptedBy: string | null;
  createdAt: string;
}

interface Props {
  branchId: string;
}

export function ShiftHandoffsPanel({ branchId }: Props) {
  const [handoffs, setHandoffs] = useState<ShiftHandoffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [outgoingShift, setOutgoingShift] = useState("MATUTINO");
  const [incomingShift, setIncomingShift] = useState("VESPERTINO");
  const [summaryNotes, setSummaryNotes] = useState("");
  const [itemTitle, setItemTitle] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = branchId && branchId !== "all" ? `?branchId=${encodeURIComponent(branchId)}` : "";
      const res = await fetch(`/api/operations/shift-handoffs${qs}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudieron cargar las entregas de turno.");
        return;
      }
      const data = json?.data ?? json;
      setHandoffs(Array.isArray(data?.handoffs) ? data.handoffs : []);
    } catch {
      setError("Error de red al consultar entregas de turno.");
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
      setError("Selecciona una sucursal específica en el encabezado para registrar una entrega de turno.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const handoffKey = `${today}:${outgoingShift.trim()}->${incomingShift.trim()}`;
      const items = itemTitle.trim()
        ? [
            {
              itemKey: `manual-${Date.now()}`,
              originType: "MANUAL" as const,
              ownerId: "shift-lead",
              title: itemTitle.trim(),
            },
          ]
        : [];
      const res = await fetch("/api/operations/shift-handoffs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          handoffKey,
          outgoingShift: outgoingShift.trim(),
          incomingShift: incomingShift.trim(),
          summaryNotes: summaryNotes.trim() || null,
          items,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo registrar la entrega.");
        return;
      }
      setFeedback("Entrega de turno registrada.");
      setSummaryNotes("");
      setItemTitle("");
      setShowForm(false);
      await load();
    } catch {
      setError("Error de red al registrar entrega de turno.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAccept = async (row: ShiftHandoffRow) => {
    setAcceptingId(row.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/operations/shift-handoffs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          handoffId: row.id,
          branchId: row.branchId,
          acceptanceNotes: "Recibido conforme",
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo aceptar la entrega.");
        return;
      }
      setFeedback("Entrega de turno aceptada.");
      await load();
    } catch {
      setError("Error de red al aceptar entrega de turno.");
    } finally {
      setAcceptingId(null);
    }
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
            Entrega de Turno
          </CardTitle>
          <CardDescription>
            Traspaso trazable de pendientes entre turnos con aceptación obligatoria de un receptor distinto.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Recargar
          </Button>
          <Button size="sm" onClick={() => setShowForm((v) => !v)} className="h-8 text-xs">
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Registrar entrega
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
              <Label htmlFor="sh-out" className="text-xs">Turno saliente</Label>
              <Input id="sh-out" value={outgoingShift} onChange={(e) => setOutgoingShift(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sh-in" className="text-xs">Turno entrante</Label>
              <Input id="sh-in" value={incomingShift} onChange={(e) => setIncomingShift(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sh-item" className="text-xs">Pendiente clave</Label>
              <Input id="sh-item" placeholder="Revisar temperatura cámara 2" value={itemTitle} onChange={(e) => setItemTitle(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sh-notes" className="text-xs">Notas</Label>
              <Input id="sh-notes" placeholder="Resumen del turno" value={summaryNotes} onChange={(e) => setSummaryNotes(e.target.value)} className="h-8 text-xs" />
            </div>
            <Button type="submit" size="sm" disabled={submitting} className="h-8 text-xs">
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              Guardar
            </Button>
          </form>
        )}

        {!loading && handoffs.length === 0 ? (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            Sin entregas de turno registradas en el alcance actual.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Clave</TableHead>
                  <TableHead>Traspaso</TableHead>
                  <TableHead>Resumen</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {handoffs.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell className="text-xs font-mono">{h.handoffKey}</TableCell>
                    <TableCell className="text-xs">{h.outgoingShift} → {h.incomingShift}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{h.summaryNotes || "—"}</TableCell>
                    <TableCell>
                      <Badge variant={h.status === "ACCEPTED" ? "secondary" : "outline"} className="text-[10px]">
                        {h.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {h.status !== "ACCEPTED" && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={acceptingId === h.id}
                          onClick={() => handleAccept(h)}
                          className="h-7 text-xs"
                        >
                          Aceptar recepción
                        </Button>
                      )}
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
