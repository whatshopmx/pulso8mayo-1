"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, CheckCircle2, ClipboardCheck } from "lucide-react";

type Status = "OFF" | "WIRING" | "READY";

interface ReadinessItem {
  branchId: string;
  branchName: string;
  status: Status;
  registrySystemName: string | null;
  signedAgreementUrl: string | null;
  notes: string | null;
  updatedAt: string | null;
  configured: boolean;
}

interface LegalMeta {
  legalBasis: string;
  effectiveFrom: string;
  enforcedToday: boolean;
  note: string;
}

const STATUS_LABELS: Record<Status, string> = {
  OFF: "OFF (sin activar)",
  WIRING: "WIRING (en implementación)",
  READY: "READY (listo)",
};

export function ElectronicRegistryReadinessCard() {
  const [items, setItems] = useState<ReadinessItem[]>([]);
  const [legalMeta, setLegalMeta] = useState<LegalMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "error" | "ok"; text: string } | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/compliance/electronic-registry");
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setItems(json.data.items ?? []);
        setLegalMeta(json.data.legalMeta ?? null);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function updateField(branchId: string, patch: Partial<ReadinessItem>) {
    setItems((prev) => prev.map((it) => (it.branchId === branchId ? { ...it, ...patch } : it)));
  }

  async function saveRow(item: ReadinessItem) {
    setSavingId(item.branchId);
    setFeedback(null);
    try {
      const res = await fetch("/api/compliance/electronic-registry", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: item.branchId,
          status: item.status,
          registrySystemName: item.registrySystemName,
          signedAgreementUrl: item.signedAgreementUrl,
          notes: item.notes,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setFeedback({
          type: "error",
          text: json?.error?.message || "No se pudo guardar la preparación de la sucursal.",
        });
        return;
      }
      updateField(item.branchId, json.data);
      setFeedback({ type: "ok", text: `Estado guardado para ${item.branchName}.` });
    } catch {
      setFeedback({ type: "error", text: "Error de red al guardar." });
    } finally {
      setSavingId(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            <CardTitle className="text-base">
              Registro electrónico de jornada (preparación por sucursal)
            </CardTitle>
          </div>
          {legalMeta && (
            <Badge variant="outline">
              Vigor {legalMeta.effectiveFrom} · {legalMeta.enforcedToday ? "Exigible" : "Preparación"}
            </Badge>
          )}
        </div>
        <CardDescription>
          {legalMeta?.legalBasis ?? "LFT Art. 132 fr. XXXIV"} —{" "}
          {legalMeta?.note ?? "Estado informativo por sucursal."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {feedback && (
          <div
            role={feedback.type === "error" ? "alert" : "status"}
            className={`flex items-center gap-2 rounded-md border p-3 text-xs ${
              feedback.type === "error"
                ? "border-destructive/30 bg-destructive/5 text-destructive"
                : "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400"
            }`}
          >
            {feedback.type === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {loading ? (
          <p className="text-sm text-muted-foreground">Cargando sucursales...</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay sucursales visibles en tu alcance.</p>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <div
                key={item.branchId}
                className="grid gap-3 rounded-md border p-3 md:grid-cols-12 md:items-center"
              >
                <div className="md:col-span-3">
                  <div className="text-sm font-medium">{item.branchName}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {item.updatedAt
                      ? `Actualizado: ${String(item.updatedAt).slice(0, 10)}`
                      : "Sin captura previa (OFF)"}
                  </div>
                </div>
                <div className="md:col-span-3">
                  <select
                    aria-label={`Estado para ${item.branchName}`}
                    value={item.status}
                    onChange={(e) =>
                      updateField(item.branchId, { status: e.target.value as Status })
                    }
                    className="h-9 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    {(["OFF", "WIRING", "READY"] as Status[]).map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-4">
                  <Input
                    placeholder="Sistema de registro (opcional)"
                    value={item.registrySystemName ?? ""}
                    onChange={(e) =>
                      updateField(item.branchId, { registrySystemName: e.target.value || null })
                    }
                    className="h-9 text-xs"
                  />
                </div>
                <div className="flex justify-end md:col-span-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={savingId === item.branchId}
                    onClick={() => void saveRow(item)}
                  >
                    {savingId === item.branchId ? "Guardando..." : "Guardar"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
