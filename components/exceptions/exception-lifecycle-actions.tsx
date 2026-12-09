"use client";

import { useId, useMemo, useState } from "react";
import { AlertTriangle, Clock, Lock, Paperclip, ShieldCheck, UserCheck } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import type {
  ExceptionEvent,
  ExceptionStatus,
} from "@/lib/services/exception-lifecycle";
import {
  computeExceptionUiCapabilities,
} from "@/lib/services/exception-ui-capabilities";
import type { GroupExceptionLifecycle } from "@/lib/services/group-exceptions-service";
import { ExceptionEvidenceDialog } from "./exception-evidence-dialog";
import type { ExceptionAssignee } from "@/lib/types/exception-assignee";

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Administración", OWNER: "Propietario", ADMIN: "Administrador",
  GERENTE: "Gerente", SUPERVISOR: "Supervisor", EMPLEADO: "Empleado", READONLY: "Consulta",
};

const STATUS_LABELS: Record<ExceptionStatus, string> = {
  OPEN: "Abierta",
  ASSIGNED: "Asignada",
  IN_ACTION: "En acción",
  RESOLVED: "Resuelta",
  VERIFIED: "Verificada",
  CLOSED: "Cerrada",
  REOPENED: "Reabierta",
  ESCALATED: "Escalada",
  CANCELLED: "Cancelada",
};

interface EventMeta {
  label: string;
  path: string;
  input: "none" | "owner" | "text";
  field?: "resolution" | "reason";
  placeholder?: string;
  required: boolean;
}

const EVENT_META: Record<ExceptionEvent, EventMeta> = {
  ASSIGN: { label: "Asignar", path: "assign", input: "owner", required: true },
  START_ACTION: { label: "Iniciar acción", path: "start-action", input: "none", required: false },
  RESOLVE: {
    label: "Resolver",
    path: "resolve",
    input: "text",
    field: "resolution",
    placeholder: "¿Qué se hizo para corregirlo?",
    required: true,
  },
  VERIFY: { label: "Verificar", path: "verify", input: "none", required: false },
  CLOSE: { label: "Cerrar", path: "close", input: "none", required: false },
  REOPEN: {
    label: "Reabrir",
    path: "reopen",
    input: "text",
    field: "reason",
    placeholder: "¿Por qué se reabre?",
    required: true,
  },
  ESCALATE: {
    label: "Escalar",
    path: "escalate",
    input: "text",
    field: "reason",
    placeholder: "Motivo (opcional)",
    required: false,
  },
  CANCEL: {
    label: "Cancelar",
    path: "cancel",
    input: "text",
    field: "reason",
    placeholder: "Motivo (opcional)",
    required: false,
  },
};

export interface ExceptionLifecycleActionsProps {
  exceptionId: string;
  lifecycle: GroupExceptionLifecycle;
  /** EXC-05: capacidad efectiva del rol (`exceptions:update`). Default `true` por compatibilidad. */
  canMutate?: boolean;
  /** EXC-05: usuario en sesión para reflejar segregación de funciones (`VERIFY`). */
  currentUserId?: string | null;
  /** EXC-05: aviso de conflicto concurrente inicial (para pruebas/estado recuperado). */
  initialConflictMessage?: string | null;
  branchId?: string | null;
  assignees?: ExceptionAssignee[];
  assigneesLoading?: boolean;
  assigneesError?: boolean;
  onRetryAssignees?: () => void;
  onDone: () => void;
}

export interface LifecycleSubmitResult {
  ok: boolean;
  conflict: boolean;
  status: number;
  message: string;
}

/**
 * Ejecuta una transición canónica contra `/api/exceptions/:id/:action` enviando
 * `expectedStatus` para detección de conflicto concurrente (`409 Conflict`).
 */
export async function submitExceptionLifecycleAction(params: {
  exceptionId: string;
  event: ExceptionEvent;
  expectedStatus: ExceptionStatus;
  value?: string;
  fetchImpl?: typeof fetch;
}): Promise<LifecycleSubmitResult> {
  const meta = EVENT_META[params.event];
  const trimmed = (params.value ?? "").trim();
  const body: Record<string, unknown> = {
    expectedStatus: params.expectedStatus,
  };
  if (meta.input === "owner") {
    body.ownerId = trimmed;
  } else if (meta.field && trimmed) {
    body[meta.field] = trimmed;
  }

  const doFetch = params.fetchImpl ?? fetch;
  const res = await doFetch(`/api/exceptions/${params.exceptionId}/${meta.path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const serverMessage =
      json?.error?.message ??
      (res.status === 409
        ? "Conflicto concurrente: la excepción cambió en otra sesión."
        : "No se pudo completar la acción.");
    return {
      ok: false,
      conflict: res.status === 409,
      status: res.status,
      message: serverMessage,
    };
  }

  return {
    ok: true,
    conflict: false,
    status: res.status,
    message: `${meta.label}: listo`,
  };
}

/**
 * Acciones de lifecycle canónico para una excepción del feed.
 *
 * Solo se ofrece lo que es legal desde el estado actual (`allowedEvents`) y
 * autorizado para el rol/usuario (`computeExceptionUiCapabilities`). Ante un
 * `409 Conflict`, muestra aviso explícito y recarga el estado desde el servidor.
 */
export function ExceptionLifecycleActions({
  exceptionId,
  lifecycle,
  canMutate = true,
  currentUserId = null,
  initialConflictMessage = null,
  branchId = null,
  assignees = [],
  assigneesLoading = false,
  assigneesError = false,
  onRetryAssignees,
  onDone,
}: ExceptionLifecycleActionsProps) {
  const [openEvent, setOpenEvent] = useState<ExceptionEvent | null>(null);
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [conflictMessage, setConflictMessage] = useState<string | null>(
    initialConflictMessage,
  );
  const [evidenceDialogOpen, setEvidenceDialogOpen] = useState(false);
  const [personSearch, setPersonSearch] = useState("");
  const fieldId = useId();
  const owner = assignees.find(person => person.id === lifecycle.ownerId);
  const matchingPeople = useMemo(() => {
    const query = personSearch.trim().toLocaleLowerCase("es-MX");
    return assignees.filter(person =>
      `${person.name ?? ""} ${ROLE_LABELS[person.role] ?? person.role} ${person.branchName ?? ""}`.toLocaleLowerCase("es-MX").includes(query),
    ).sort((a, b) => Number(b.branchId === branchId) - Number(a.branchId === branchId)
      || (a.name ?? "").localeCompare(b.name ?? "", "es"));
  }, [assignees, personSearch, branchId]);
  const validOwner = !assigneesLoading && !assigneesError && assignees.some(person => person.id === value);

  const capabilities = computeExceptionUiCapabilities({
    lifecycle,
    canUpdate: canMutate,
    currentUserId,
  });
  const primary = capabilities.primaryAction;
  const others = capabilities.secondaryActions;

  const slaPast =
    lifecycle.slaDueAt && new Date(lifecycle.slaDueAt).getTime() < Date.now();

  async function submit() {
    if (!openEvent) return;
    const meta = EVENT_META[openEvent];
    const trimmed = value.trim();
    if (meta.required && !trimmed) return;
    if (meta.input === "owner" && !validOwner) return;

    setSubmitting(true);
    setConflictMessage(null);
    try {
      const outcome = await submitExceptionLifecycleAction({
        exceptionId,
        event: openEvent,
        expectedStatus: lifecycle.status,
        value: trimmed,
      });

      if (!outcome.ok) {
        if (outcome.conflict) {
          const msg = `Conflicto concurrente: ${outcome.message} Actualizando estado…`;
          setConflictMessage(msg);
          setOpenEvent(null);
          setValue("");
          toast.error(msg);
          onDone();
          return;
        }
        throw new Error(outcome.message);
      }

      toast.success(outcome.message);
      setOpenEvent(null);
      setValue("");
      onDone();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "No se pudo completar la acción.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-start xl:items-end gap-2 min-w-0 w-full">
      <div className="flex items-center gap-1.5 flex-wrap xl:justify-end">
        <Badge variant="outline" className="text-xs font-medium">
          {STATUS_LABELS[lifecycle.status]}
        </Badge>

        {lifecycle.ownerId ? (
          <Badge variant="outline" className="text-xs gap-1 text-muted-foreground whitespace-normal break-words">
            <UserCheck className="w-3 h-3" />
            Responsable: {owner?.name || (assigneesLoading ? "cargando nombre…" : "nombre no disponible")}
          </Badge>
        ) : (
          <Badge variant="outline" className="text-xs text-muted-foreground">
            Sin responsable
          </Badge>
        )}

        {lifecycle.slaDueAt && (
          <Badge
            variant="outline"
            className={
              slaPast
                ? "text-xs gap-1 border-destructive/30 bg-destructive/10 text-destructive dark:text-foreground"
                : "text-xs gap-1 text-muted-foreground"
            }
          >
            {slaPast ? (
              <Clock className="w-3 h-3" />
            ) : (
              <ShieldCheck className="w-3 h-3" />
            )}
            {slaPast
              ? "Plazo vencido"
              : `Vence en ${formatDistanceToNow(new Date(lifecycle.slaDueAt), {
                  locale: es,
                })}`}
          </Badge>
        )}

        {capabilities.readOnlyReason && (
          <Badge variant="outline" className="text-xs gap-1 text-muted-foreground">
            <Lock className="w-3 h-3" />
            {capabilities.readOnlyReason}
          </Badge>
        )}
      </div>

      {conflictMessage && (
        <div
          role="alert"
          className="flex items-center gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1 text-xs text-warning-text max-w-sm"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{conflictMessage}</span>
        </div>
      )}

      {capabilities.canMutate && capabilities.blockedActions.length > 0 && (
        <div className="text-xs text-muted-foreground flex items-center gap-1">
          <Lock className="w-3 h-3 shrink-0" />
          <span>{capabilities.blockedActions[0].reason}</span>
        </div>
      )}

      <div className="flex items-center gap-2 flex-wrap xl:justify-end">
        <Button
          variant="outline"
          size="sm"
          className="text-xs min-h-11 h-auto whitespace-normal gap-1.5"
          onClick={() => setEvidenceDialogOpen(true)}
        >
          <Paperclip className="w-3.5 h-3.5" />
          Evidencias
        </Button>
        {capabilities.canMutate && primary && (
          <Button
            size="sm"
            className="text-xs min-h-11 h-auto whitespace-normal"
            onClick={() => {
              setConflictMessage(null);
              setValue("");
              setPersonSearch("");
              setOpenEvent(primary);
            }}
          >
            {EVENT_META[primary].label}
          </Button>
        )}
        {capabilities.canMutate &&
          others.map((event) => (
            <Button
              key={event}
              variant="outline"
              size="sm"
              className="text-xs min-h-11 h-auto whitespace-normal"
              onClick={() => {
                setConflictMessage(null);
                setValue("");
                setPersonSearch("");
                setOpenEvent(event);
              }}
            >
              {EVENT_META[event].label}
            </Button>
          ))}
      </div>

      <Dialog
        open={openEvent !== null}
        onOpenChange={(open) => {
          if (!open && !submitting) {
            setOpenEvent(null);
            setValue("");
          }
        }}
      >
        <DialogContent className="[&>[data-slot=dialog-close]]:size-11">
          {openEvent && (
            <>
              <DialogHeader>
                <DialogTitle>{EVENT_META[openEvent].label}</DialogTitle>
                <DialogDescription>
                  {openEvent === "ASSIGN"
                    ? "Busca a la persona responsable por nombre o sucursal. Las personas de esta sucursal aparecen primero."
                    : "La acción queda registrada en la auditoría de la excepción."}
                </DialogDescription>
              </DialogHeader>

              {EVENT_META[openEvent].input === "owner" && (
                <div className="space-y-2">
                  <Label htmlFor={`${fieldId}-owner-search`}>Buscar responsable</Label>
                  <Input
                    id={`${fieldId}-owner-search`}
                    value={personSearch}
                    onChange={(e) => setPersonSearch(e.target.value)}
                    placeholder="Nombre, rol o sucursal"
                    className="min-h-11 text-base"
                    disabled={submitting}
                    autoFocus
                  />
                  {assigneesLoading ? (
                    <p role="status" className="text-sm text-muted-foreground">Cargando responsables…</p>
                  ) : assigneesError ? (
                    <div role="alert" className="space-y-2 text-sm">
                      <p>No se pudieron cargar los responsables.</p>
                      {onRetryAssignees && <Button variant="outline" className="min-h-11" onClick={onRetryAssignees}>Reintentar</Button>}
                    </div>
                  ) : (
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium">Responsable</legend>
                      <div className="max-h-60 overflow-y-auto space-y-1 rounded-md border p-1">
                        {matchingPeople.length === 0 ? (
                          <p className="p-3 text-sm text-muted-foreground">
                            {assignees.length ? "No hay personas que coincidan. Prueba otro nombre o sucursal." : "No hay personas disponibles en tu alcance de sucursales."}
                          </p>
                        ) : matchingPeople.map(person => (
                          <label key={person.id} className="flex min-h-11 items-center gap-3 rounded-md p-3 cursor-pointer hover:bg-muted has-[:checked]:bg-accent focus-within:outline-2 focus-within:outline-ring">
                            <input type="radio" name={`${fieldId}-owner`} value={person.id}
                              checked={value === person.id} onChange={() => setValue(person.id)} disabled={submitting}
                              className="size-4 shrink-0 accent-primary" />
                            <span className="min-w-0 break-words">
                              <span className="block text-sm font-medium">{person.name || "Persona sin nombre"}</span>
                              <span className="block text-xs text-muted-foreground">{ROLE_LABELS[person.role] ?? person.role} · {person.branchName ?? "Sin sucursal asignada"}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {value && <p className="text-sm">Seleccionado: {assignees.find(person => person.id === value)?.name || "Persona sin nombre"}</p>}
                </div>
              )}

              {EVENT_META[openEvent].input === "text" && (
                <div className="space-y-2">
                  <Label htmlFor={`${fieldId}-text`}>
                    {openEvent === "RESOLVE" ? "Resolución" : "Motivo"}
                  </Label>
                  <Textarea
                    id={`${fieldId}-text`}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder={EVENT_META[openEvent].placeholder}
                    rows={3}
                    className="text-base"
                    disabled={submitting}
                    autoFocus
                  />
                </div>
              )}

              <DialogFooter>
                <Button
                  variant="outline"
                  className="min-h-11"
                  onClick={() => {
                    setOpenEvent(null);
                    setValue("");
                  }}
                  disabled={submitting}
                >
                  Cancelar
                </Button>
                <Button
                  className="min-h-11"
                  onClick={submit}
                  disabled={
                    submitting ||
                    (EVENT_META[openEvent].input === "owner" && !validOwner) ||
                    (EVENT_META[openEvent].required && !value.trim())
                  }
                >
                  {submitting ? "Procesando…" : EVENT_META[openEvent].label}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ExceptionEvidenceDialog
        exceptionId={exceptionId}
        open={evidenceDialogOpen}
        onOpenChange={setEvidenceDialogOpen}
        onEvidenceChanged={onDone}
      />
    </div>
  );
}
