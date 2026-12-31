"use client";

import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

const DAYS: Array<{ key: DayKey; label: string }> = [
  { key: "mon", label: "Lun" },
  { key: "tue", label: "Mar" },
  { key: "wed", label: "Mié" },
  { key: "thu", label: "Jue" },
  { key: "fri", label: "Vie" },
  { key: "sat", label: "Sáb" },
  { key: "sun", label: "Dom" },
];

interface ParConfigRecord {
  itemId: string;
  minLevel: number;
  maxLevel: number | null;
  parLevel: number | null;
  parByDay: Partial<Record<DayKey, number>> | null;
  leadTimeDays: number | null;
}

export interface ParByDayDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string;
  item: {
    itemId: string;
    itemName: string;
    sku: string | null;
    minLevel: number;
    maxLevel: number | null;
    leadTimeDays: number;
  } | null;
  onSaved: () => void;
}

export function ParByDayDialog({
  open,
  onOpenChange,
  branchId,
  item,
  onSaved,
}: ParByDayDialogProps) {
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [minLevel, setMinLevel] = React.useState("");
  const [maxLevel, setMaxLevel] = React.useState("");
  const [parLevel, setParLevel] = React.useState("");
  const [leadTimeDays, setLeadTimeDays] = React.useState("");
  const [parByDay, setParByDay] = React.useState<Record<DayKey, string>>({
    mon: "",
    tue: "",
    wed: "",
    thu: "",
    fri: "",
    sat: "",
    sun: "",
  });

  React.useEffect(() => {
    if (!open || !item || !branchId) return;
    let active = true;
    setLoading(true);
    setMinLevel(String(item.minLevel ?? 0));
    setMaxLevel(item.maxLevel != null ? String(item.maxLevel) : "");
    setParLevel("");
    setLeadTimeDays(String(item.leadTimeDays ?? 0));
    setParByDay({ mon: "", tue: "", wed: "", thu: "", fri: "", sat: "", sun: "" });

    fetch(`/api/inventory/par-configs?branchId=${encodeURIComponent(branchId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json) return;
        const configs: ParConfigRecord[] = json?.data?.configs ?? json?.configs ?? [];
        const match = configs.find((c) => c.itemId === item.itemId);
        if (!match) return;
        setMinLevel(String(match.minLevel ?? 0));
        setMaxLevel(match.maxLevel != null ? String(match.maxLevel) : "");
        setParLevel(match.parLevel != null ? String(match.parLevel) : "");
        setLeadTimeDays(match.leadTimeDays != null ? String(match.leadTimeDays) : "");
        const days = match.parByDay ?? {};
        setParByDay({
          mon: days.mon != null ? String(days.mon) : "",
          tue: days.tue != null ? String(days.tue) : "",
          wed: days.wed != null ? String(days.wed) : "",
          thu: days.thu != null ? String(days.thu) : "",
          fri: days.fri != null ? String(days.fri) : "",
          sat: days.sat != null ? String(days.sat) : "",
          sun: days.sun != null ? String(days.sun) : "",
        });
      })
      .catch(() => {
        // Mantiene los valores base del sugerido si aún no hay configuración guardada
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, item, branchId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item || !branchId) return;

    const parsedMin = Number(minLevel);
    if (!Number.isFinite(parsedMin) || parsedMin < 0) {
      toast.error("El stock mínimo debe ser un número mayor o igual a 0.");
      return;
    }

    const cleanParByDay: Partial<Record<DayKey, number>> = {};
    for (const { key } of DAYS) {
      const raw = parByDay[key].trim();
      if (raw !== "") {
        const val = Number(raw);
        if (!Number.isFinite(val) || val < 0) {
          toast.error(`Valor inválido para ${key.toUpperCase()}.`);
          return;
        }
        cleanParByDay[key] = val;
      }
    }

    setSaving(true);
    try {
      const res = await fetch("/api/inventory/par-configs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          itemId: item.itemId,
          minLevel: parsedMin,
          maxLevel: maxLevel.trim() === "" ? null : Number(maxLevel),
          parLevel: parLevel.trim() === "" ? null : Number(parLevel),
          leadTimeDays: leadTimeDays.trim() === "" ? null : Math.trunc(Number(leadTimeDays)),
          parByDay: Object.keys(cleanParByDay).length > 0 ? cleanParByDay : null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "No se pudo guardar la configuración PAR.");
      }
      toast.success(`PAR por día actualizado para ${item.itemName}`);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo guardar la configuración PAR.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>PAR Levels por día</DialogTitle>
          <DialogDescription>
            {item ? `${item.itemName}${item.sku ? ` (${item.sku})` : ""}` : ""}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="space-y-1">
                <Label htmlFor="par-min" className="text-xs">Mínimo</Label>
                <Input
                  id="par-min"
                  type="number"
                  min={0}
                  step="any"
                  value={minLevel}
                  onChange={(e) => setMinLevel(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="par-max" className="text-xs">Máximo</Label>
                <Input
                  id="par-max"
                  type="number"
                  min={0}
                  step="any"
                  value={maxLevel}
                  onChange={(e) => setMaxLevel(e.target.value)}
                  placeholder="Opcional"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="par-base" className="text-xs">PAR base</Label>
                <Input
                  id="par-base"
                  type="number"
                  min={0}
                  step="any"
                  value={parLevel}
                  onChange={(e) => setParLevel(e.target.value)}
                  placeholder="Default"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="par-lead" className="text-xs">Lead time (d)</Label>
                <Input
                  id="par-lead"
                  type="number"
                  min={0}
                  max={365}
                  step={1}
                  value={leadTimeDays}
                  onChange={(e) => setLeadTimeDays(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">
                PAR específico por día de la semana (si se deja vacío usa PAR base / máximo)
              </Label>
              <div className="grid grid-cols-7 gap-1.5">
                {DAYS.map(({ key, label }) => (
                  <div key={key} className="space-y-1">
                    <Label htmlFor={`par-day-${key}`} className="text-[11px] block text-center">
                      {label}
                    </Label>
                    <Input
                      id={`par-day-${key}`}
                      type="number"
                      min={0}
                      step="any"
                      value={parByDay[key]}
                      onChange={(e) =>
                        setParByDay((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      className="h-8 px-1.5 text-center text-xs"
                      placeholder="—"
                    />
                  </div>
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Guardar PAR
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
