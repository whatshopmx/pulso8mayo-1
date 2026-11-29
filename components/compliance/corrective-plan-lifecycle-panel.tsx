"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertCircle, CheckCircle2, ClipboardCheck, Loader2 } from "lucide-react";

interface PlanEvent {
  id: string;
  eventType: string;
  actorId: string;
  verifierId: string | null;
  actionSummary: string | null;
  evidenceId: string | null;
  reason: string | null;
  createdAt: string;
}

interface PlanHistoryResponse {
  plan?: { id: string; status: string; title?: string };
  events?: PlanEvent[];
}

export function CorrectivePlanLifecyclePanel() {
  const [planId, setPlanId] = useState("");
  const [history, setHistory] = useState<PlanHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [actionSummary, setActionSummary] = useState("");
  const [evidenceId, setEvidenceId] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadHistory = async (targetId?: string) => {
    const id = (targetId ?? planId).trim();
    if (!id) {
      setError("Ingresa el ID del plan correctivo para consultar su historial.");
      return;
    }
    setLoading(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/compliance/action-plans/${encodeURIComponent(id)}/lifecycle`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo consultar el plan correctivo.");
        setHistory(null);
        return;
      }
      setHistory((json?.data ?? json) as PlanHistoryResponse);
    } catch {
      setError("Error de red al consultar el historial del plan correctivo.");
    } finally {
      setLoading(false);
    }
  };

  const handleClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planId.trim() || actionSummary.trim().length < 4 || !evidenceId.trim()) {
      setError("Para cerrar se requiere ID de plan, resumen de acción y UUID de evidencia verificada.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/compliance/action-plans/${encodeURIComponent(planId.trim())}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CLOSE",
          actionSummary: actionSummary.trim(),
          evidenceId: evidenceId.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo cerrar el plan correctivo.");
        return;
      }
      setFeedback("Plan correctivo cerrado con evidencia verificada.");
      setActionSummary("");
      setEvidenceId("");
      await loadHistory();
    } catch {
      setError("Error de red al cerrar plan correctivo.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReopen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planId.trim() || reopenReason.trim().length < 10) {
      setError("Para reabrir se requiere un motivo de al menos 10 caracteres.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/compliance/action-plans/${encodeURIComponent(planId.trim())}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REOPEN",
          reason: reopenReason.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo reabrir el plan correctivo.");
        return;
      }
      setFeedback("Plan correctivo reabierto conservando historial previo.");
      setReopenReason("");
      await loadHistory();
    } catch {
      setError("Error de red al reabrir plan correctivo.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold flex items-center gap-2">
          <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
          Ciclo de Vida de Planes Correctivos (CMP-01)
        </CardTitle>
        <CardDescription>
          Cierre con evidencia real y verificador independiente, y reapertura conservando bitácora append-only.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-2 items-end">
          <div className="flex-1 space-y-1">
            <Label htmlFor="cp-id" className="text-xs">ID del Plan Correctivo</Label>
            <Input
              id="cp-id"
              placeholder="UUID del plan correctivo"
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              className="h-8 text-xs font-mono"
            />
          </div>
          <Button variant="outline" size="sm" onClick={() => loadHistory()} disabled={loading} className="h-8 text-xs">
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
            Consultar historial
          </Button>
        </div>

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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <form onSubmit={handleClose} className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
            <div className="text-xs font-semibold">Cerrar plan</div>
            <Input
              placeholder="Resumen de acción ejecutada"
              value={actionSummary}
              onChange={(e) => setActionSummary(e.target.value)}
              className="h-8 text-xs"
            />
            <Input
              placeholder="UUID de evidencia verificada"
              value={evidenceId}
              onChange={(e) => setEvidenceId(e.target.value)}
              className="h-8 text-xs font-mono"
            />
            <Button type="submit" size="sm" disabled={submitting} className="h-8 text-xs">
              Cerrar con evidencia
            </Button>
          </form>

          <form onSubmit={handleReopen} className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
            <div className="text-xs font-semibold">Reabrir plan</div>
            <Input
              placeholder="Motivo de reapertura (mín. 10 caracteres)"
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              className="h-8 text-xs"
            />
            <Button type="submit" variant="outline" size="sm" disabled={submitting} className="h-8 text-xs">
              Reabrir conservando historial
            </Button>
          </form>
        </div>

        {history?.events && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium">
              <span>Eventos registrados ({history.events.length})</span>
              {history.plan?.status && <Badge variant="outline">{history.plan.status}</Badge>}
            </div>
            {history.events.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sin eventos en la bitácora de este plan.</p>
            ) : (
              <div className="space-y-1.5">
                {history.events.map((ev) => (
                  <div key={ev.id} className="rounded-md border border-border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <Badge variant="secondary" className="text-[10px] mr-2">{ev.eventType}</Badge>
                      <span>{ev.actionSummary || ev.reason || "Evento registrado"}</span>
                    </div>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {new Date(ev.createdAt).toLocaleString("es-MX")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
