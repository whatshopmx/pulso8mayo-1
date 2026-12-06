"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ErrorState } from "@/components/shared/error-state";
import { authClient } from "@/lib/auth-client";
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
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { Thermometer, AlertTriangle, CheckCircle } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";

interface TemperatureMonitorProps {
  period?: string;
  branchId?: string;
}

interface TemperatureStats {
  totalReadings: number;
  complianceRate: number;
  violationsToday: number;
}

interface BranchTemperatureSummary {
  branchId: string;
  branchName: string;
  totalReadings: number;
  compliantReadings: number;
  complianceRate: number;
  lastReading: {
    value: number;
    timestamp: string;
    location: string;
  } | null;
}

interface TrendPoint {
  date: string;
  total: number;
  violations: number;
}

interface Violation {
  id: string;
  branchName: string;
  readingValue: number;
  unit: string;
  location: string;
  minThreshold: number | null;
  maxThreshold: number | null;
  timestamp: string;
}

interface TemperatureData {
  summary: TemperatureStats;
  byBranch?: BranchTemperatureSummary[];
  trend: TrendPoint[];
  recentViolations: Violation[];
}

export function TemperatureMonitor({ period = "30d", branchId }: TemperatureMonitorProps) {
  const { data: session } = authClient.useSession();
  const query = useQuery({
    queryKey: ["operations", "temperature", session?.user.id, branchId ?? "all", period],
    enabled: Boolean(session?.user.id),
    queryFn: async ({ signal }): Promise<TemperatureData> => {
      const params = new URLSearchParams({ period });
      if (branchId && branchId !== "all") params.set("branchId", branchId);
      const response = await fetch(`/api/analytics/temperature-monitoring?${params}`, { signal });
      if (!response.ok) throw new Error("No se pudieron cargar las temperaturas.");
      const result = await response.json();
      if (!result.summary || !Array.isArray(result.trend) || !Array.isArray(result.recentViolations)) {
        throw new Error("La información de temperatura no es válida.");
      }
      return result;
    },
  });
  const data = query.data;
  const loading = query.isPending;

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="animate-pulse">
              <CardContent className="p-6">
                <div className="h-16 bg-muted rounded" />
              </CardContent>
            </Card>
          ))}
        </div>
        <Card>
          <CardContent className="p-6">
            <div className="h-[250px] bg-muted rounded" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (query.isError) {
    return (
      <ErrorState
        message="No se pudieron cargar las temperaturas. Vuelve a intentarlo."
        onRetry={() => void query.refetch()}
      />
    );
  }

  const byBranch = Array.isArray(data?.byBranch) ? data.byBranch : [];
  const branchesWithoutReadings = byBranch.filter((b) => b.totalReadings === 0).length;

  if (!data || !data.summary || (data.summary.totalReadings === 0 && byBranch.length === 0)) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
          <Thermometer className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            Sin lecturas de temperatura en este período y alcance de sucursales.
          </p>
          <Button variant="outline" size="sm" asChild>
            <Link href="/dashboard/execute">Registrar lectura de frío</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-md bg-info/10 text-info">
                <Thermometer className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Total lecturas</p>
                <p className="text-2xl font-bold tabular-nums">{data.summary.totalReadings.toLocaleString("es-MX")}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-md bg-success/10 text-success">
                <CheckCircle className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Cumplimiento NOM-251</p>
                <p className="text-2xl font-bold tabular-nums">
                  {data.summary.totalReadings > 0 ? `${data.summary.complianceRate.toFixed(1)}%` : "Sin datos"}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-md bg-destructive/10 text-destructive">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Fuera de rango hoy</p>
                <p className="text-2xl font-bold tabular-nums">{data.summary.violationsToday}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {byBranch.length > 0 && (
        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base font-semibold flex flex-wrap items-center gap-2">
                Cadena de frío por sucursal
                {branchesWithoutReadings > 0 && (
                  <Badge variant="outline" className="text-xs bg-warning/10 text-warning-text border-warning/30">
                    {branchesWithoutReadings} sin lectura en período
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                Última lectura registrada y porcentaje en rango NOM-251 por unidad.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
              <Link href="/dashboard/execute">Registrar lectura</Link>
            </Button>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sucursal</TableHead>
                    <TableHead className="text-right">Lecturas</TableHead>
                    <TableHead className="text-right">Cumplimiento</TableHead>
                    <TableHead>Última lectura</TableHead>
                    <TableHead>Estado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byBranch.map((b) => {
                    const hasReadings = b.totalReadings > 0;
                    const statusBadge = !hasReadings
                      ? { label: "Sin lectura", variant: "outline" as const, className: "bg-warning/10 text-warning-text border-warning/30" }
                      : b.complianceRate >= 95
                        ? { label: "En rango", variant: "secondary" as const, className: "" }
                        : { label: "Atención", variant: "destructive" as const, className: "" };
                    return (
                      <TableRow key={b.branchId}>
                        <TableCell className="text-xs font-medium">{b.branchName}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{b.totalReadings}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {hasReadings ? `${b.complianceRate.toFixed(1)}%` : "—"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {b.lastReading ? (
                            <span className="tabular-nums">
                              <strong className="text-foreground">{b.lastReading.value} °C</strong> · {b.lastReading.location}{" "}
                              ({formatDistanceToNow(new Date(b.lastReading.timestamp), { addSuffix: true, locale: es })})
                            </span>
                          ) : (
                            "Sin registro"
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusBadge.variant} className={`text-xs ${statusBadge.className}`}>
                            {statusBadge.label}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {data.summary.totalReadings > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Tendencia de lecturas y desviaciones</CardTitle>
          </CardHeader>
          <CardContent>
            {data.trend.length === 0 ? (
              <div className="flex items-center justify-center h-[250px] text-muted-foreground text-sm">
                Sin datos de tendencia
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <AreaChart data={data.trend}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis
                    dataKey="date"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                    className="text-muted-foreground"
                  />
                  <YAxis
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                    className="text-muted-foreground"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: "6px",
                      color: "var(--popover-foreground)",
                      fontSize: "12px",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Lecturas"
                    stroke="var(--chart-4)"
                    fill="var(--chart-4)"
                    fillOpacity={0.12}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="violations"
                    name="Fuera de rango"
                    stroke="var(--destructive)"
                    fill="var(--destructive)"
                    fillOpacity={0.2}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      )}

      {data.recentViolations.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-destructive" />
              Desviaciones recientes de temperatura
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="max-h-56 overflow-y-auto rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sucursal</TableHead>
                    <TableHead className="text-right">Lectura</TableHead>
                    <TableHead>Ubicación</TableHead>
                    <TableHead className="text-right">Límites</TableHead>
                    <TableHead>Hace</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.recentViolations.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell className="text-xs font-medium">{v.branchName}</TableCell>
                      <TableCell className="text-right text-xs font-semibold text-destructive tabular-nums">
                        {v.readingValue} °{v.unit.replace("°", "")}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{v.location}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                        {v.minThreshold !== null && v.maxThreshold !== null
                          ? `${v.minThreshold} – ${v.maxThreshold} °C`
                          : "—"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(v.timestamp), { addSuffix: true, locale: es })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
