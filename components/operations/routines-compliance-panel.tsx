"use client";

import Link from "next/link";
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
import { AlertCircle, CheckCircle2, ClipboardCheck, Eye, Play, RefreshCw } from "lucide-react";
import type { RoutineComplianceStatus } from "@/lib/services/operational-routine-compliance";

interface RoutineRow {
  scheduleId: string;
  branchId: string;
  branchName: string;
  templateId: string;
  title: string;
  shift: string | null;
  timeOfDay: string | null;
  assigneeName: string | null;
  executionId: string | null;
  complianceStatus: RoutineComplianceStatus;
  compliant: boolean;
  reasons: string[];
  completedAt: string | null;
  score: number | null;
}

interface ReviewQueueItem {
  executionId: string;
  branchId: string;
  branchName: string;
  title: string;
  assigneeName: string | null;
  completedAt: string | null;
  score: number | null;
}

interface ComplianceSummary {
  total: number;
  compliant: number;
  notExecuted: number;
  incomplete: number;
  missingEvidence: number;
  rejected: number;
  unverified: number;
}

const STATUS_META: Record<
  RoutineComplianceStatus,
  { label: string; variant: "secondary" | "outline" | "destructive"; className?: string }
> = {
  COMPLIANT: { label: "Cumplida y verificada", variant: "secondary" },
  UNVERIFIED: {
    label: "Por verificar",
    variant: "outline",
    className: "bg-warning/10 text-warning-text border-warning/30",
  },
  NOT_EXECUTED: { label: "Sin ejecutar", variant: "outline" },
  INCOMPLETE: {
    label: "Incompleta",
    variant: "outline",
    className: "bg-warning/10 text-warning-text border-warning/30",
  },
  MISSING_EVIDENCE: { label: "Sin evidencia", variant: "destructive" },
  REJECTED: { label: "Rechazada", variant: "destructive" },
  SCOPE_MISMATCH: { label: "Fuera de sucursal", variant: "destructive" },
};

export function RoutinesCompliancePanel({ branchId }: { branchId: string }) {
  const showBranchColumn = !branchId || branchId === "all";
  const [summary, setSummary] = useState<ComplianceSummary | null>(null);
  const [routines, setRoutines] = useState<RoutineRow[]>([]);
  const [reviewQueue, setReviewQueue] = useState<ReviewQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = branchId && branchId !== "all" ? `?branchId=${encodeURIComponent(branchId)}` : "";
      const res = await fetch(`/api/operations/routines-compliance${qs}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo consultar el cumplimiento de rutinas.");
        return;
      }
      const data = json?.data ?? json;
      setSummary(data?.summary ?? null);
      setRoutines(Array.isArray(data?.routines) ? data.routines : []);
      setReviewQueue(Array.isArray(data?.reviewQueue) ? data.reviewQueue : []);
    } catch {
      setError("Error de red al consultar cumplimiento operativo.");
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const issuesCount = summary
    ? summary.incomplete + summary.missingEvidence + summary.rejected + summary.notExecuted
    : 0;

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex flex-wrap items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
            Cumplimiento de rutinas hoy y cola de revisión
            {reviewQueue.length > 0 && (
              <Badge variant="outline" className="text-xs bg-warning/10 text-warning-text border-warning/30">
                {reviewQueue.length} por verificar
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            Evaluación estricta OPE-03: una rutina solo acredita cumplimiento con ejecución completa, evidencia y verificación independiente.
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs">
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Actualizar
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {summary && summary.total > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-md border border-border bg-muted/20 p-3">
              <p className="text-xs text-muted-foreground">Cumplidas</p>
              <p className="text-xl font-bold tabular-nums text-foreground">
                {summary.compliant} <span className="text-xs font-normal text-muted-foreground">/ {summary.total}</span>
              </p>
            </div>
            <div className="rounded-md border border-border bg-muted/20 p-3">
              <p className="text-xs text-muted-foreground">Por verificar</p>
              <p className="text-xl font-bold tabular-nums text-foreground">{summary.unverified}</p>
            </div>
            <div className="rounded-md border border-border bg-muted/20 p-3">
              <p className="text-xs text-muted-foreground">Sin evidencia / Rechazadas</p>
              <p className="text-xl font-bold tabular-nums text-destructive">
                {summary.missingEvidence + summary.rejected}
              </p>
            </div>
            <div className="rounded-md border border-border bg-muted/20 p-3">
              <p className="text-xs text-muted-foreground">Pendientes o sin ejecutar</p>
              <p className="text-xl font-bold tabular-nums text-foreground">
                {summary.notExecuted + summary.incomplete}
              </p>
            </div>
          </div>
        )}

        {reviewQueue.length > 0 && (
          <div className="rounded-md border border-border bg-muted/20 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-foreground">
                Cola de revisión del supervisor ({reviewQueue.length})
              </h4>
              <span className="text-xs text-muted-foreground">
                Requieren verificación por un responsable distinto al ejecutor
              </span>
            </div>
            <div className="divide-y divide-border rounded-md border border-border bg-background">
              {reviewQueue.slice(0, 6).map((item) => (
                <div key={item.executionId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">{item.title}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {showBranchColumn ? `${item.branchName} · ` : ""}
                      {item.assigneeName || "Sin responsable"}
                      {item.score !== null ? ` · Calificación ${item.score}%` : ""}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
                    <Link href={`/dashboard/workflows/review/${item.executionId}`}>
                      <Eye className="h-3.5 w-3.5 mr-1.5" />
                      Revisar
                    </Link>
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {!loading && routines.length === 0 ? (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            Sin rutinas programadas para hoy en el alcance seleccionado.
          </div>
        ) : routines.length > 0 ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  {showBranchColumn && <TableHead>Sucursal</TableHead>}
                  <TableHead>Rutina</TableHead>
                  <TableHead>Turno / Hora</TableHead>
                  <TableHead>Estado OPE-03</TableHead>
                  <TableHead className="text-right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {routines.slice(0, 20).map((r) => {
                  const meta = STATUS_META[r.complianceStatus] ?? {
                    label: r.complianceStatus,
                    variant: "outline" as const,
                  };
                  return (
                    <TableRow key={`${r.branchId}:${r.scheduleId}`}>
                      {showBranchColumn && (
                        <TableCell className="text-xs font-medium">{r.branchName}</TableCell>
                      )}
                      <TableCell className="text-xs">
                        <div className="font-medium text-foreground">{r.title}</div>
                        {r.reasons.length > 0 && !r.compliant && (
                          <div className="text-xs text-muted-foreground">{r.reasons[0]}</div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                        {r.shift || "Turno"} {r.timeOfDay ? `· ${r.timeOfDay}` : ""}
                      </TableCell>
                      <TableCell>
                        <Badge variant={meta.variant} className={`text-xs ${meta.className ?? ""}`}>
                          {r.compliant && <CheckCircle2 className="h-3 w-3 mr-1" />}
                          {meta.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {r.executionId ? (
                          r.complianceStatus === "UNVERIFIED" || r.complianceStatus === "COMPLIANT" || r.complianceStatus === "REJECTED" ? (
                            <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
                              <Link href={`/dashboard/workflows/review/${r.executionId}`}>
                                <Eye className="h-3.5 w-3.5 mr-1" />
                                Revisar
                              </Link>
                            </Button>
                          ) : (
                            <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
                              <Link href={`/dashboard/workflows/${r.executionId}/execute`}>
                                <Play className="h-3.5 w-3.5 mr-1" />
                                Continuar
                              </Link>
                            </Button>
                          )
                        ) : (
                          <Button variant="ghost" size="sm" className="h-8 text-xs" asChild>
                            <Link href="/dashboard/workflows">Ir a hoy</Link>
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : null}

        {!loading && summary && summary.total > 0 && issuesCount === 0 && reviewQueue.length === 0 && (
          <p className="text-xs text-muted-foreground">
            Todas las rutinas programadas de hoy están completas y verificadas.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
