"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CATALOGO_OPERATIVO } from "@/lib/company/operating-policy-catalog";
import { apiErrorMessage } from "@/lib/api/error";

type Entry = { id: string; fieldName: string; oldValue: unknown; newValue: unknown;
  reason: string | null; performedAt: string; userName: string | null };
const labels: Record<string, string> = {
  "company.name": "Nombre de la empresa", "company.taxId": "RFC de la empresa",
  foodCostTargetPercent: "Objetivo de costo de alimentos", foodCostWarnPercent: "Precaución de costo de alimentos",
  laborCostTargetPercent: "Objetivo de costo laboral", laborCostWarnPercent: "Precaución de costo laboral",
  healthyMarginTargetPercent: "Objetivo de margen", healthyMarginWarnPercent: "Precaución de margen",
  mermaVarianceThresholdPct: "Tolerancia de merma", vatRatePercent: "IVA estimado",
  laborBurdenFactorPercent: "Carga laboral", payrollStateTaxPercent: "Impuesto estatal sobre nómina",
  payrollPracticeMode: "Práctica de nómina", aguinaldoBase: "Base de aguinaldo",
  showAguinaldoProvision: "Provisión de aguinaldo", laborOverrides: "Política laboral personalizada",
  saleShortfallPolicy: "Política de faltantes en venta", salesMixCadence: "Frecuencia de mezcla de ventas",
  maxWeeklyHours: "Jornada semanal máxima", maxDoubleOvertimeHours: "Horas extra dobles máximas",
  maxTripleOvertimeHours: "Horas extra triples máximas", maxExtraHoursPerDay: "Horas extra máximas por día",
  maxExtraDaysPerWeek: "Días extra máximos por semana",
};
function label(field: string) {
  return CATALOGO_OPERATIVO.find(item => item.campo === field)?.etiqueta ?? labels[field] ?? "Parámetro del grupo";
}
function value(field: string, stored: unknown): string {
  if (stored === null || stored === undefined) return "Sin valor registrado";
  if (typeof stored === "boolean") return stored ? "Sí" : "No";
  if (typeof stored === "object") return Object.entries(stored).map(([key, item]) => `${label(key)}: ${value(key, item)}`).join("; ");
  if (field.endsWith("Cents") && Number.isFinite(Number(stored)))
    return new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(Number(stored) / 100);
  if (/Percent$|Pct$/.test(field)) return `${stored}%`;
  return CATALOGO_OPERATIVO.find(item => item.campo === field)?.valores.find(item => item.valor === stored)?.titulo ?? String(stored);
}

export function ConfigHistory({ refreshKey, scope = "config" }: { refreshKey: number; scope?: "config" | "company" }) {
  const endpoint = scope === "company" ? "/api/company/history" : "/api/company/operating-config/history";
  const sectionId = scope === "company" ? "company-history" : "config-history";
  const title = scope === "company" ? "Historial de empresa" : "Historial de configuración";
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const attempt = useRef(0);
  const load = useCallback(async () => {
    const current = ++attempt.current; setLoading(true); setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(apiErrorMessage(body, "No se pudo cargar el historial."));
      if (current === attempt.current) setRows(body.data);
    } catch (cause) {
      if (current === attempt.current) { setRows(null); setError(cause instanceof Error ? cause.message : "No se pudo cargar el historial."); }
    } finally { if (current === attempt.current) setLoading(false); }
  }, [endpoint]);
  const cancelPending = useCallback(() => { attempt.current++; }, []);
  useEffect(() => { void load(); return cancelPending; }, [load, refreshKey, cancelPending]);

  return <section id={sectionId} aria-labelledby={`${sectionId}-title`} aria-busy={loading} className="scroll-mt-24 space-y-4 rounded-lg border bg-card p-4 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id={`${sectionId}-title`} className="text-base font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{scope === "company" ? "Últimos 50 cambios de nombre y RFC." : "Últimos 50 cambios de parámetros del grupo."}</p></div>
      <Button type="button" variant="outline" disabled={loading} onClick={() => void load()}>Actualizar historial</Button>
    </header>
    {loading ? <p role="status" className="text-sm text-muted-foreground">Cargando historial...</p> : error ?
      <div role="alert" className="space-y-3"><p className="text-sm text-destructive">{error}</p>
        <Button type="button" variant="outline" onClick={() => void load()}>Reintentar historial</Button></div> :
      rows?.length ? <ol className="space-y-3">{rows.map(row => <li key={row.id} className="space-y-3 rounded-md border p-4 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap justify-between gap-2"><h3 className="text-sm font-medium">{label(row.fieldName)}</h3>
          <time dateTime={row.performedAt} className="text-xs text-muted-foreground">{new Date(row.performedAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}</time></div>
        <p className="text-sm text-muted-foreground">{row.userName || "Usuario no disponible"}</p>
        <dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-muted-foreground">Antes</dt><dd>{value(row.fieldName, row.oldValue)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Después</dt><dd>{value(row.fieldName, row.newValue)}</dd></div></dl>
        <p className="whitespace-pre-wrap text-sm"><span className="font-medium">Motivo: </span>{row.reason ?? "Sin motivo registrado"}</p>
      </li>)}</ol> : <p className="text-sm text-muted-foreground">{scope === "company" ? "No hay cambios de empresa registrados." : "No hay cambios de configuración registrados."}</p>}
  </section>;
}
