"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AlertCircle, ArrowLeftRight, CheckCircle2, Loader2, MessageCircle, Plus, RefreshCw } from "lucide-react";
import { authClient } from "@/lib/auth-client";

interface ShiftHandoffItemRow {
  id: string;
  itemKey: string;
  originType: "WORKFLOW" | "EXCEPTION" | "MAINTENANCE" | "MANUAL" | string;
  title: string;
  ownerId: string;
  ownerName?: string | null;
  status: string;
  notes?: string | null;
}

interface ShiftHandoffRow {
  id: string;
  branchId: string;
  branchName?: string | null;
  handoffKey: string;
  outgoingShift: string;
  incomingShift: string;
  status: string;
  summaryNotes: string | null;
  handedOverBy: string;
  handedOverByName?: string | null;
  handedOverAt?: string;
  acceptedBy: string | null;
  acceptedByName?: string | null;
  acceptedAt?: string | null;
  createdAt: string;
  items?: ShiftHandoffItemRow[];
}

const SHIFT_OPTIONS = [
  { value: "MATUTINO", label: "Matutino" },
  { value: "VESPERTINO", label: "Vespertino" },
  { value: "NOCTURNO", label: "Nocturno" },
  { value: "MIXTO", label: "Mixto" },
] as const;

const SHIFT_LABELS: Record<string, string> = {
  MATUTINO: "Matutino",
  VESPERTINO: "Vespertino",
  NOCTURNO: "Nocturno",
  MIXTO: "Mixto",
};

const STATUS_LABELS: Record<string, { label: string; variant: "secondary" | "outline" | "destructive" }> = {
  PENDING_ACCEPTANCE: { label: "Pendiente de recepción", variant: "outline" },
  ACCEPTED: { label: "Recibido", variant: "secondary" },
  REJECTED: { label: "Rechazado", variant: "destructive" },
};

const ORIGIN_LABELS: Record<string, string> = {
  WORKFLOW: "Rutina",
  EXCEPTION: "Excepción",
  MAINTENANCE: "Equipo",
  MANUAL: "Nota de turno",
};

interface SuggestedHandoffItem {
  itemKey: string;
  originType: "WORKFLOW" | "EXCEPTION" | "MAINTENANCE";
  originId: string;
  ownerId: string;
  title: string;
  notes: string | null;
}

interface Props {
  branchId: string;
}

export function ShiftHandoffsPanel({ branchId }: Props) {
  const { data: session } = authClient.useSession();
  const currentUserId = session?.user?.id ?? null;
  const showBranchColumn = !branchId || branchId === "all";

  const [handoffs, setHandoffs] = useState<ShiftHandoffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [outgoingShift, setOutgoingShift] = useState("MATUTINO");
  const [incomingShift, setIncomingShift] = useState("VESPERTINO");
  const [summaryNotes, setSummaryNotes] = useState("");
  const [itemTitle, setItemTitle] = useState("");
  const [suggestions, setSuggestions] = useState<SuggestedHandoffItem[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const loadSuggestions = useCallback(async (targetBranchId: string) => {
    if (!targetBranchId || targetBranchId === "all") {
      setSuggestions([]);
      setSelectedKeys({});
      return;
    }
    setLoadingSuggestions(true);
    try {
      const res = await fetch(
        `/api/operations/shift-handoffs/suggestions?branchId=${encodeURIComponent(targetBranchId)}`,
      );
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setSuggestions([]);
        return;
      }
      const data = json?.data ?? json;
      const list: SuggestedHandoffItem[] = Array.isArray(data?.items) ? data.items : [];
      setSuggestions(list);
      const initial: Record<string, boolean> = {};
      for (const item of list) initial[item.itemKey] = true;
      setSelectedKeys(initial);
    } catch {
      setSuggestions([]);
    } finally {
      setLoadingSuggestions(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = branchId && branchId !== "all" ? `?branchId=${encodeURIComponent(branchId)}` : "";
      const res = await fetch(`/api/operations/shift-handoffs${qs}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudieron cargar las entregas de turno.");
        return;
      }
      const data = json?.data ?? json;
      setHandoffs(Array.isArray(data?.handoffs) ? data.handoffs : []);
    } catch {
      setError("Error de red al consultar entregas de turno.");
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId || branchId === "all") {
      setError("Selecciona una sucursal específica en el encabezado para registrar una entrega de turno.");
      return;
    }
    if (outgoingShift === incomingShift) {
      setError("El turno saliente y el entrante deben ser distintos.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      // Incluir branchId evita colisiones entre sucursales del mismo grupo.
      const handoffKey = `${branchId}:${today}:${outgoingShift.trim()}->${incomingShift.trim()}`;
      const selectedSuggestedItems = suggestions
        .filter((item) => selectedKeys[item.itemKey])
        .map((item) => ({
          itemKey: item.itemKey,
          originType: item.originType,
          originId: item.originId,
          ownerId: item.ownerId,
          title: item.title,
          notes: item.notes,
        }));
      const manualItems = itemTitle.trim()
        ? [
            {
              itemKey: `manual-${Date.now()}`,
              originType: "MANUAL" as const,
              ...(currentUserId ? { ownerId: currentUserId } : {}),
              title: itemTitle.trim(),
            },
          ]
        : [];
      const items = [...selectedSuggestedItems, ...manualItems];
      const res = await fetch("/api/operations/shift-handoffs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          handoffKey,
          outgoingShift: outgoingShift.trim(),
          incomingShift: incomingShift.trim(),
          summaryNotes: summaryNotes.trim() || null,
          items,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo registrar la entrega.");
        return;
      }
      setFeedback("Entrega de turno registrada.");
      setSummaryNotes("");
      setItemTitle("");
      setShowForm(false);
      await load();
    } catch {
      setError("Error de red al registrar entrega de turno.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAccept = async (row: ShiftHandoffRow) => {
    setAcceptingId(row.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/operations/shift-handoffs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          handoffId: row.id,
          branchId: row.branchId,
          acceptanceNotes: "Recibido conforme",
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo aceptar la entrega.");
        return;
      }
      setFeedback("Entrega de turno aceptada.");
      await load();
    } catch {
      setError("Error de red al aceptar entrega de turno.");
    } finally {
      setAcceptingId(null);
    }
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
            Entrega de Turno
          </CardTitle>
          <CardDescription>
            Traspaso trazable de pendientes entre turnos con aceptación obligatoria de un receptor distinto.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Recargar
          </Button>
          <Button
            size="sm"
            onClick={() => {
              const next = !showForm;
              setShowForm(next);
              if (next) void loadSuggestions(branchId);
            }}
            className="h-8 text-xs"
          >
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Registrar entrega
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
        {feedback && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {showForm && (
          <form onSubmit={handleCreate} className="space-y-3 rounded-md border border-border bg-muted/20 p-3">
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
              <div className="space-y-1">
                <Label htmlFor="sh-out" className="text-xs">Turno saliente</Label>
                <select
                  id="sh-out"
                  value={outgoingShift}
                  onChange={(e) => setOutgoingShift(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  {SHIFT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="sh-in" className="text-xs">Turno entrante</Label>
                <select
                  id="sh-in"
                  value={incomingShift}
                  onChange={(e) => setIncomingShift(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  {SHIFT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="sh-item" className="text-xs">Pendiente adicional</Label>
                <Input id="sh-item" placeholder="Revisar temperatura cámara 2" value={itemTitle} onChange={(e) => setItemTitle(e.target.value)} className="h-8 text-xs" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sh-notes" className="text-xs">Notas</Label>
                <Input id="sh-notes" placeholder="Resumen del turno" value={summaryNotes} onChange={(e) => setSummaryNotes(e.target.value)} className="h-8 text-xs" />
              </div>
              <Button type="submit" size="sm" disabled={submitting} className="h-8 text-xs">
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                Guardar
              </Button>
            </div>

            {!showBranchColumn && (
              <div className="rounded-md border border-border bg-background p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">
                    Pendientes detectados automáticamente en la sucursal ({suggestions.length})
                  </span>
                  {loadingSuggestions && (
                    <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" /> Cargando…
                    </span>
                  )}
                </div>
                {!loadingSuggestions && suggestions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No hay rutinas abiertas, excepciones ni mantenimientos vencidos en esta sucursal.
                  </p>
                ) : (
                  <ul className="space-y-1.5 max-h-40 overflow-y-auto">
                    {suggestions.map((item) => (
                      <li key={item.itemKey} className="flex items-start gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedKeys[item.itemKey])}
                          onChange={(e) =>
                            setSelectedKeys((prev) => ({
                              ...prev,
                              [item.itemKey]: e.target.checked,
                            }))
                          }
                          className="mt-0.5 h-3.5 w-3.5 rounded border-input"
                        />
                        <Badge variant="outline" className="text-xs font-normal shrink-0">
                          {ORIGIN_LABELS[item.originType] ?? item.originType}
                        </Badge>
                        <span className="text-foreground">{item.title}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </form>
        )}

        {!loading && handoffs.length === 0 ? (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            Sin entregas de turno registradas en el alcance actual.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  {showBranchColumn && <TableHead>Sucursal</TableHead>}
                  <TableHead>Traspaso</TableHead>
                  <TableHead>Pendientes y resumen</TableHead>
                  <TableHead>Responsables</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {handoffs.map((h) => {
                  const statusMeta = STATUS_LABELS[h.status] ?? { label: h.status, variant: "outline" as const };
                  const isOwnHandoff = Boolean(currentUserId && h.handedOverBy === currentUserId);
                  const items = Array.isArray(h.items) ? h.items : [];
                  const timestamp = h.handedOverAt ?? h.createdAt;
                  return (
                    <TableRow key={h.id}>
                      {showBranchColumn && (
                        <TableCell className="text-xs font-medium">{h.branchName || "Sucursal"}</TableCell>
                      )}
                      <TableCell className="text-xs whitespace-nowrap">
                        <div className="font-medium">
                          {SHIFT_LABELS[h.outgoingShift] ?? h.outgoingShift} → {SHIFT_LABELS[h.incomingShift] ?? h.incomingShift}
                        </div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {new Date(timestamp).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {items.length > 0 ? (
                          <ul className="space-y-1">
                            {items.map((item) => (
                              <li key={item.id} className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="outline" className="text-xs font-normal">
                                  {ORIGIN_LABELS[item.originType] ?? item.originType}
                                </Badge>
                                <span className="font-medium text-foreground">{item.title}</span>
                                {item.ownerName && (
                                  <span className="text-muted-foreground">({item.ownerName})</span>
                                )}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {h.summaryNotes ? (
                          <p className={`text-muted-foreground ${items.length > 0 ? "mt-1" : ""}`}>{h.summaryNotes}</p>
                        ) : items.length === 0 ? (
                          <span className="text-muted-foreground">Sin pendientes registrados</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        <div>Entrega: <span className="text-foreground">{h.handedOverByName || "Usuario"}</span></div>
                        {h.acceptedBy && (
                          <div>Recibe: <span className="text-foreground">{h.acceptedByName || "Usuario"}</span></div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusMeta.variant} className="text-xs">
                          {statusMeta.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {h.status !== "ACCEPTED" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 text-xs"
                              asChild
                            >
                              <a
                                href={`https://wa.me/?text=${encodeURIComponent(
                                  `Pulso · Entrega de turno (${h.branchName || "Sucursal"})\n` +
                                    `Traspaso: ${SHIFT_LABELS[h.outgoingShift] ?? h.outgoingShift} → ${SHIFT_LABELS[h.incomingShift] ?? h.incomingShift}\n` +
                                    `Pendientes: ${items.length}` +
                                    (items.length > 0
                                      ? `\n${items.map((it) => `• ${it.title}`).join("\n")}`
                                      : "") +
                                    (h.summaryNotes ? `\nNotas: ${h.summaryNotes}` : "") +
                                    (typeof window !== "undefined"
                                      ? `\nConfirma recepción: ${window.location.origin}/dashboard/operations?tab=handoff`
                                      : ""),
                                )}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Compartir entrega por WhatsApp"
                              >
                                <MessageCircle className="h-3.5 w-3.5 mr-1" />
                                WhatsApp
                              </a>
                            </Button>
                          )}
                          {h.status !== "ACCEPTED" ? (
                            isOwnHandoff ? (
                              <span className="text-xs text-muted-foreground">Esperando relevo</span>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={acceptingId === h.id}
                                onClick={() => handleAccept(h)}
                                className="h-8 text-xs"
                              >
                                {acceptingId === h.id && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                                Aceptar recepción
                              </Button>
                            )
                          ) : (
                            <span className="text-xs text-muted-foreground">Confirmada</span>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
