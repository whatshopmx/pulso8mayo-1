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
import { formatCents } from "@/lib/utils";
import { AlertCircle, CheckCircle2, Lock, RefreshCw } from "lucide-react";

interface FrozenBranchEntry {
  branchId: string;
  branchName: string;
  salesCents: number;
  foodCostCents: number;
  wasteCents: number;
  laborCostCents: number;
  laborSource: string;
  operatingExpensesCents: number;
  commissionsCents: number;
  operatingProfitCents: number;
  weakestSource: string;
}

interface FrozenPeriodResponse {
  version: number;
  state: string;
  provisionality: string;
  payload: {
    year: number;
    month: number;
    frozenAt: string;
    laborConsistentWithApprovedPayroll: boolean;
    branches: FrozenBranchEntry[];
  } | null;
}

const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

export function PnlFrozenPanel() {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [frozen, setFrozen] = useState<FrozenPeriodResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/finance/pnl/frozen?year=${year}&month=${month}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo consultar el P&L congelado.");
        setFrozen(null);
        return;
      }
      const data = json?.data ?? json;
      setFrozen(data?.frozen ?? null);
    } catch {
      setError("Error de red al consultar el P&L congelado.");
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <Lock className="h-4 w-4 text-muted-foreground" />
            P&amp;L Congelado por Cierre
          </CardTitle>
          <CardDescription>
            Lectura inmutable de snapshots cerrados sin recalcular contra movimientos operativos posteriores.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Mes del cierre"
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            {MONTHS.map((label, idx) => (
              <option key={label} value={idx + 1}>
                {label}
              </option>
            ))}
          </select>
          <input
            aria-label="Año del cierre"
            type="number"
            min={2020}
            max={2035}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="h-8 w-20 rounded-md border border-input bg-background px-2 text-xs tabular-nums"
          />
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Consultar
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

        {!loading && !error && !frozen && (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            No existe un cierre congelado para {MONTHS[month - 1]} {year}. El período permanece abierto o sin snapshot.
          </div>
        )}

        {frozen && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="outline">Versión v{frozen.version}</Badge>
              <Badge variant="secondary">{frozen.state}</Badge>
              <Badge variant="outline">{frozen.provisionality}</Badge>
              {frozen.payload?.laborConsistentWithApprovedPayroll && (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Nómina alineada a snapshot aprobado
                </span>
              )}
              {frozen.payload?.frozenAt && (
                <span className="text-muted-foreground ml-auto tabular-nums">
                  Congelado: {new Date(frozen.payload.frozenAt).toLocaleString("es-MX")}
                </span>
              )}
            </div>

            {frozen.payload?.branches?.length ? (
              <div className="overflow-x-auto rounded-md border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Sucursal</TableHead>
                      <TableHead className="text-right">Ventas</TableHead>
                      <TableHead className="text-right">Insumos + Merma</TableHead>
                      <TableHead className="text-right">Mano de obra</TableHead>
                      <TableHead className="text-right">Gastos + Comisiones</TableHead>
                      <TableHead className="text-right">Resultado</TableHead>
                      <TableHead>Fuente</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {frozen.payload.branches.map((b) => (
                      <TableRow key={b.branchId}>
                        <TableCell className="font-medium text-xs">{b.branchName}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{formatCents(b.salesCents)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {formatCents(b.foodCostCents + b.wasteCents)}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{formatCents(b.laborCostCents)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {formatCents(b.operatingExpensesCents + b.commissionsCents)}
                        </TableCell>
                        <TableCell className="text-right text-xs font-semibold tabular-nums">
                          {formatCents(b.operatingProfitCents)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">
                            {b.weakestSource}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                El cierre v{frozen.version} no contiene desglose por sucursal.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
