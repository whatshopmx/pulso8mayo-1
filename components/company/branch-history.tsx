"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiErrorMessage } from "@/lib/api/error";

type Entry = { id: string; fieldName: string; oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null; reason: string | null; performedAt: string; userName: string | null };
type History = { entries: Entry[]; people: Record<string, string | null> };
const labels: Record<string, string> = { name:"Nombre", code:"Código", address:"Dirección", timezone:"Zona horaria",
  imssRegistroPatronal:"Registro patronal IMSS", operatingHours:"Horarios", location:"Ubicación", managerId:"Gerente",
  ownershipType:"Propiedad", franchiseeUserId:"Responsable de franquicia", active:"Estado" };
const days: Record<string, string> = { monday:"Lunes", tuesday:"Martes", wednesday:"Miércoles", thursday:"Jueves", friday:"Viernes", saturday:"Sábado", sunday:"Domingo" };
function display(field: string, value: unknown, people: History["people"]): string {
  if (value === null || value === undefined) return "Sin valor registrado";
  if (field === "managerId" || field === "franchiseeUserId") return people[String(value)] || "Usuario no disponible";
  if (field === "ownershipType") return value === "FRANCHISE" ? "Franquicia" : value === "OWNED" ? "Propia" : String(value);
  if (field === "active") return value === true ? "Activa" : value === false ? "Inactiva" : String(value);
  if (field === "location" && typeof value === "object") {
    const location = value as { latitude?: number; longitude?: number };
    return `${location.latitude ?? "Sin latitud"}, ${location.longitude ?? "sin longitud"}`;
  }
  if (field === "operatingHours" && typeof value === "object") return Object.entries(value).map(([day, stored]) => {
    const hours = stored as { open?: string; close?: string; isOpen?: boolean } | null;
    return `${days[day] ?? day}: ${hours?.isOpen === false ? "Cerrado" : `${hours?.open ?? "Sin apertura"} a ${hours?.close ?? "sin cierre"}`}`;
  }).join("; ") || "Sin horarios capturados";
  return String(value);
}
export function BranchHistory({ branchId, refreshKey }: { branchId: string; refreshKey: number }) {
  const [history, setHistory] = useState<History | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const attempt = useRef(0);
  const load = useCallback(async () => {
    const current = ++attempt.current; setLoading(true); setError("");
    try {
      const response = await fetch(`/api/branches/${encodeURIComponent(branchId)}/history`, { cache:"no-store" });
      const body = await response.json();
      if (current !== attempt.current) return;
      if (!response.ok || !body.success) { setHistory(null); setError(apiErrorMessage(body,"No se pudo cargar el historial de esta sucursal.")); }
      else setHistory(body.data);
    } catch { if (current === attempt.current) { setHistory(null); setError("No se pudo cargar el historial de esta sucursal."); } }
    finally { if (current === attempt.current) setLoading(false); }
  }, [branchId]);
  const cancel = useCallback(() => { attempt.current++; }, []);
  useEffect(() => { void load(); return cancel; }, [load, refreshKey, cancel]);
  return <section id="branch-history" aria-labelledby="branch-history-title" aria-busy={loading} className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3"><div>
      <h2 id="branch-history-title" className="text-base font-semibold">Historial de sucursal</h2>
      <p className="mt-1 text-sm text-muted-foreground">Últimos 50 cambios de esta sucursal. Los nombres corresponden a usuarios disponibles en la empresa.</p>
    </div><Button type="button" variant="outline" disabled={loading} onClick={() => void load()}>Actualizar historial de sucursal</Button></header>
    {loading ? <p role="status" className="text-sm text-muted-foreground">Cargando historial...</p> : error ?
      <div role="alert" className="space-y-3"><p className="text-sm text-destructive">{error}</p>
        <Button type="button" variant="outline" onClick={() => void load()}>Reintentar historial de sucursal</Button></div> :
      history?.entries.length ? <ol className="space-y-3">{history.entries.map(row => <li key={row.id} className="space-y-3 rounded-md border p-4 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap justify-between gap-2"><h3 className="text-sm font-medium">{row.fieldName.endsWith(":CREATE") ? "Sucursal creada" : row.fieldName.endsWith(":DEACTIVATE") ? "Sucursal desactivada" : "Sucursal actualizada"}</h3>
          <time dateTime={row.performedAt} className="text-xs text-muted-foreground">{new Date(row.performedAt).toLocaleString("es-MX", { dateStyle:"medium", timeStyle:"short" })}</time></div>
        <p className="text-sm text-muted-foreground">{row.userName || "Usuario no disponible"}</p>
        {Object.entries(labels).filter(([field]) => JSON.stringify(row.oldValue?.[field] ?? null) !== JSON.stringify(row.newValue?.[field] ?? null)).map(([field,label]) =>
          <div key={field} className="space-y-1"><p className="text-sm font-medium">{label}</p><dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-muted-foreground">Antes</dt><dd>{display(field,row.oldValue?.[field],history.people)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Después</dt><dd>{display(field,row.newValue?.[field],history.people)}</dd></div>
          </dl></div>)}
        <p className="whitespace-pre-wrap text-sm"><span className="font-medium">Motivo: </span>{row.reason ?? "Sin motivo registrado"}</p>
      </li>)}</ol> : <p className="text-sm text-muted-foreground">No hay cambios de sucursal registrados.</p>}
  </section>;
}
