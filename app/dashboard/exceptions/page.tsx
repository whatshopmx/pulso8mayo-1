"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { DataTableSkeleton } from "@/components/shared/skeletons";
import {
  ArrowRight,
  RefreshCw,
  Coins,
  ShieldAlert,
  PackageX,
  Users,
  AlertTriangle,
  MessageCircle,
  Store,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import type {
  ExceptionSeverity,
  GroupException,
  QsrRiskCategory,
} from "@/lib/services/group-exceptions-service";
import {
  canMutateExceptionsRole,
  resolveCanonicalTarget,
  resolveLegacyFeedLinkLabel,
} from "@/lib/services/exception-ui-capabilities";
import { useSession } from "@/hooks/use-session";
import { ExceptionLifecycleActions } from "@/components/exceptions/exception-lifecycle-actions";
import type { ExceptionAssignee } from "@/lib/types/exception-assignee";
import { Label } from "@/components/ui/label";

const QSR_CATEGORIES: {
  id: QsrRiskCategory | "ALL";
  label: string;
  icon: typeof Coins;
  description: string;
}[] = [
  { id: "ALL", label: "Todas las Alertas", icon: AlertTriangle, description: "Visión integral de excepciones en la red" },
  { id: "DINERO", label: "Dinero & Caja", icon: Coins, description: "Arqueos descuadrados, TPVs y cancelaciones" },
  { id: "INOCUIDAD", label: "Inocuidad & Frío", icon: ShieldAlert, description: "NOM-251, temperaturas y auditorías" },
  { id: "ABASTO", label: "Mermas & Stock", icon: PackageX, description: "Desabasto en turno y mermas anómalas" },
  { id: "PERSONAL", label: "Personal & Turnos", icon: Users, description: "Faltas, retardos y cobertura de plantilla" },
];

const SEVERITY_LABELS: Record<ExceptionSeverity, string> = {
  fatal: "Fatal",
  critical: "Crítico",
  high: "Alto",
  warning: "Advertencia",
  info: "Info",
};

const SEVERITY_STYLES: Record<ExceptionSeverity, string> = {
  fatal: "bg-destructive/15 text-destructive dark:text-foreground border-destructive/30",
  critical: "bg-destructive/15 text-destructive dark:text-foreground border-destructive/30",
  high: "bg-warning/15 text-warning-text border-warning/30",
  warning: "bg-info/10 text-info border-info/20",
  info: "bg-muted text-muted-foreground border-muted-foreground/20",
};

export default function ExceptionsPage() {
  const { session } = useSession();
  const canMutate = canMutateExceptionsRole(session?.user?.role);
  const currentUserId = session?.user?.id ?? null;

  const [exceptions, setExceptions] = useState<GroupException[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [activeCategory, setActiveCategory] = useState<QsrRiskCategory | "ALL">("ALL");
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [assignees, setAssignees] = useState<ExceptionAssignee[]>([]);
  const [assigneesLoading, setAssigneesLoading] = useState(true);
  const [assigneesError, setAssigneesError] = useState(false);
  const hasFilters = activeCategory !== "ALL" || branchFilter !== "all" || severityFilter !== "all";

  function clearFilters() {
    setActiveCategory("ALL");
    setBranchFilter("all");
    setSeverityFilter("all");
  }

  const fetchAssignees = useCallback(async () => {
    setAssigneesLoading(true);
    setAssigneesError(false);
    try {
      const res = await fetch("/api/exceptions/assignees");
      const json = await res.json();
      if (!res.ok || !Array.isArray(json.data)) throw new Error("No se pudieron cargar los responsables.");
      setAssignees(json.data);
    } catch {
      setAssigneesError(true);
    } finally {
      setAssigneesLoading(false);
    }
  }, []);

  const fetchExceptions = useCallback(async () => {
    try {
      setLoading(true);
      setError(false);
      const res = await fetch("/api/group/exceptions");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setExceptions(json.data ?? []);
    } catch (err) {
      console.error("Error loading group exceptions:", err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchExceptions();
    fetchAssignees();
  }, [fetchExceptions, fetchAssignees]);

  // Lista única de sucursales para el filtro
  const branchList = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of exceptions) {
      if (e.branchId && e.branchName) {
        map.set(e.branchId, e.branchName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [exceptions]);

  // Conteo por categoría
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {
      ALL: exceptions.length,
      DINERO: 0,
      INOCUIDAD: 0,
      ABASTO: 0,
      PERSONAL: 0,
    };
    for (const e of exceptions) {
      if (e.qsrCategory) {
        counts[e.qsrCategory] = (counts[e.qsrCategory] || 0) + 1;
      }
    }
    return counts;
  }, [exceptions]);

  // Filtrado compuesto
  const filtered = useMemo(() => {
    return exceptions.filter((e) => {
      if (activeCategory !== "ALL" && e.qsrCategory !== activeCategory) {
        return false;
      }
      if (branchFilter !== "all" && e.branchId !== branchFilter) {
        return false;
      }
      if (severityFilter !== "all") {
        if (severityFilter === "critical_fatal" && e.severity !== "critical" && e.severity !== "fatal") {
          return false;
        }
        if (severityFilter === "high" && e.severity !== "high") {
          return false;
        }
      }
      return true;
    });
  }, [exceptions, activeCategory, branchFilter, severityFilter]);

  return (
    <PageContainer>
      <PageHeader
        title="Centro de Excepciones & Riesgos"
        description="Prioriza y resuelve desviaciones de caja, cadena de frío, desabastos y personal en tus sucursales."
        actions={
          <Button variant="outline" size="sm" className="min-h-11" onClick={fetchExceptions} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-2 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </Button>
        }
      />

      {/* Pestañas de categorías QSR con contadores */}
      <div role="group" aria-label="Filtrar por categoría de riesgo" className="grid grid-cols-1 min-[400px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {QSR_CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const count = categoryCounts[cat.id] ?? 0;
          const isSelected = activeCategory === cat.id;

          return (
            <button
              key={cat.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setActiveCategory(cat.id)}
              className={`min-w-0 flex flex-col text-left p-3.5 rounded-xl border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                isSelected
                  ? "bg-accent border-primary"
                  : "bg-muted/30 hover:bg-muted/60 border-border/70 text-muted-foreground"
              }`}
            >
              <div className="flex items-start justify-between gap-2 w-full">
                <div className="flex items-start gap-2 min-w-0">
                  <Icon aria-hidden="true" className={`w-4 h-4 shrink-0 ${isSelected ? "text-primary" : "text-muted-foreground"}`} />
                  <span className={`text-xs font-semibold ${isSelected ? "text-foreground" : ""}`}>
                    {cat.label}
                  </span>
                </div>
                <Badge
                  variant={isSelected ? "default" : "secondary"}
                  className="text-xs px-1.5 py-0 h-5 min-w-[20px] flex items-center justify-center font-bold"
                >
                  {count}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1.5">
                {cat.description}
              </p>
            </button>
          );
        })}
      </div>

      {/* Filtros secundarios: Sucursal y Severidad */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="space-y-1.5 w-full sm:w-auto">
        <Label htmlFor="exceptions-branch">Sucursal</Label>
        <Select value={branchFilter} onValueChange={setBranchFilter}>
          <SelectTrigger id="exceptions-branch" aria-label="Sucursal" className="w-full sm:w-[200px] data-[size=default]:h-11 shadow-none">
            <SelectValue placeholder="Todas las sucursales" />
          </SelectTrigger>
          <SelectContent className="shadow-none">
            <SelectItem className="min-h-11" value="all">Todas las sucursales</SelectItem>
            {branchList.map((b) => (
              <SelectItem className="min-h-11" key={b.id} value={b.id}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        </div>

        <div className="space-y-1.5 w-full sm:w-auto">
        <Label htmlFor="exceptions-severity">Severidad</Label>
        <Select value={severityFilter} onValueChange={setSeverityFilter}>
          <SelectTrigger id="exceptions-severity" aria-label="Severidad" className="w-full sm:w-[200px] data-[size=default]:h-11 shadow-none">
            <SelectValue placeholder="Severidad" />
          </SelectTrigger>
          <SelectContent className="shadow-none">
            <SelectItem className="min-h-11" value="all">Todas las severidades</SelectItem>
            <SelectItem className="min-h-11" value="critical_fatal">Críticas y Fatales</SelectItem>
            <SelectItem className="min-h-11" value="high">Altas</SelectItem>
          </SelectContent>
        </Select>
        </div>
        {hasFilters && (
          <Button variant="ghost" className="min-h-11 self-end" onClick={clearFilters}>Limpiar filtros</Button>
        )}

        {!loading && !error && (
          <span role="status" aria-live="polite" aria-atomic="true" className="text-xs text-muted-foreground sm:ml-auto">
            Mostrando {filtered.length} de {exceptions.length} excepciones activas
            <span className="block">Los contadores por categoría muestran toda la red disponible.</span>
          </span>
        )}
      </div>

      {/* Lista de excepciones QSR con resolución en 1 clic */}
      {loading ? (
        <DataTableSkeleton />
      ) : error ? (
        <ErrorState
          className="[&_button]:min-h-11"
          message="No se pudieron cargar las excepciones de la red."
          onRetry={fetchExceptions}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          className="[&_button]:min-h-11"
          icon={Store}
          title={exceptions.length > 0 ? "No hay coincidencias con estos filtros" : "Sin excepciones activas"}
          description={exceptions.length > 0
            ? "Hay excepciones activas fuera de esta selección. Limpia los filtros para volver a verlas."
            : "No se detectan desvíos en caja, frío, insumos ni plantilla en la red disponible."}
          action={hasFilters ? { label: "Limpiar filtros", onClick: clearFilters } : undefined}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const action = item.action;

            return (
              <Card
                key={`${item.sourceTable}-${item.id}`}
                className="hover:border-primary/40 transition-colors"
              >
                <CardContent className="p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="outline" className={SEVERITY_STYLES[item.severity]}>
                        {SEVERITY_LABELS[item.severity]}
                      </Badge>
                      <Badge variant="outline" className="bg-muted text-muted-foreground">
                        {QSR_CATEGORIES.find(category => category.id === item.qsrCategory)?.label ?? item.qsrCategory}
                      </Badge>
                      {item.branchName && (
                        <span className="text-xs font-semibold text-foreground flex items-center gap-1">
                          <Store className="w-3 h-3 text-muted-foreground" />
                          {item.branchName}
                        </span>
                      )}
                      {item.detectedAt && (
                        <span className="text-xs text-muted-foreground">
                          · hace {formatDistanceToNow(new Date(item.detectedAt), { locale: es })}
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-semibold text-foreground break-words">
                      {item.title}
                    </p>

                    {item.description && (
                      <p className="text-sm text-muted-foreground whitespace-pre-line break-words max-w-prose">
                        {item.description}
                      </p>
                    )}

                    {item.estimatedImpact && (
                      <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-muted/60 text-xs font-medium text-muted-foreground mt-1">
                        <AlertTriangle className="w-3 h-3 text-warning-text shrink-0" />
                        <span>{item.estimatedImpact}</span>
                      </div>
                    )}
                  </div>

                  {/* Acciones resolutivas: lifecycle canónico o enlace honesto al módulo */}
                  <div className="flex items-center gap-2 min-w-0 w-full xl:w-auto xl:max-w-md xl:self-center">
                    {(() => {
                      const canonicalTarget = resolveCanonicalTarget(item);
                      if (canonicalTarget) {
                        return (
                          <ExceptionLifecycleActions
                            exceptionId={canonicalTarget.exceptionId}
                            lifecycle={canonicalTarget.lifecycle}
                            canMutate={canMutate}
                            currentUserId={currentUserId}
                            branchId={item.branchId}
                            assignees={assignees}
                            assigneesLoading={assigneesLoading}
                            assigneesError={assigneesError}
                            onRetryAssignees={fetchAssignees}
                            onDone={fetchExceptions}
                          />
                        );
                      }
                      return (
                        <div className="flex flex-col items-start xl:items-end gap-1.5 min-w-0">
                          <p className="text-xs text-muted-foreground">Se atiende en el módulo de origen</p>
                          <div className="flex items-center gap-2 flex-wrap">
                            {action && action.whatsappSuggestedMessage && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="text-xs min-h-11 h-auto max-w-full whitespace-normal border-success/30 text-success-text hover:bg-success/10"
                                onClick={() => {
                                  const url = `https://wa.me/?text=${encodeURIComponent(action.whatsappSuggestedMessage!)}`;
                                  window.open(url, "_blank", "noopener,noreferrer");
                                }}
                              >
                                <MessageCircle className="w-3.5 h-3.5 mr-1" />
                                <span className="min-w-0">Preparar aviso en WhatsApp</span>
                              </Button>
                            )}

                            <Button asChild variant="outline" size="sm" className="text-xs min-h-11 h-auto max-w-full whitespace-normal">
                              <Link href={action?.url || item.deepLinkUrl}>
                                <span className="min-w-0">{resolveLegacyFeedLinkLabel(action?.label)}</span>
                                <ArrowRight className="w-3.5 h-3.5 ml-1" />
                              </Link>
                            </Button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </PageContainer>
  );
}
