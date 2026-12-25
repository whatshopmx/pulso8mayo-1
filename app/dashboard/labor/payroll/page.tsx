"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { 
  Loader2, 
  CheckCircle, 
  Calculator, 
  ShieldAlert, 
  UserX, 
  FileCheck2,
  Building2,
  Receipt,
  FileText
} from "lucide-react";
import { format, endOfMonth, subMonths } from "date-fns";
import { es } from "date-fns/locale";
import { useToast } from "@/hooks/use-toast";
import { formatCents } from "@/lib/utils";
import { parseCivilDate } from "@/lib/business-date";
import { useBranch } from "@/lib/branch-context";
import { useRequireRole } from "@/hooks/use-session";
import { AguinaldoCard } from "@/components/labor/aguinaldo-card";
import { DateInput } from "@/components/ui/date-input";

interface PayrollRun {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  createdAt: string;
}

interface Payslip {
  id: string;
  userId: string;
  userName: string;
  baseSalaryCents: number;
  propinasCents: number;
  holidayPayCents?: number;
  overtimePayCents?: number;
  isrRetenidoCents?: number;
  imssObreroCents?: number;
  totalPercepcionesCents: number;
  totalDeduccionesCents?: number;
  netPayCents?: number;
  cfdiUuid?: string;
  cfdiStatus: string;
}

interface ValidationData {
  canStamp: boolean;
  totalActiveEmployees: number;
  verifiedEmployees: number;
  blockingErrorsCount: number;
  validationErrors: Array<{
    userId: string;
    employeeName: string;
    error: string;
    code: string;
    severity: "BLOCKING" | "WARNING";
  }>;
  financialSummary: {
    totalGrossSalaryCents: number;
    totalTipsCents: number;
    totalEmployerSocialSecurityCents: number;
    totalRealLaborCostCents: number;
  };
}

export default function PayrollPage() {
  const { loading: authLoading, hasAccess } = useRequireRole(["SUPER_ADMIN", "OWNER", "ADMIN"]);
  // F03: la sucursal la gobierna el selector global del encabezado.
  const {
    selectedBranchId,
    selectedBranch: activeBranch,
    isBranchScoped,
  } = useBranch();

  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [loading, setLoading] = useState(true);
  
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [validating, setValidating] = useState(false);
  const [validationData, setValidationData] = useState<ValidationData | null>(null);
  const [running, setRunning] = useState(false);

  // Payslip detail modal
  const [selectedRun, setSelectedRun] = useState<PayrollRun | null>(null);
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [loadingPayslips, setLoadingPayslips] = useState(false);
  
  const { toast } = useToast();

  const fetchRuns = useCallback(async () => {
    try {
      const res = await fetch("/api/payroll");
      const data = await res.json();
      if (res.ok && data.success) {
        setRuns(data.data || []);
      }
    } catch (err) {
      console.error("Error fetching payroll runs:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  // Preset helpers for Mexican payroll cycles
  const applyPreset = (preset: "Q1" | "Q2" | "PREV_Q" | "LAST_WEEK") => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();

    if (preset === "Q1") {
      const start = new Date(year, month, 1);
      const end = new Date(year, month, 15);
      setStartDate(format(start, "yyyy-MM-dd"));
      setEndDate(format(end, "yyyy-MM-dd"));
    } else if (preset === "Q2") {
      const start = new Date(year, month, 16);
      const end = endOfMonth(now);
      setStartDate(format(start, "yyyy-MM-dd"));
      setEndDate(format(end, "yyyy-MM-dd"));
    } else if (preset === "PREV_Q") {
      const currentDay = now.getDate();
      if (currentDay <= 15) {
        const prevMonth = subMonths(now, 1);
        const start = new Date(prevMonth.getFullYear(), prevMonth.getMonth(), 16);
        const end = endOfMonth(prevMonth);
        setStartDate(format(start, "yyyy-MM-dd"));
        setEndDate(format(end, "yyyy-MM-dd"));
      } else {
        const start = new Date(year, month, 1);
        const end = new Date(year, month, 15);
        setStartDate(format(start, "yyyy-MM-dd"));
        setEndDate(format(end, "yyyy-MM-dd"));
      }
    } else if (preset === "LAST_WEEK") {
      const end = new Date();
      const start = new Date();
      start.setDate(start.getDate() - 7);
      setStartDate(format(start, "yyyy-MM-dd"));
      setEndDate(format(end, "yyyy-MM-dd"));
    }
    setValidationData(null);
  };

  const handleValidate = async () => {
    if (!startDate || !endDate) {
      toast({
        title: "Fechas requeridas",
        description: "Ingresa la fecha de inicio y fin del periodo a validar.",
        variant: "destructive",
      });
      return;
    }

    setValidating(true);
    try {
      const res = await fetch("/api/payroll/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          startDate, 
          endDate,
          branchId: selectedBranchId ?? undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setValidationData(data.data);
        if (data.data.canStamp) {
          toast({
            title: "Auditoría de Checador Aprobada",
            description: `Se verificaron ${data.data.verifiedEmployees} empleados sin incidencias bloqueantes.`,
          });
        } else {
          toast({
            title: "Incidencias Detectadas",
            description: `Se encontraron ${data.data.blockingErrorsCount} errores que bloquean el timbrado.`,
            variant: "destructive",
          });
        }
      } else {
        throw new Error(data.error?.message || "Error al validar nómina");
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Error al validar nómina";
      toast({
        title: "Error de Validación",
        description: message,
        variant: "destructive",
      });
    } finally {
      setValidating(false);
    }
  };

  const handleRunPayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!startDate || !endDate) return;

    // F11: timbrar exige una auditoría vigente y aprobada. La UI ya
    // deshabilita el botón; esta guarda cubre el submit por teclado o un
    // cambio de fechas que invalidó la validación.
    if (!validationData?.canStamp) {
      toast({
        title: "Validación requerida",
        description: "Ejecuta la auditoría de checador y resuelve los bloqueos antes de timbrar.",
        variant: "destructive",
      });
      return;
    }
    
    setRunning(true);
    try {
      const res = await fetch("/api/payroll/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          startDate, 
          endDate,
          branchId: selectedBranchId ?? undefined,
        })
      });
      const data = await res.json();
      
      if (!res.ok || !data.success) {
        throw new Error(data.error?.message || "Error ejecutando nómina");
      }
      
      const hasErrors = data.data.results?.some((r: { success?: boolean }) => !r.success);
      
      if (hasErrors) {
        toast({
          title: "Proceso completado con advertencias",
          description: "Algunos recibos presentaron advertencias fiscales.",
          variant: "destructive"
        });
      } else {
        toast({
          title: "Nómina timbrada exitosamente",
          description: "Los recibos CFDI 4.0 han sido generados y sellados.",
        });
      }
      
      fetchRuns();
      setValidationData(null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Error ejecutando nómina";
      toast({
        title: "Bloqueo de Ejecución",
        description: message,
        variant: "destructive"
      });
    } finally {
      setRunning(false);
    }
  };

  const handleOpenDetails = async (run: PayrollRun) => {
    setSelectedRun(run);
    setLoadingPayslips(true);
    try {
      const res = await fetch(`/api/payroll/${run.id}/payslips`);
      const data = await res.json();
      if (res.ok && data.success) {
        setPayslips(data.data || []);
      } else {
        setPayslips([]);
      }
    } catch (err) {
      console.error("Error fetching payslips:", err);
      setPayslips([]);
    } finally {
      setLoadingPayslips(false);
    }
  };

  if (authLoading || !hasAccess) {
    return null;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Nómina y Timbrado (CFDI 4.0)</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          Auditoría de checador, cálculo de propinas (Art. 346 LFT), carga patronal IMSS/ISN y timbrado fiscal
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Payroll Form */}
        <Card className="md:col-span-1 border border-border bg-card">
          <CardHeader className="p-4 border-b border-border">
            <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
              <Calculator className="h-4 w-4 text-primary" />
              Nuevo Cálculo de Periodo
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Selecciona el periodo y valida antes de timbrar
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 space-y-4">
            {/* Quincenal Presets */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Atajos de Periodo (México)</Label>
              <div className="grid grid-cols-2 gap-1.5">
                <Button 
                  type="button" 
                  variant="outline" 
                  size="sm" 
                  className="h-9 text-xs font-medium"
                  onClick={() => applyPreset("Q1")}
                >
                  1ª Quincena (1-15)
                </Button>
                <Button 
                  type="button" 
                  variant="outline" 
                  size="sm" 
                  className="h-9 text-xs font-medium"
                  onClick={() => applyPreset("Q2")}
                >
                  2ª Quincena (16-Fin)
                </Button>
                <Button 
                  type="button" 
                  variant="outline" 
                  size="sm" 
                  className="h-9 text-xs font-medium"
                  onClick={() => applyPreset("PREV_Q")}
                >
                  Quincena Anterior
                </Button>
                <Button 
                  type="button" 
                  variant="outline" 
                  size="sm" 
                  className="h-9 text-xs font-medium"
                  onClick={() => applyPreset("LAST_WEEK")}
                >
                  Semana Pasada
                </Button>
              </div>
            </div>

            <form onSubmit={handleRunPayroll} className="space-y-3.5">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-foreground">Sucursal</Label>
                <div
                  className="flex h-8 items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 text-xs text-foreground"
                  title="El alcance lo define el selector de sucursal del encabezado"
                >
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">
                    {activeBranch?.name ?? (isBranchScoped ? "Sin sucursal asignada" : "Todas las sucursales")}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs font-medium text-foreground">Fecha Inicio</Label>
                  <DateInput
                    className="h-8 text-xs font-mono"
                    value={startDate}
                    onValueChange={(v) => {
                      setStartDate(v);
                      setValidationData(null);
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-medium text-foreground">Fecha Fin</Label>
                  <DateInput
                    className="h-8 text-xs font-mono"
                    value={endDate}
                    onValueChange={(v) => {
                      setEndDate(v);
                      setValidationData(null);
                    }}
                  />
                </div>
              </div>
              
              <Button 
                type="button" 
                variant="outline" 
                className="w-full text-xs font-semibold gap-1.5 h-8"
                onClick={handleValidate}
                disabled={validating || !startDate || !endDate}
              >
                {validating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                    Auditando Checador...
                  </>
                ) : (
                  <>
                    <FileCheck2 className="h-3.5 w-3.5 text-primary" />
                    1. Validar Pre-Timbrado & Checador
                  </>
                )}
              </Button>

              {/* Validation Summary */}
              {validationData && (
                <div className="space-y-3 pt-2 border-t border-border text-xs">
                  <div className="flex items-center justify-between font-semibold">
                    <span>Resultado Auditoría:</span>
                    {validationData.canStamp ? (
                      <Badge className="bg-success/10 text-success-text border-0 text-xs font-medium">
                        <CheckCircle className="mr-1 h-3 w-3 text-success-text" /> Aprobada para Timbrar
                      </Badge>
                    ) : (
                      <Badge variant="destructive" className="text-xs font-medium gap-1">
                        <ShieldAlert className="h-3 w-3" /> {validationData.blockingErrorsCount} Bloqueos
                      </Badge>
                    )}
                  </div>

                  <div className="bg-muted/40 p-2.5 rounded-lg space-y-1.5 border border-border">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Empleados Activos:</span>
                      <span className="font-mono font-semibold">{validationData.totalActiveEmployees}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Verificados sin Incidencia:</span>
                      <span className="font-mono font-semibold text-success-text">
                        {validationData.verifiedEmployees} / {validationData.totalActiveEmployees}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-1">
                      <span className="text-muted-foreground">Sueldo Bruto:</span>
                      <span className="font-mono font-medium">{formatCents(validationData.financialSummary.totalGrossSalaryCents)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Propinas Auditadas (Art. 346):</span>
                      <span className="font-mono font-medium text-primary">+{formatCents(validationData.financialSummary.totalTipsCents)}</span>
                    </div>
                    <div className="flex justify-between text-warning-text font-medium">
                      <span>Carga Social Patronal (~35%):</span>
                      <span className="font-mono">+{formatCents(validationData.financialSummary.totalEmployerSocialSecurityCents)}</span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-1 font-bold text-foreground">
                      <span>Costo Laboral Total:</span>
                      <span className="font-mono text-primary">{formatCents(validationData.financialSummary.totalRealLaborCostCents)}</span>
                    </div>
                  </div>

                  {validationData.validationErrors.length > 0 && (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      <p className="font-semibold text-destructive flex items-center gap-1">
                        <UserX className="h-3.5 w-3.5" /> Incidencias del Checador / RFC:
                      </p>
                      {validationData.validationErrors.map((err, i) => (
                        <div key={i} className="bg-destructive/10 p-1.5 rounded border border-destructive/20 text-xs leading-tight">
                          <span className="font-bold">{err.employeeName}:</span> {err.error}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <Button 
                type="submit" 
                className="w-full text-xs font-semibold h-9" 
                disabled={running || !validationData?.canStamp}
                title={!validationData?.canStamp ? "Primero valida el periodo y resuelve los bloqueos" : undefined}
              >
                {running ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Procesando y Timbrando CFDI...
                  </>
                ) : (
                  "2. Ejecutar y Timbrar Nómina"
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* History Table */}
        <Card className="md:col-span-2 border border-border bg-card">
          <CardHeader className="p-4 border-b border-border">
            <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
              <Receipt className="h-4 w-4 text-primary" />
              Historial de Nóminas y Timbrado
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Registros de toda la empresa y estado del timbrado fiscal ante el SAT. El alcance
              de sucursal aplica al cálculo y a la validación, no al historial.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4">
            {loading ? (
              <div className="flex flex-col items-center justify-center p-12 space-y-2">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
                <p className="text-xs text-muted-foreground">Cargando historial de nóminas...</p>
              </div>
            ) : runs.length === 0 ? (
              <div className="text-center p-12 border border-dashed rounded-md text-xs text-muted-foreground">
                No hay nóminas generadas.
              </div>
            ) : (
              <div className="rounded-md border border-border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead className="text-xs">Periodo</TableHead>
                      <TableHead className="text-xs">Fecha Ejecución</TableHead>
                      <TableHead className="text-xs">Estado CFDI</TableHead>
                      <TableHead className="text-xs text-right">Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {runs.map((run) => (
                      <TableRow key={run.id} className="hover:bg-muted/30">
                        <TableCell className="text-xs font-semibold font-mono">
                          {format(parseCivilDate(run.periodStart), "dd MMM", { locale: es })} - {" "}
                          {format(parseCivilDate(run.periodEnd), "dd MMM yyyy", { locale: es })}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground font-mono">
                          {format(new Date(run.createdAt), "dd MMM yyyy HH:mm", { locale: es })}
                        </TableCell>
                        <TableCell className="text-xs">
                          {run.status === 'COMPLETED' ? (
                            <Badge className="bg-success/10 text-success-text border-0 text-xs font-medium">
                              <CheckCircle className="mr-1 h-3 w-3 text-success-text" /> Exitoso
                            </Badge>
                          ) : run.status === 'COMPLETED_WITH_ERRORS' ? (
                            <Badge variant="destructive" className="text-xs font-medium">
                              Con Errores
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs">{run.status}</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-right">
                          <Button 
                            variant="ghost" 
                            size="sm" 
                            className="h-7 text-xs"
                            onClick={() => handleOpenDetails(run)}
                          >
                            Ver Detalles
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
      </div>

      <AguinaldoCard
        branchId={selectedBranchId}
        branchName={activeBranch?.name ?? (isBranchScoped ? "Sin sucursal asignada" : null)}
      />

      {/* Payslip Details Modal */}
      <Dialog open={!!selectedRun} onOpenChange={(open) => !open && setSelectedRun(null)}>
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <FileText className="h-4 w-4 text-primary" />
              {selectedRun?.status === "COMPLETED"
                ? "Recibos de Nómina Timbrados"
                : selectedRun?.status === "COMPLETED_WITH_ERRORS"
                  ? "Recibos de Nómina con Errores"
                  : selectedRun?.status === "DRAFT"
                    ? "Recibos de Nómina · Borrador"
                    : "Recibos de Nómina"}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {selectedRun && (
                <>
                  Periodo: {format(parseCivilDate(selectedRun.periodStart), "dd MMM yyyy", { locale: es })} al{" "}
                  {format(parseCivilDate(selectedRun.periodEnd), "dd MMM yyyy", { locale: es })}
                  {" · "}Estado de la corrida: {selectedRun.status}
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {loadingPayslips ? (
            <div className="flex flex-col items-center justify-center p-8 space-y-2">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <p className="text-xs text-muted-foreground">Cargando recibos de la corrida...</p>
            </div>
          ) : payslips.length === 0 ? (
            <div className="p-8 text-center border border-dashed rounded-lg text-xs text-muted-foreground">
              No se encontraron recibos asociados a esta corrida.
            </div>
          ) : (
            <div className="rounded-md border border-border overflow-x-auto max-h-96">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40">
                    <TableHead className="text-xs">Empleado</TableHead>
                    <TableHead className="text-xs text-right">Sueldo Base</TableHead>
                    <TableHead className="text-xs text-right">Horas Extra</TableHead>
                    <TableHead className="text-xs text-right">Propinas</TableHead>
                    <TableHead className="text-xs text-right">Percepciones</TableHead>
                    <TableHead className="text-xs text-right">ISR / IMSS</TableHead>
                    <TableHead className="text-xs text-right">Neto a Pagar</TableHead>
                    <TableHead className="text-xs text-center">Estado Fiscal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payslips.map((p) => {
                    const deducciones = p.totalDeduccionesCents ?? ((p.isrRetenidoCents ?? 0) + (p.imssObreroCents ?? 0));
                    const neto = p.netPayCents ?? Math.max(0, p.totalPercepcionesCents - deducciones);
                    return (
                    <TableRow key={p.id} className="hover:bg-muted/30">
                      <TableCell className="text-xs font-semibold">{p.userName}</TableCell>
                      <TableCell className="text-xs font-mono text-right">{formatCents(p.baseSalaryCents)}</TableCell>
                      <TableCell className="text-xs font-mono text-right">
                        {(p.overtimePayCents ?? 0) > 0 ? `+${formatCents(p.overtimePayCents ?? 0)}` : "—"}
                      </TableCell>
                      <TableCell className="text-xs font-mono text-right text-primary">+{formatCents(p.propinasCents)}</TableCell>
                      <TableCell className="text-xs font-mono text-right">{formatCents(p.totalPercepcionesCents)}</TableCell>
                      <TableCell className="text-xs font-mono text-right text-destructive">
                        {deducciones > 0 ? `-${formatCents(deducciones)}` : "—"}
                      </TableCell>
                      <TableCell className="text-xs font-mono text-right font-bold">{formatCents(neto)}</TableCell>
                      <TableCell className="text-xs text-center">
                        {p.cfdiStatus === "STAMPED" ? (
                          <Badge className="bg-success/10 text-success-text border-0 text-xs" title={p.cfdiUuid || undefined}>
                            <CheckCircle className="h-3 w-3 mr-1 text-success-text" /> Sellado SAT
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-xs">
                            {p.cfdiStatus || "PENDIENTE"}
                          </Badge>
                        )}
                      </TableCell>
                    </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
