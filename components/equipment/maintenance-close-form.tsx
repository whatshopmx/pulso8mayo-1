"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiErrorMessage } from "@/lib/api/error";
import { equipmentPriceToCents } from "@/lib/equipment/input";
import { ZodError } from "zod";

export function MaintenanceCloseForm({ equipmentId, maintenanceId, onSuccess }: {
  equipmentId: string; maintenanceId: string; onSuccess: () => void;
}) {
  const [work, setWork] = useState("");
  const [parts, setParts] = useState("");
  const [labor, setLabor] = useState("");
  const [duration, setDuration] = useState("");
  const [downtime, setDowntime] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return <form className="space-y-4" onSubmit={async event => {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError(null);
    try {
      const minutes = duration === "" ? null : Number(duration);
      const unavailable = downtime === "" ? null : Number(downtime);
      if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0)) throw new Error("La duración real debe ser un entero no negativo.");
      if (unavailable !== null && (!Number.isInteger(unavailable) || unavailable < 0)) throw new Error("La indisponibilidad debe ser un entero no negativo.");
      const response = await fetch(`/api/equipment/${encodeURIComponent(equipmentId)}/maintenance`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maintenanceId, workPerformed: work.trim(), actualDurationMinutes: minutes, downtimeMinutes: unavailable,
          partsCost: parts === "" ? undefined : equipmentPriceToCents(parts),
          laborCost: labor === "" ? undefined : equipmentPriceToCents(labor),
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, "No se pudo cerrar el mantenimiento."));
      if (body?.data?.id !== maintenanceId) throw new Error("No se pudo confirmar el cierre. Reintenta o recarga el historial.");
      onSuccess();
    } catch (cause) {
      setError(cause instanceof ZodError ? cause.issues[0]?.message ?? "Revisa los importes." : cause instanceof Error ? cause.message : "No se pudo cerrar el mantenimiento.");
    } finally { setSaving(false); }
  }}>
    <div className="space-y-2">
      <Label htmlFor="close-work">Trabajo realizado</Label>
      <Textarea id="close-work" required value={work} onChange={event => setWork(event.target.value)} />
    </div>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="close-parts">Refacciones ($)</Label>
        <Input id="close-parts" type="number" min="0" step="0.01" value={parts} onChange={event => setParts(event.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="close-labor">Mano de obra ($)</Label>
        <Input id="close-labor" type="number" min="0" step="0.01" value={labor} onChange={event => setLabor(event.target.value)} />
      </div>
    </div>
    <div className="space-y-2">
      <Label htmlFor="close-duration">Duración real de la intervención (minutos)</Label>
      <Input id="close-duration" type="number" min="0" step="1" value={duration} onChange={event => setDuration(event.target.value)} />
      <Label htmlFor="close-downtime">Indisponibilidad real del equipo (minutos)</Label>
      <Input id="close-downtime" type="number" min="0" step="1" value={downtime} onChange={event => setDowntime(event.target.value)} />
      <p className="text-sm text-muted-foreground">Deja vacíos los datos que no se hayan medido. El total se calcula con los costos registrados.</p>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="submit" disabled={saving || !work.trim()}>{saving ? "Guardando…" : "Confirmar cierre"}</Button>
  </form>;
}
