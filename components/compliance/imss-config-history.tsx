"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useImssResource, type ImssBranchConfig } from "./imss-client";

type Value = { recorded: boolean; value: string | null };
type History = { branch: { id: string; name: string }; truncated: boolean; entries: Array<{
    id: string; source: "IMSS" | "BRANCHES"; userId: string; userName: string | null;
    reason: string | null; performedAt: string; before: Value; after: Value;
}> };
function display(value: Value) {
    if (!value.recorded) return "Dato no disponible en el historial";
    if (value.value === null) return "Sin registro patronal";
    return value.value === "" ? "Texto vacío registrado" : value.value.trim() === "" ? "Texto en blanco registrado" : value.value;
}

export function ImssConfigHistory({ branches, refreshKey, selectedBranchId, onSelectBranch }: {
    branches: ImssBranchConfig[]; refreshKey: number; selectedBranchId: string | null; onSelectBranch: (id: string) => void;
}) {
    const branchId = branches.find(branch => branch.id === selectedBranchId)?.id ?? branches[0]?.id ?? "";
    // URL changes abort stale requests through the shared IMSS resource hook.
    const history = useImssResource<History>(`/api/imss/config/history?branchId=${encodeURIComponent(branchId)}&revision=${refreshKey}`);
    return <section id="imss-config-history" aria-labelledby="imss-history-title" aria-busy={history.loading}
        className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 id="imss-history-title" className="text-base font-semibold">Historial del registro patronal</h2>
                <p className="mt-1 text-sm text-muted-foreground">Últimos 50 cambios desde IMSS y Sucursales. Los nombres corresponden al registro actual.</p></div>
            <Button type="button" variant="outline" disabled={history.loading} onClick={history.refresh}>Actualizar historial</Button>
        </header>
        <div className="space-y-1"><Label htmlFor="imss-history-branch">Sucursal del historial</Label>
            <select id="imss-history-branch" value={branchId} onChange={event => onSelectBranch(event.target.value)}
                className="w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
        </div>
        {history.loading ? <p role="status" className="text-sm text-muted-foreground">Cargando historial...</p> : history.error ?
            <div role="alert" className="space-y-3"><p className="text-sm text-destructive">{history.error}</p>
                <Button type="button" variant="outline" onClick={history.refresh}>Reintentar historial</Button></div> :
            history.data?.entries.length ? <>
                <ol className="space-y-3">{history.data.entries.map(entry => <li key={entry.id} className="space-y-3 rounded-md border p-4 [overflow-wrap:anywhere]">
                    <div className="flex flex-wrap justify-between gap-2"><h3 className="text-sm font-medium">{entry.source === "IMSS" ? "Configuración IMSS" : "Administración de sucursales"}</h3>
                        <time dateTime={entry.performedAt} className="text-xs text-muted-foreground">{new Date(entry.performedAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}</time></div>
                    <p className="text-sm text-muted-foreground">Autor: {entry.userName ?? "Nombre no disponible"} · ID {entry.userId}</p>
                    <dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-xs text-muted-foreground">Antes</dt><dd>{display(entry.before)}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Después</dt><dd>{display(entry.after)}</dd></div></dl>
                    <p className="whitespace-pre-wrap text-sm"><span className="font-medium">Motivo: </span>{entry.reason ?? "Sin motivo registrado"}</p>
                </li>)}</ol>
                {history.data.truncated && <p className="text-sm text-muted-foreground">Hay más cambios anteriores a los 50 mostrados.</p>}
            </> : <p className="text-sm text-muted-foreground">No hay cambios del registro patronal en esta sucursal.</p>}
    </section>;
}
