"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useTenant } from "@/hooks/use-tenant";
import { toDisplayDate } from "@/lib/business-date";
import { apiErrorMessage } from "@/lib/api/error";

interface EquipmentAlert {
  id: string; alertType: string; severity: string; title: string; description?: string; dueDate?: string; status: string;
  equipment?: { name: string; equipmentCode: string } | null;
  service?: { serviceName: string } | null;
}
interface AlertList { alerts: EquipmentAlert[]; scope: { kind: string }; canWrite: boolean }
const types: Record<string, string> = { MAINTENANCE_DUE: "Mantenimientos", WARRANTY_EXPIRING: "Garantías", SERVICE_DUE: "Servicios", EQUIPMENT_FAILURE: "Fallas" };

export function EquipmentAlerts({ branchId: propBranchId }: { branchId?: string | null } = {}) {
  const { tenant, isLoading: tenantLoading } = useTenant();
  const branch = (propBranchId !== undefined ? propBranchId : tenant?.branchId) || "ALL";
  return <ScopedEquipmentAlerts key={JSON.stringify([tenant?.id, tenant?.userId, tenant?.branchId, branch])} tenant={tenant} tenantLoading={tenantLoading} branch={branch} />;
}

function ScopedEquipmentAlerts({ tenant, tenantLoading, branch }: {
  tenant: ReturnType<typeof useTenant>["tenant"]; tenantLoading: boolean; branch: string;
}) {
  const queryClient = useQueryClient();
  const [resolving, setResolving] = useState<EquipmentAlert | null>(null);
  const [notes, setNotes] = useState("");
  const query = useQuery({
    queryKey: ["equipment-alerts", tenant?.id, tenant?.userId, tenant?.branchId, branch], enabled: !tenantLoading && Boolean(tenant?.id), retry: false,
    queryFn: async ({ signal }): Promise<AlertList> => {
      const response = await fetch(`/api/equipment/alerts?branchId=${encodeURIComponent(branch)}`, { signal });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, "No se pudieron cargar las alertas."));
      if (!Array.isArray(body?.data?.alerts) || !["ALL", "BRANCH", "NONE"].includes(body?.data?.scope?.kind) || typeof body?.data?.canWrite !== "boolean") throw new Error("La respuesta de alertas no es válida.");
      return body.data;
    },
  });
  const mutation = useMutation({
    mutationFn: async ({ id, action, notes }: { id: string; action: "ACKNOWLEDGE" | "RESOLVE"; notes?: string }) => {
      const response = await fetch(`/api/equipment/alerts/${encodeURIComponent(id)}?branchId=${encodeURIComponent(branch)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, notes }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, "No se pudo actualizar la alerta."));
      if (body?.data?.id !== id) throw new Error("No se pudo confirmar la actualización de la alerta. Vuelve a intentarlo.");
    },
    onSuccess: async () => {
      setResolving(null); setNotes("");
      await queryClient.invalidateQueries({ queryKey: ["equipment-alerts"] });
    },
  });

  if (tenantLoading) return <p role="status">Cargando alertas…</p>;
  if (!tenant?.id) return <p role="alert">No se pudo determinar tu empresa.</p>;
  if (query.isPending) return <p role="status">Cargando alertas…</p>;
  if (query.isError) return <div role="alert"><p>{query.error.message}</p><Button variant="outline" onClick={() => void query.refetch()}>Reintentar</Button></div>;
  if (query.data.scope.kind === "NONE") return <p>No tienes una sucursal asignada para consultar alertas.</p>;
  const alerts = query.data.alerts;
  return <div className="space-y-6">
    <div><h2 className="text-2xl font-bold">Alertas y Notificaciones</h2><p className="text-muted-foreground">Mantenimiento, garantías y servicios pendientes de atención</p></div>
    <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
      {Object.entries(types).map(([type, label]) => <Card key={type}><CardHeader><CardTitle className="text-sm">{label}</CardTitle></CardHeader>
        <CardContent className="text-2xl font-semibold">{alerts.filter(alert => alert.alertType === type).length}</CardContent></Card>)}
    </div>
    {mutation.isError && !resolving && <p role="alert" className="text-destructive">{mutation.error.message}</p>}
    <Card><CardHeader><CardTitle>Alertas pendientes</CardTitle></CardHeader><CardContent>
      {alerts.length === 0 ? <p>No hay alertas activas ni reconocidas en este alcance.</p> : <div className="overflow-x-auto"><Table>
        <TableHeader><TableRow><TableHead>Alerta</TableHead><TableHead>Equipo/Servicio</TableHead><TableHead>Severidad</TableHead><TableHead>Estado</TableHead><TableHead>Fecha límite</TableHead><TableHead>Acciones</TableHead></TableRow></TableHeader>
        <TableBody>{alerts.map(alert => <TableRow key={alert.id}>
          <TableCell><p className="font-medium">{alert.title}</p><p className="text-sm text-muted-foreground">{alert.description}</p></TableCell>
          <TableCell>{alert.equipment?.name || alert.service?.serviceName || "—"}</TableCell>
          <TableCell><Badge variant="outline">{alert.severity}</Badge></TableCell>
          <TableCell>{alert.status === "ACKNOWLEDGED" ? "Reconocida" : "Activa"}</TableCell>
          <TableCell>{alert.dueDate ? toDisplayDate(alert.dueDate).toLocaleDateString("es-MX") : "—"}</TableCell>
          <TableCell>{query.data.canWrite && <div className="flex gap-2">
            {alert.status === "ACTIVE" && <Button variant="outline" size="sm" disabled={mutation.isPending} onClick={() => mutation.mutate({ id: alert.id, action: "ACKNOWLEDGE" })}>Reconocer</Button>}
            <Button size="sm" disabled={mutation.isPending} onClick={() => { mutation.reset(); setResolving(alert); setNotes(""); }}>Resolver</Button>
          </div>}</TableCell>
        </TableRow>)}</TableBody>
      </Table></div>}
    </CardContent></Card>
    <Dialog open={resolving !== null} onOpenChange={open => { if (!open && !mutation.isPending) setResolving(null); }}>
      <DialogContent><DialogHeader><DialogTitle>Resolver alerta — {resolving?.title}</DialogTitle></DialogHeader>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (resolving && !mutation.isPending) mutation.mutate({ id: resolving.id, action: "RESOLVE", notes: notes.trim() }); }}>
          <Label htmlFor="alert-resolution">Resolución</Label><Textarea id="alert-resolution" required maxLength={2000} value={notes} onChange={event => setNotes(event.target.value)} />
          {mutation.isError && <p role="alert" className="text-destructive">{mutation.error.message}</p>}
          <Button type="submit" disabled={mutation.isPending || !notes.trim()}>Confirmar resolución</Button>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
