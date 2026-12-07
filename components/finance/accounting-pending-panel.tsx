"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { accountingSourceMeta, ledgerRequest } from "./accounting-types";

export interface PendingAccountingEvent {
  id: string;
  branchId: string | null;
  sourceType: string;
  sourceId: string;
  eventType: string;
  sourceVersion: number;
  accountingDate: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  nextAttemptAt: string;
  ageSeconds: number;
}

interface PendingPayload {
  items: PendingAccountingEvent[];
  total: number;
  page: number;
  pageSize: number;
}

function formatAge(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  const hours = Math.floor(seconds / 3600);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

export function AccountingPendingPanel({
  branchId,
  branches,
  canRetry,
  onCountChange,
  onResolved,
}: {
  branchId: string | null;
  branches: { id: string; name: string }[];
  canRetry: boolean;
  onCountChange?: (count: number) => void;
  onResolved?: (journalId?: string) => void;
}) {
  const [data, setData] = useState<PendingPayload | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: "25" });
      if (branchId) qs.set("branchId", branchId);
      const res = await ledgerRequest<PendingPayload>(`/api/finance/accounting/pending?${qs.toString()}`);
      setData(res);
      onCountChange?.(res.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron consultar los hechos pendientes.");
    } finally {
      setLoading(false);
    }
  }, [page, branchId, onCountChange]);

  useEffect(() => {
    void load();
  }, [load]);

  async function retry(eventId: string) {
    setRetryingId(eventId);
    setError("");
    setNotice("");
    try {
      const result = await ledgerRequest<{ journal: { id: string } | null; reason: string | null }>(
        "/api/finance/accounting/pending",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ eventId }),
        },
      );
      if (result.journal) {
        setNotice("Hecho contabilizado y póliza publicada correctamente.");
        onResolved?.(result.journal.id);
      } else {
        setNotice(result.reason ?? "El hecho sigue pendiente; revisa la regla o el documento origen.");
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo reintentar el hecho contable.");
    } finally {
      setRetryingId(null);
    }
  }

  const branchName = (id: string | null) => (id ? branches.find((b) => b.id === id)?.name ?? id : "Corporativo");

  return (
    <section aria-label="Hechos contables pendientes" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Cola de hechos contables pendientes</h2>
          <p className="text-xs text-muted-foreground">
            Eventos operativos que no pudieron generar póliza automáticamente (por ejemplo, falta de regla, cuenta o recepción previa).
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void load()}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Actualizar cola
        </Button>
      </div>

      {notice && (
        <p role="status" className="rounded-md bg-muted px-4 py-2.5 text-sm">
          {notice}
        </p>
      )}
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Consultando hechos pendientes…
        </p>
      ) : !data || data.items.length === 0 ? (
        <div className="rounded-lg border bg-card p-6 text-center text-sm text-muted-foreground">
          No hay hechos contables pendientes en este ámbito.
        </div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2.5 font-medium">Origen y evento</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Fecha</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Sucursal</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Motivo / último error</th>
                  <th scope="col" className="px-3 py-2.5 font-medium text-right">Intentos</th>
                  <th scope="col" className="px-3 py-2.5 font-medium text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.items.map((item) => {
                  const meta = accountingSourceMeta(item.sourceType, item.sourceId);
                  return (
                    <tr key={item.id}>
                      <td className="px-3 py-2.5">
                        <p className="font-medium">{meta.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {item.eventType} · {formatAge(item.ageSeconds)} en cola
                          {meta.href && (
                            <>
                              {" · "}
                              <Link href={meta.href} className="text-primary underline underline-offset-2">
                                Ver módulo origen
                              </Link>
                            </>
                          )}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{item.accountingDate}</td>
                      <td className="px-3 py-2.5">{branchName(item.branchId)}</td>
                      <td className="max-w-sm px-3 py-2.5 text-xs text-muted-foreground break-words">
                        {item.lastError ?? "Pendiente de primer intento."}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{item.attempts}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        {canRetry ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={retryingId !== null}
                            onClick={() => void retry(item.id)}
                          >
                            <RotateCcw className={`mr-1.5 h-3.5 w-3.5 ${retryingId === item.id ? "animate-spin" : ""}`} />
                            {retryingId === item.id ? "Reintentando…" : "Reintentar"}
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">Solo publicación</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.total > data.pageSize && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                Página {page} · {data.total} pendiente(s) en total
              </span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Anterior
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page * data.pageSize >= data.total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Siguiente
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
