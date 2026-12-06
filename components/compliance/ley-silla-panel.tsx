"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Armchair, AlertCircle, CheckCircle2 } from "lucide-react";

interface AssessmentRow {
  id: string;
  branchId: string;
  jobRole: string;
  standingRiskType: "ESTATICA" | "DINAMICA" | "PROLONGADA";
  hoursStandingPerShift: number;
  hasBackrestChair: boolean;
  seatLocation: "WORKSTATION" | "ADJACENT_ZONE" | "REST_ROOM";
  ritPausesConfigured: boolean;
  pauseIntervalMinutes: number;
  isCompliant: boolean;
  riskScore: number;
  status: "COMPLIANT" | "NEEDS_ATTENTION" | "NON_COMPLIANT";
  violations: string[];
  recommendations: string[];
  legalBasis: string;
  evaluatedAt: string;
}

interface Props {
  branchId: string;
}

export function LeySillaPanel({ branchId }: Props) {
  const [rows, setRows] = useState<AssessmentRow[]>([]);
  const [legalBasis, setLegalBasis] = useState<string>("");
  const [jobRole, setJobRole] = useState("Cajero");
  const [standingRiskType, setStandingRiskType] = useState<"ESTATICA" | "DINAMICA" | "PROLONGADA">("PROLONGADA");
  const [hoursStandingPerShift, setHoursStandingPerShift] = useState("7");
  const [hasBackrestChair, setHasBackrestChair] = useState(true);
  const [seatLocation, setSeatLocation] = useState<"WORKSTATION" | "ADJACENT_ZONE" | "REST_ROOM">("WORKSTATION");
  const [ritPausesConfigured, setRitPausesConfigured] = useState(true);
  const [pauseIntervalMinutes, setPauseIntervalMinutes] = useState("120");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "error" | "ok"; text: string } | null>(null);

  async function load() {
    const res = await fetch(`/api/compliance/ley-silla?branchId=${encodeURIComponent(branchId)}`);
    const json = await res.json().catch(() => null);
    if (res.ok && json?.success) {
      setRows(json.data.assessments ?? []);
      setLegalBasis(json.data.legalBasis ?? "");
    }
  }

  useEffect(() => {
    if (branchId) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);

  async function handleSubmit() {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/compliance/ley-silla", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          jobRole,
          standingRiskType,
          hoursStandingPerShift: Number(hoursStandingPerShift),
          hasBackrestChair,
          seatLocation,
          ritPausesConfigured,
          pauseIntervalMinutes: Number(pauseIntervalMinutes),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setFeedback({ type: "error", text: json?.error?.message || "No se pudo guardar la evaluación." });
        return;
      }
      setFeedback({ type: "ok", text: `Evaluación guardada para ${jobRole} (${json.data.status}).` });
      await load();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Armchair className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            <CardTitle className="text-base">Evaluación Ley Silla por puesto</CardTitle>
          </div>
          <Badge variant="secondary">Ley vigente</Badge>
        </div>
        <CardDescription>
          {legalBasis || "LFT Art. 132 fr. V / Art. 133 fr. XVII Bis — Evaluación de bipedestación y asientos con respaldo."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="ley-silla-role" className="text-xs">Puesto</Label>
            <Input id="ley-silla-role" value={jobRole} onChange={(e) => setJobRole(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ley-silla-risk" className="text-xs">Tipo bipedestación</Label>
            <select
              id="ley-silla-risk"
              value={standingRiskType}
              onChange={(e) => setStandingRiskType(e.target.value as "ESTATICA" | "DINAMICA" | "PROLONGADA")}
              className="h-9 w-full rounded-md border bg-background px-2 text-xs"
            >
              <option value="ESTATICA">Estática</option>
              <option value="DINAMICA">Dinámica</option>
              <option value="PROLONGADA">Prolongada</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ley-silla-hours" className="text-xs">Horas de pie / turno</Label>
            <Input
              id="ley-silla-hours"
              type="number"
              min={0}
              max={24}
              value={hoursStandingPerShift}
              onChange={(e) => setHoursStandingPerShift(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ley-silla-interval" className="text-xs">Intervalo pausa RIT (min)</Label>
            <Input
              id="ley-silla-interval"
              type="number"
              min={15}
              max={480}
              value={pauseIntervalMinutes}
              onChange={(e) => setPauseIntervalMinutes(e.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={hasBackrestChair}
              onChange={(e) => setHasBackrestChair(e.target.checked)}
            />
            Cuenta con silla con respaldo
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={ritPausesConfigured}
              onChange={(e) => setRitPausesConfigured(e.target.checked)}
            />
            Pausas registradas en RIT
          </label>
          <select
            aria-label="Ubicación del asiento"
            value={seatLocation}
            onChange={(e) => setSeatLocation(e.target.value as "WORKSTATION" | "ADJACENT_ZONE" | "REST_ROOM")}
            className="h-8 rounded-md border bg-background px-2 text-xs"
          >
            <option value="WORKSTATION">En estación de trabajo</option>
            <option value="ADJACENT_ZONE">Zona adyacente</option>
            <option value="REST_ROOM">Área de descanso</option>
          </select>
          <Button type="button" size="sm" disabled={saving} onClick={() => void handleSubmit()}>
            {saving ? "Evaluando..." : "Evaluar y guardar"}
          </Button>
        </div>

        {feedback && (
          <div
            role={feedback.type === "error" ? "alert" : "status"}
            className={`flex items-center gap-2 rounded-md border p-2.5 text-xs ${
              feedback.type === "error"
                ? "border-destructive/30 bg-destructive/5 text-destructive"
                : "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400"
            }`}
          >
            {feedback.type === "error" ? <AlertCircle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            <span>{feedback.text}</span>
          </div>
        )}

        {rows.length > 0 && (
          <div className="space-y-2">
            {rows.map((r) => (
              <div key={r.id} className="rounded-md border p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <strong>{r.jobRole}</strong>
                  <Badge variant={r.isCompliant ? "secondary" : "destructive"}>
                    {r.status} · Riesgo {r.riskScore}
                  </Badge>
                </div>
                {r.violations.length > 0 && (
                  <ul className="mt-1 list-disc pl-4 text-destructive">
                    {r.violations.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
