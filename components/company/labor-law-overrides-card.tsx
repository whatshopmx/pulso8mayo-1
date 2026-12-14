"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Scale, ExternalLink, AlertCircle, CheckCircle2 } from "lucide-react";

export interface LaborLawSnapshot {
  source: "law-table" | "static-fallback";
  effectiveFrom: string;
  effectiveTo: string | null;
  maxWeeklyHours: number;
  maxDoubleOvertimeHours: number;
  maxTripleOvertimeHours: number;
  maxDailySumHours: number;
  maxExtraHoursPerDay: number;
  maxExtraDaysPerWeek: number;
  aguinaldoDaysMxn: number;
  umaDailyMxn: number | null;
  minimumWageMxn: number | null;
  sourceDofUrl: string | null;
  legalNote: string | null;
}

export interface LaborOverridesValue {
  maxWeeklyHours?: number;
  maxDoubleOvertimeHours?: number;
  maxTripleOvertimeHours?: number;
  maxExtraHoursPerDay?: number;
  maxExtraDaysPerWeek?: number;
}

interface Props {
  laborLaw?: LaborLawSnapshot | null;
  initialOverrides?: LaborOverridesValue | null;
  onSaved?: () => void;
}

const FIELDS: Array<{
  key: keyof LaborOverridesValue;
  label: string;
  unit: string;
}> = [
  { key: "maxWeeklyHours", label: "Jornada semanal máxima", unit: "hrs/sem" },
  { key: "maxDoubleOvertimeHours", label: "Tope horas extra dobles", unit: "hrs/sem" },
  { key: "maxTripleOvertimeHours", label: "Tope horas extra triples", unit: "hrs/sem" },
  { key: "maxExtraHoursPerDay", label: "Tope horas extra por día", unit: "hrs/día" },
  { key: "maxExtraDaysPerWeek", label: "Máx. días con extra/semana", unit: "días/sem" },
];

export function LaborLawOverridesCard({ laborLaw, initialOverrides, onSaved }: Props) {
  const [draft, setDraft] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const f of FIELDS) {
      const val = initialOverrides?.[f.key];
      out[f.key] = val !== undefined && val !== null ? String(val) : "";
    }
    return out;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  if (!laborLaw) return null;

  async function handleSave() {
    setSavedMsg(null);
    setError(null);
    const parsedReason = configChangeReasonSchema.safeParse(reason);
    if (!parsedReason.success) {
      setError(parsedReason.error.issues[0].message);
      document.getElementById("labor-change-reason")?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const payload: LaborOverridesValue = {};
      for (const f of FIELDS) {
        const raw = draft[f.key]?.trim();
        if (raw === "") continue;
        const parsed = Number(raw);
        if (!Number.isInteger(parsed) || parsed < 0) {
          setError(`${f.label} debe ser un número entero válido.`);
          setSaving(false);
          return;
        }
        payload[f.key] = parsed;
      }

      const laborOverrides = Object.keys(payload).length > 0 ? payload : null;
      const res = await fetch("/api/company/operating-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ laborOverrides, reason: parsedReason.data }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error?.message || json?.error || "No se pudo guardar el override laboral.");
        return;
      }
      setSavedMsg("Política laboral guardada.");
      setReason("");
      onSaved?.();
    } catch {
      setError("Error de red al guardar los overrides laborales.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scale className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            <CardTitle className="text-base">Parámetros LFT vigentes y overrides de empresa</CardTitle>
          </div>
          <Badge variant={laborLaw.source === "law-table" ? "secondary" : "outline"}>
            {laborLaw.source === "law-table" ? "Ley vigente (DOF)" : "Referencia estática"}
          </Badge>
        </div>
        <CardDescription>
          Los topes legales son de solo lectura (Art. 52 LFT). Puedes capturar topes internos más
          estrictos por contrato colectivo; cualquier valor más laxo que la ley es rechazado en el
          servidor.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-4 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
          <span>
            Vigencia: <strong>{String(laborLaw.effectiveFrom).slice(0, 10)}</strong>
            {laborLaw.effectiveTo ? ` a ${String(laborLaw.effectiveTo).slice(0, 10)}` : " en adelante"}
          </span>
          <span>
            Aguinaldo legal: <strong>{laborLaw.aguinaldoDaysMxn} días</strong>
          </span>
          {laborLaw.umaDailyMxn !== null && (
            <span>
              UMA diaria: <strong>${laborLaw.umaDailyMxn.toFixed(2)}</strong>
            </span>
          )}
          {laborLaw.minimumWageMxn !== null && (
            <span>
              Salario mínimo general: <strong>${laborLaw.minimumWageMxn.toFixed(2)}</strong>
            </span>
          )}
          {laborLaw.sourceDofUrl && (
            <a
              href={laborLaw.sourceDofUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 underline hover:text-foreground"
            >
              Fuente DOF
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FIELDS.map((field) => {
            const lawVal = laborLaw[field.key];
            return (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={`labor-override-${field.key}`} className="text-xs font-medium">
                  {field.label}
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`labor-override-${field.key}`}
                    type="number"
                    min={0}
                    max={lawVal}
                    placeholder={`Ley: ${lawVal}`}
                    value={draft[field.key] ?? ""}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  />
                  <span className="shrink-0 text-xs text-muted-foreground">{field.unit}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Tope LFT (solo lectura): {lawVal} {field.unit}
                </p>
              </div>
            );
          })}
        </div>

        <div className="space-y-2">
          <Label htmlFor="labor-change-reason">Motivo del cambio laboral</Label>
          <Textarea id="labor-change-reason" required maxLength={2000} value={reason} disabled={saving}
            aria-invalid={Boolean(error) && !configChangeReasonSchema.safeParse(reason).success}
            aria-describedby={error && !configChangeReasonSchema.safeParse(reason).success ? "labor-reason-help labor-config-error" : "labor-reason-help"}
            onChange={event => { setReason(event.target.value); setSavedMsg(null); }} />
          <p id="labor-reason-help" className="text-xs text-muted-foreground">Explica el cambio de política, entre 4 y 1000 caracteres.</p>
        </div>
        {error && (
          <div id="labor-config-error" role="alert" className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        {savedMsg && (
          <div role="status" className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{savedMsg}</span>
          </div>
        )}

        <div className="flex justify-end">
          <Button type="button" onClick={() => void handleSave()} disabled={saving}>
            {saving ? "Guardando..." : "Guardar política laboral"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
