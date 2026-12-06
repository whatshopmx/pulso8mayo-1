"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCents, statusBadgeClasses } from "@/lib/utils";
import { apiErrorMessage } from "@/lib/api/error";
import { CheckCircle2, ExternalLink, Loader2, Receipt, RefreshCw, AlertCircle } from "lucide-react";

interface PayrollRunSummary {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  employeeCount?: number;
  totalNet?: number;
  totalGross?: number;
}

interface PayslipRow {
  id: string;
  userId?: string;
  employeeName?: string;
  userName?: string;
  employeeRfc?: string | null;
  rfc?: string | null;
  curp?: string | null;
  grossPay?: number;
  totalPerceptions?: number;
  totalDeductions?: number;
  netPay?: number;
  cfdiStatus?: string | null;
  cfdiUuid?: string | null;
}

export function FiscalPayrollStampingPanel() {
  const [runs, setRuns] = useState<PayrollRunSummary[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(true);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [payslips, setPayslips] = useState<PayslipRow[]>([]);
  const [loadingPayslips, setLoadingPayslips] = useState(false);
  const [stampingId, setStampingId] = useState<string | null>(null);
  const [stampFeedback, setStampFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});

  const loadRuns = useCallback(async () => {
    setLoadingRuns(true);
    setRunsError(null);
    try {
      const res = await fetch("/api/payroll");
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setRunsError(apiErrorMessage(json, "No se pudieron consultar las corridas de nómina."));
        return;
      }
      const list: PayrollRunSummary[] = Array.isArray(json.data) ? json.data : [];
      setRuns(list);
      if (list.length > 0 && !selectedRunId) {
        setSelectedRunId(list[0].id);
      }
    } catch {
      setRunsError("Error de conexión al consultar corridas de nómina.");
    } finally {
      setLoadingRuns(false);
    }
  }, [selectedRunId]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!selectedRunId) {
      setPayslips([]);
      return;
    }
    let cancelled = false;
    setLoadingPayslips(true);
    fetch(`/api/payroll/${selectedRunId}/payslips`)
      .then((res) => res.json().catch(() => ({})))
      .then((json) => {
        if (cancelled) return;
        setPayslips(Array.isArray(json.data) ? json.data : []);
      })
      .catch(() => {
        if (!cancelled) setPayslips([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingPayslips(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRunId]);

  const selectedRun = runs.find((r) => r.id === selectedRunId) ?? null;

  const handleStampPayslip = async (p: PayslipRow) => {
    if (!selectedRun) return;
    const rfc = (p.employeeRfc || p.rfc || "").trim().toUpperCase();
    const nombre = (p.employeeName || p.userName || "").trim();
    const percepciones = Number(p.totalPerceptions ?? p.grossPay ?? 0);
    const deducciones = Number(p.totalDeductions ?? 0);
    const periodo = `${selectedRun.periodStart.slice(0, 10)}_${selectedRun.periodEnd.slice(0, 10)}`;

    if (!rfc || !nombre || percepciones <= 0) {
      setStampFeedback((prev) => ({
        ...prev,
        [p.id]: {
          ok: false,
          msg: "Falta RFC o percepciones válidas en el expediente del empleado.",
        },
      }));
      return;
    }

    setStampingId(p.id);
    try {
      const res = await fetch("/api/finance/fiscal/timbrar-nomina", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          empleadoRfc: rfc,
          empleadoNombre: nombre,
          empleadoCurp: p.curp || undefined,
          periodo,
          totalPercepciones: percepciones,
          totalDeducciones: deducciones,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setStampFeedback((prev) => ({
          ...prev,
          [p.id]: {
            ok: true,
            msg: json.data?.uuid ? `Timbrado (${json.data.uuid.slice(0, 8)}…)` : "Procesado por PAC",
          },
        }));
      } else {
        setStampFeedback((prev) => ({
          ...prev,
          [p.id]: { ok: false, msg: apiErrorMessage(json, "No se pudo timbrar el recibo.") },
        }));
      }
    } catch {
      setStampFeedback((prev) => ({
        ...prev,
        [p.id]: { ok: false, msg: "Error de conexión con el PAC." },
      }));
    } finally {
      setStampingId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <Receipt className="w-4 h-4 text-primary" />
            Timbrado desde Corridas de Nómina
          </CardTitle>
          <CardDescription className="text-xs mt-0.5">
            Selecciona una corrida calculada en Nómina para timbrar los recibos sin recapturar RFC ni importes.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild className="h-8 text-xs gap-1.5">
            <Link href="/dashboard/labor/payroll">
              Ir a Nómina <ExternalLink className="w-3 h-3" />
            </Link>
          </Button>
          <Button variant="ghost" size="sm" onClick={loadRuns} disabled={loadingRuns} className="h-8 px-2">
            <RefreshCw className={`w-3.5 h-3.5 ${loadingRuns ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadingRuns ? (
          <div className="py-8 flex items-center justify-center text-xs text-muted-foreground gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Cargando corridas de nómina...
          </div>
        ) : runsError ? (
          <div className="flex items-center gap-2 text-xs text-destructive py-4">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{runsError}</span>
          </div>
        ) : runs.length === 0 ? (
          <div className="py-6 text-center space-y-2 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">No hay corridas de nómina registradas todavía.</p>
            <p>
              Calcula y aprueba tu primera nómina en{" "}
              <Link href="/dashboard/labor/payroll" className="text-primary hover:underline">
                Nómina
              </Link>{" "}
              para timbrar recibos en lote sin capturar empleado por empleado.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {runs.slice(0, 6).map((run) => {
                const active = run.id === selectedRunId;
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => setSelectedRunId(run.id)}
                    className={`px-3 py-1.5 rounded-md border text-xs transition-colors text-left ${
                      active
                        ? "border-primary bg-primary/10 text-primary font-semibold"
                        : "border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted/40"
                    }`}
                  >
                    <div>
                      {run.periodStart?.slice(0, 10)} → {run.periodEnd?.slice(0, 10)}
                    </div>
                    <div className="text-[11px] opacity-80">
                      {run.status}
                      {typeof run.employeeCount === "number" ? ` · ${run.employeeCount} emp.` : ""}
                    </div>
                  </button>
                );
              })}
            </div>

            {loadingPayslips ? (
              <div className="py-6 flex items-center justify-center text-xs text-muted-foreground gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Cargando recibos de la corrida...
              </div>
            ) : payslips.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                Esta corrida no tiene recibos generados.
              </p>
            ) : (
              <div className="border rounded-md overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="text-xs bg-muted/40">
                      <TableHead>Empleado</TableHead>
                      <TableHead>RFC</TableHead>
                      <TableHead className="text-right">Percepciones</TableHead>
                      <TableHead className="text-right">Deducciones</TableHead>
                      <TableHead className="text-right">Neto</TableHead>
                      <TableHead>CFDI</TableHead>
                      <TableHead className="text-right">Acción</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payslips.map((p) => {
                      const fb = stampFeedback[p.id];
                      const isStamped = p.cfdiStatus === "TIMBRADO" || Boolean(p.cfdiUuid) || Boolean(fb?.ok);
                      const rfc = p.employeeRfc || p.rfc || "Sin RFC";
                      const percepciones = Number(p.totalPerceptions ?? p.grossPay ?? 0);
                      const deducciones = Number(p.totalDeductions ?? 0);
                      const neto = Number(p.netPay ?? Math.max(0, percepciones - deducciones));
                      return (
                        <TableRow key={p.id} className="text-xs">
                          <TableCell className="font-medium">
                            {p.employeeName || p.userName || "Empleado"}
                          </TableCell>
                          <TableCell className="font-mono text-[11px] text-muted-foreground">
                            {rfc}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCents(percepciones)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCents(deducciones)}
                          </TableCell>
                          <TableCell className="text-right font-semibold tabular-nums">
                            {formatCents(neto)}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={`text-[10px] ${statusBadgeClasses(isStamped ? "success" : "warning")}`}
                            >
                              {isStamped ? "TIMBRADO" : p.cfdiStatus || "PENDIENTE"}
                            </Badge>
                            {fb && !fb.ok && (
                              <p className="text-[11px] text-destructive mt-0.5">{fb.msg}</p>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {isStamped ? (
                              <span className="inline-flex items-center gap-1 text-success text-xs">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Listo
                              </span>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                disabled={stampingId === p.id}
                                onClick={() => handleStampPayslip(p)}
                              >
                                {stampingId === p.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin mr-1" />
                                ) : null}
                                Timbrar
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
          </>
        )}
      </CardContent>
    </Card>
  );
}
