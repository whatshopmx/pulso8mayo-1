"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { formatCents } from "@/lib/utils";
import { apiErrorMessage } from "@/lib/api/error";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Loader2,
  Plus,
  RefreshCw,
  Wallet,
  FileText,
  ArrowRight,
  Search,
  DollarSign,
  Calendar,
  AlertCircle,
  Building2,
  Clock,
  Download,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { toast } from "sonner";
import { CreatePaymentRunModal } from "./create-payment-run-modal";
import { TreasuryCashSource } from "./treasury-cash-source";
import { CreateRecurringContractModal } from "./create-recurring-contract-modal";
import { useSession } from "@/hooks/use-session";
import { useBranch } from "@/lib/branch-context";
import { filtroDeRol } from "@/lib/treasury/disbursement-policy";
import { toDisplayDate } from "@/lib/business-date";

const STATUS_CONFIG: Record<
  string,
  { label: string; variant: "default" | "secondary" | "outline" | "destructive"; className?: string }
> = {
  DRAFT: {
    label: "Borrador",
    variant: "outline",
    className: "bg-muted text-muted-foreground border-border font-medium",
  },
  PENDING_APPROVAL: {
    label: "Pendiente Aprobación",
    variant: "outline",
    className: "bg-warning/10 text-warning-text border-warning/25 font-medium",
  },
  PENDING: {
    label: "Pendiente Aprobación",
    variant: "outline",
    className: "bg-warning/10 text-warning-text border-warning/25 font-medium",
  },
  APPROVED: {
    label: "Aprobada",
    variant: "default",
    className: "bg-success/10 text-success-text border-success/20 font-medium",
  },
  PROCESSING: {
    label: "En Proceso",
    variant: "outline",
    className: "bg-info/10 text-info border-info/20 font-medium",
  },
  COMPLETED: {
    label: "Pagada / Completada",
    variant: "secondary",
    className: "bg-success/10 text-success-text border-success/20 font-medium",
  },
  EXECUTED: { label: "Pagada", variant: "secondary" },
  PAID: { label: "Pagada", variant: "secondary" },
  CANCELLED: { label: "Cancelada", variant: "destructive" },
  REJECTED: { label: "Rechazada", variant: "destructive" },
};

const CONTRACT_TYPE_MAP: Record<string, string> = {
  RENTA: "Renta de Local",
  RENTAL: "Renta de Local",
  SERVICIO_BASICO: "Servicios Básicos (CFE/Agua)",
  UTILITIES: "Servicios Básicos (CFE/Agua)",
  SERVICIOS: "Servicios Básicos (CFE/Agua)",
  MANTENIMIENTO: "Mantenimiento",
  MAINTENANCE: "Mantenimiento",
  SOFTWARE: "Licencias / SaaS",
  OTHER: "Otro / Varios",
};

const FREQUENCY_MAP: Record<string, string> = {
  MONTHLY: "Mensual",
  MENSUAL: "Mensual",
  WEEKLY: "Semanal",
  BIWEEKLY: "Quincenal",
  QUARTERLY: "Trimestral",
  ANNUAL: "Anual",
};

function getDueDateUrgency(dateStr: string) {
  if (!dateStr) return null;
  const target = new Date(dateStr);
  const now = new Date();
  target.setHours(0, 0, 0, 0);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return { label: "Vencido", className: "bg-destructive/10 text-destructive border-destructive/20" };
  }
  if (diffDays === 0) {
    return { label: "Vence hoy", className: "bg-warning/15 text-warning-text border-warning/30" };
  }
  if (diffDays <= 3) {
    return { label: `Vence en ${diffDays}d`, className: "bg-warning/10 text-warning-text border-warning/25" };
  }
  return { label: `En ${diffDays}d`, className: "text-muted-foreground border-border/50" };
}

interface TreasuryPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface TreasurySummary {
  openRunsCents: number;
  openRunsCount: number;
  paidRunsCents: number;
  paidRunsCount: number;
  pendingApprovalCents: number;
  pendingRunsCount: number;
  readyForSpeiCount: number;
  historyCount: number;
}

const PAGE_SIZE = 20;

export function TreasuryDashboard() {
  const [data, setData] = useState<{
    paymentRuns: any[];
    recurringContracts: any[];
    pagination?: TreasuryPagination;
    summary?: TreasurySummary;
  } | null>(null);
  // C18 — bajar el layout SPEI entrega las CLABEs en claro del grupo. La ruta lo
  // exige con `requireRoleApi` desde antes; el botón se calcula con el mismo
  // filtro para que quien no puede no lo vea activo y lea por qué.
  const { session } = useSession();
  const { selectedBranchId } = useBranch();
  const veredictoDescarga = filtroDeRol("DESCARGAR", {
    role: (session?.user?.role ?? null) as never,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"active" | "history">("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Debounce búsqueda hacia el servidor para soportar paginación real.
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Reiniciar a página 1 al cambiar sucursal.
  useEffect(() => {
    setPage(1);
  }, [selectedBranchId]);

  // Keyboard shortcut '/' to focus search input
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          view,
          page: String(page),
          pageSize: String(PAGE_SIZE),
        });
        if (selectedBranchId) params.set("branchId", selectedBranchId);
        if (statusFilter !== "ALL") params.set("status", statusFilter);
        if (debouncedSearch) params.set("q", debouncedSearch);

        const res = await fetch(`/api/finance/treasury?${params.toString()}`);
        const json = await res.json();
        if (res.ok && json.success) {
          setData(json.data);
        } else {
          setError(apiErrorMessage(json, "Error al cargar la tesorería"));
        }
      } catch {
        setError("Error de conexión con el servicio de tesorería");
      } finally {
        setLoading(false);
      }
    },
    [view, page, selectedBranchId, statusFilter, debouncedSearch],
  );

  useEffect(() => {
    load();
  }, [load]);

  const paymentRuns = data?.paymentRuns || [];
  const rawRecurringContracts = data?.recurringContracts || [];
  const pagination: TreasuryPagination = data?.pagination ?? {
    page,
    pageSize: PAGE_SIZE,
    total: paymentRuns.length,
    totalPages: 1,
  };
  const summary: TreasurySummary = data?.summary ?? {
    openRunsCents: 0,
    openRunsCount: 0,
    paidRunsCents: 0,
    paidRunsCount: 0,
    pendingApprovalCents: 0,
    pendingRunsCount: 0,
    readyForSpeiCount: 0,
    historyCount: 0,
  };

  const recurringContracts = useMemo(() => {
    return rawRecurringContracts.filter((contract) => {
      return (
        !searchQuery ||
        contract.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        contract.contractType?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        contract.vendorName?.toLowerCase().includes(searchQuery.toLowerCase())
      );
    });
  }, [rawRecurringContracts, searchQuery]);

  const downloadLayout = async (
    runId: string,
    runTitle: string,
    format: "SPEI_CSV" = "SPEI_CSV"
  ) => {
    try {
      const res = await fetch(`/api/finance/treasury/runs/${runId}/layout?format=${format}`);
      const json = await res.json();
      if (res.ok && json.success) {
        const blob = new Blob([json.data.content], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        const formatLabel = "spei.csv";
        a.download = `layout_${(json.data.runTitle || runTitle || "corrida").replace(/\s+/g, "_")}_${formatLabel}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        const nombreFormato = "SPEI (CSV)";

        // Las dos cifras juntas, siempre. Antes el toast decía "N registros
        // listos" con un `recordCount` que no cuadraba con las partidas de la
        // corrida, porque nómina, caja chica e impuestos se descartaban en
        // silencio: la dueña subía al banco un archivo por menos dinero del que
        // había firmado y no tenía cómo enterarse.
        const excluidas = Number(json.data.excludedCount || 0);
        const partidas = Number(json.data.itemCount || 0);

        toast.success("Layout bancario descargado", {
          description:
            `Formato ${nombreFormato}: ${json.data.recordCount || 0} transferencias por $${json.data.totalPesos} MXN` +
            (excluidas > 0
              ? `. ${excluidas} de ${partidas} partidas quedaron fuera del archivo ($${((json.data.excludedAmountCents || 0) / 100).toFixed(2)} MXN) — revísalas antes de dar por pagada la corrida.`
              : "."),
          duration: excluidas > 0 ? 12_000 : 6_000,
        });

        // El detalle de cada exclusión, con lo que hay que hacer para
        // resolverla. Un toast por partida satura la pantalla, así que van
        // agrupadas en uno solo, en el orden en que salieron.
        if (Array.isArray(json.data.excluded) && json.data.excluded.length > 0) {
          toast.warning("Partidas que no viajan en el archivo", {
            description: json.data.excluded
              .map((e: { motivo: string }) => `• ${e.motivo}`)
              .join("\n"),
            duration: 20_000,
          });
        }

        // Avisos que no impiden el pago pero cambian a dónde va: una CLABE que
        // el proveedor movió después de que se firmó la corrida, por ejemplo.
        if (Array.isArray(json.data.avisos) && json.data.avisos.length > 0) {
          toast.warning("Revisa antes de subirlo al banco", {
            description: json.data.avisos.join("\n"),
            duration: 20_000,
          });
        }
      } else {
        toast.error("Error al descargar layout", {
          description: apiErrorMessage(
            json,
            "No se pudo generar el archivo de dispersión."
          ),
          duration: 12_000,
        });
      }
    } catch (e) {
      toast.error("Error de conexión", { description: "No se pudo contactar al servidor bancario." });
    }
  };

  const {
    openRunsCents,
    openRunsCount,
    paidRunsCents,
    paidRunsCount,
    pendingApprovalCents,
    pendingRunsCount,
    readyForSpeiCount,
    historyCount,
  } = summary;

  /**
   * Compromiso recurrente equivalente a un mes.
   *
   * Antes esto sumaba `baseAmountCents` de TODOS los contratos y rotulaba el
   * total como "MXN/mes": una licencia anual de $120,000 entraba completa como
   * si se pagara cada mes, y el número que el dueño usa para saber cuánto tiene
   * comprometido salía inflado por un factor de doce.
   *
   * Un contrato de frecuencia desconocida se cuenta como mensual —es la
   * omisión de la columna— pero se cuenta aparte para poder decirlo.
   */
  const { monthlyContractsCents, contratosSinFrecuencia } = useMemo(() => {
    // Divisor: cuántos períodos de ese contrato caben en un mes.
    const MESES_POR_PERIODO: Record<string, number> = {
      WEEKLY: 1 / (52 / 12), // 52 semanas al año, no 4 al mes
      SEMANAL: 1 / (52 / 12),
      BIWEEKLY: 0.5,
      QUINCENAL: 0.5,
      MONTHLY: 1,
      MENSUAL: 1,
      QUARTERLY: 3,
      TRIMESTRAL: 3,
      ANNUAL: 12,
      ANUAL: 12,
    };

    let cents = 0;
    let desconocidas = 0;
    for (const c of rawRecurringContracts) {
      const base = c.baseAmountCents || 0;
      const meses = MESES_POR_PERIODO[(c.paymentFrequency || "").toUpperCase()];
      if (meses === undefined) desconocidas += 1;
      cents += Math.round(base / (meses ?? 1));
    }
    return { monthlyContractsCents: cents, contratosSinFrecuencia: desconocidas };
  }, [rawRecurringContracts]);

  /**
   * `true` si algún contrato es de monto variable (luz, agua, mantenimiento).
   * El KPI no puede presentarse como una cifra firme cuando parte de lo que
   * suma es un monto BASE esperado y no un importe pactado.
   */
  const hayMontosVariables = useMemo(
    () =>
      rawRecurringContracts.some(
        (c) => c.contractType === "SERVICIO_BASICO" || c.contractType === "MANTENIMIENTO",
      ),
    [rawRecurringContracts],
  );

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col h-64 items-center justify-center gap-4 text-destructive">
        <AlertCircle className="h-8 w-8" />
        <p className="font-medium">{error}</p>
        <Button variant="outline" onClick={() => load()}>
          Reintentar
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Action Toolbar & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 max-w-xl">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              ref={searchInputRef}
              type="search"
              placeholder="Buscar folio, corrida, proveedor o sucursal (Presiona '/' para enfocar)..."
              className="pl-9 h-10 sm:h-9 text-sm"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Buscar folio, corrida, proveedor o sucursal. Presiona la tecla diagonal para enfocar."
            />
          </div>
          <Select
            value={statusFilter}
            onValueChange={(val) => {
              setStatusFilter(val);
              if (val === "COMPLETED" || val === "CANCELLED") {
                setView("history");
              } else if (val !== "ALL") {
                setView("active");
              }
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full sm:w-[190px] h-10 sm:h-9 text-xs" aria-label="Filtrar por estatus de corrida">
              <SelectValue placeholder="Todos los estatus" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todos en esta vista</SelectItem>
              <SelectItem value="DRAFT">Borradores</SelectItem>
              <SelectItem value="PENDING_APPROVAL">Borrador / Por firmar</SelectItem>
              <SelectItem value="APPROVED">Aprobadas</SelectItem>
              <SelectItem value="PROCESSING">En Proceso</SelectItem>
              <SelectItem value="COMPLETED">Pagadas / Completadas</SelectItem>
              <SelectItem value="CANCELLED">Canceladas</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            className="h-10 sm:h-9 px-3 min-h-[44px] sm:min-h-0 text-xs"
            onClick={() => load(true)}
            aria-label="Actualizar tesorería"
            title="Actualizar tesorería"
          >
            <RefreshCw className="mr-2 h-4 w-4" /> Actualizar
          </Button>
          <CreatePaymentRunModal
            defaultBranchId={selectedBranchId ?? undefined}
            onSuccess={() => load(true)}
          />
        </div>
      </div>

      {process.env.NEXT_PUBLIC_TREASURY_CASH_CONFIG === "1" && selectedBranchId && selectedBranchId !== "ALL" && (
        <TreasuryCashSource key={selectedBranchId} branchId={selectedBranchId} />
      )}
      {/* Executive Financial KPI Bar */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card
          className="p-4 flex items-center justify-between space-y-0 cursor-pointer hover:border-primary/50 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => {
            setView("active");
            setStatusFilter("ALL");
            setPage(1);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setView("active");
              setStatusFilter("ALL");
              setPage(1);
            }
          }}
          tabIndex={0}
          role="button"
          aria-pressed={view === "active" && statusFilter === "ALL"}
          aria-label="Ver corridas activas por pagar"
        >
          <div>
            <p className="text-xs font-medium text-muted-foreground">Por Pagar (En Corridas)</p>
            <p className="text-2xl font-bold tracking-tight text-foreground mt-1 tabular-nums">
              {formatCents(openRunsCents)} <span className="text-xs font-normal text-muted-foreground">MXN</span>
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {openRunsCount} {openRunsCount === 1 ? "corrida abierta" : "corridas abiertas"}
              {readyForSpeiCount > 0 ? ` · ${readyForSpeiCount} lista${readyForSpeiCount === 1 ? "" : "s"} para SPEI` : ""}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-primary/10 text-primary shrink-0">
            <DollarSign className="h-5 w-5" />
          </div>
        </Card>

        <Card
          className="p-4 flex items-center justify-between space-y-0 cursor-pointer hover:border-success/50 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => {
            setView("history");
            setStatusFilter("COMPLETED");
            setPage(1);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setView("history");
              setStatusFilter("COMPLETED");
              setPage(1);
            }
          }}
          tabIndex={0}
          role="button"
          aria-pressed={view === "history" && statusFilter === "COMPLETED"}
          aria-label="Filtrar corridas ya pagadas"
        >
          <div>
            <p className="text-xs font-medium text-muted-foreground">Ya Pagado (Liquidado)</p>
            <p className="text-2xl font-bold tracking-tight text-success-text mt-1 tabular-nums">
              {formatCents(paidRunsCents)} <span className="text-xs font-normal text-muted-foreground">MXN</span>
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {paidRunsCount} {paidRunsCount === 1 ? "corrida liquidada" : "corridas liquidadas"}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-success/10 text-success-text shrink-0">
            <Wallet className="h-5 w-5" />
          </div>
        </Card>

        <Card
          className="p-4 flex items-center justify-between space-y-0 cursor-pointer hover:border-warning/50 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => {
            setView("active");
            setStatusFilter("PENDING_APPROVAL");
            setPage(1);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setView("active");
              setStatusFilter("PENDING_APPROVAL");
              setPage(1);
            }
          }}
          tabIndex={0}
          role="button"
          aria-pressed={view === "active" && statusFilter === "PENDING_APPROVAL"}
          aria-label="Filtrar corridas pendientes de autorización"
        >
          <div>
            <p className="text-xs font-medium text-muted-foreground">Pendientes de Firma</p>
            <p className="text-2xl font-bold tracking-tight text-foreground mt-1 tabular-nums">
              {formatCents(pendingApprovalCents)} <span className="text-xs font-normal text-muted-foreground">MXN</span>
            </p>
            <p className="text-xs text-warning-text font-medium mt-0.5">
              {pendingRunsCount > 0
                ? `${pendingRunsCount} ${pendingRunsCount === 1 ? "corrida" : "corridas"} en borrador o por firmar`
                : "Sin pendientes inmediatos"}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-warning/10 text-warning-text shrink-0">
            <Clock className="h-5 w-5" />
          </div>
        </Card>

        <Card className="p-4 flex items-center justify-between space-y-0">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Compromiso Recurrente</p>
            <p className="text-2xl font-bold tracking-tight text-foreground mt-1 tabular-nums">
              {formatCents(monthlyContractsCents)}{" "}
              <span className="text-xs font-normal text-muted-foreground">MXN/mes</span>
              {hayMontosVariables && (
                <span className="text-xs font-normal text-muted-foreground" title="Incluye servicios de monto variable: la cifra es el monto base esperado, no un importe pactado.">
                  {" "}≈
                </span>
              )}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {rawRecurringContracts.length}{" "}
              {rawRecurringContracts.length === 1 ? "contrato" : "contratos"} prorrateados
              {contratosSinFrecuencia > 0 ? ` · ${contratosSinFrecuencia} sin periodicidad` : ""}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-info/10 text-info shrink-0">
            <Calendar className="h-5 w-5" />
          </div>
        </Card>
      </div>

      {/* Main Sections (Full-Width Stacked for Breathing Room) */}
      <div className="space-y-6">
        {/* Corridas de Pago */}
        <Card className="flex flex-col">
          <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 space-y-0 pb-3">
            <div>
              <CardTitle className="text-base font-semibold">
                {view === "active" ? "Corridas de Pago Activas" : "Historial de Corridas"}
              </CardTitle>
              <CardDescription>
                {view === "active"
                  ? "Borradores, pendientes de firma, aprobadas y en dispersión."
                  : "Corridas liquidadas y canceladas, ordenadas de la más reciente."}
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5" role="tablist" aria-label="Vista de corridas de pago">
              <Button
                type="button"
                size="sm"
                variant={view === "active" ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => {
                  setView("active");
                  setStatusFilter("ALL");
                  setPage(1);
                }}
              >
                Activas ({openRunsCount})
              </Button>
              <Button
                type="button"
                size="sm"
                variant={view === "history" ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => {
                  setView("history");
                  setStatusFilter("ALL");
                  setPage(1);
                }}
              >
                Historial ({historyCount})
              </Button>
            </div>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between">
            {paymentRuns.length === 0 ? (
              <EmptyState
                icon={Wallet}
                title="Sin corridas encontradas"
                description={
                  searchQuery || statusFilter !== "ALL"
                    ? "No hay corridas que coincidan con los filtros."
                    : "No hay corridas de pago programadas actualmente."
                }
                action={
                  <CreatePaymentRunModal
                    defaultBranchId={selectedBranchId ?? undefined}
                    onSuccess={() => load(true)}
                  />
                }
              />
            ) : (
              <div className="space-y-4">
                <div className="overflow-x-auto w-full -mx-2 px-2 sm:mx-0 sm:px-0">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Folio / Título</TableHead>
                        <TableHead>Sucursal</TableHead>
                        <TableHead>Fecha / Urgencia</TableHead>
                        <TableHead>Estatus</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead className="text-right">Dispersión</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paymentRuns.map((run) => {
                        const statusInfo = STATUS_CONFIG[run.status] || {
                          label: run.status,
                          variant: "secondary" as const,
                          className: undefined,
                        };
                        const urgency = getDueDateUrgency(run.runDate);
                        const isDownloadable =
                          (run.status === "APPROVED" ||
                            run.status === "PROCESSING" ||
                            run.status === "COMPLETED" ||
                            run.status === "EXECUTED" ||
                            run.status === "PAID") &&
                          veredictoDescarga.permitido;

                        return (
                          <TableRow key={run.id} className="hover:bg-muted/50 transition-colors group">
                            <TableCell className="font-medium text-sm">
                              {run.folio && (
                                <div className="mb-0.5">
                                  <Badge
                                    variant="outline"
                                    className={
                                      run.folio.startsWith("DRAFT-")
                                        ? "font-mono text-xs py-0 px-1.5 text-muted-foreground border-dashed"
                                        : "font-mono text-xs py-0 px-1.5 bg-muted/60 text-foreground border-border"
                                    }
                                  >
                                    {run.folio}
                                  </Badge>
                                </div>
                              )}
                              <Link
                                href={`/dashboard/finance/treasury/runs/${run.id}`}
                                className="hover:text-primary transition-colors flex items-center gap-1.5 font-semibold py-0.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded"
                                aria-label={`Ver detalle de corrida ${run.folio ? `${run.folio} ` : ""}${run.title}`}
                              >
                                {run.title}
                                <ExternalLink className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground" />
                              </Link>
                              {run.description && (
                                <div className="text-xs text-muted-foreground line-clamp-1">
                                  {run.description}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                              <span className="inline-flex items-center gap-1">
                                <Building2 className="h-3 w-3" />
                                {run.branchName || "Todas"}
                              </span>
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <div className="text-xs font-medium">
                                {toDisplayDate(run.runDate).toLocaleDateString("es-MX", {
                                  day: "2-digit",
                                  month: "short",
                                  year: "numeric",
                                })}
                              </div>
                              {urgency && (
                                <Badge
                                  variant="outline"
                                  className={`text-xs px-1.5 py-0 mt-0.5 font-normal ${urgency.className}`}
                                >
                                  {urgency.label}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <Badge variant={statusInfo.variant} className={statusInfo.className}>
                                {statusInfo.label}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-medium text-sm whitespace-nowrap tabular-nums">
                              {run.totalAmountCents === 0 ? (
                                <span className="text-xs text-muted-foreground italic">Sin partidas</span>
                              ) : (
                                <>
                                  {formatCents(run.totalAmountCents)}{" "}
                                  <span className="text-xs text-muted-foreground">{run.currency || "MXN"}</span>
                                </>
                              )}
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!isDownloadable}
                                className="h-9 sm:h-7 min-h-[44px] sm:min-h-0 text-xs gap-1 border-primary/30 hover:bg-primary/10 disabled:opacity-50"
                                title={
                                  isDownloadable
                                    ? "Descargar el archivo de dispersión SPEI de esta corrida"
                                    : (veredictoDescarga.motivo ??
                                      "La corrida debe estar aprobada para descargar el layout SPEI")
                                }
                                aria-label={`Descargar layout SPEI para ${run.title}`}
                                onClick={() => downloadLayout(run.id, run.title)}
                              >
                                <Download className="h-3.5 w-3.5 sm:h-3 sm:w-3" /> Layout SPEI
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-border/50">
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {pagination.total > 0 ? (
                      <>
                        Mostrando {(pagination.page - 1) * pagination.pageSize + 1}–
                        {Math.min(pagination.page * pagination.pageSize, pagination.total)} de{" "}
                        {pagination.total} corridas
                      </>
                    ) : (
                      "Sin registros"
                    )}
                  </div>
                  <div className="flex items-center gap-2 self-end sm:self-auto">
                    {pagination.totalPages > 1 && (
                      <div className="flex items-center gap-1.5 mr-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 px-2.5 text-xs"
                          disabled={pagination.page <= 1 || loading}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          <ChevronLeft className="h-3.5 w-3.5 mr-1" />
                          Anterior
                        </Button>
                        <span className="text-xs text-muted-foreground tabular-nums px-1">
                          Página {pagination.page} de {pagination.totalPages}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 px-2.5 text-xs"
                          disabled={pagination.page >= pagination.totalPages || loading}
                          onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                        >
                          Siguiente
                          <ChevronRight className="h-3.5 w-3.5 ml-1" />
                        </Button>
                      </div>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-xs h-8"
                      asChild
                    >
                      <Link href="/dashboard/finance/cash-flow">
                        Ver calendario completo <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Contratos Recurrentes */}
        <Card className="flex flex-col">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <div>
              <CardTitle className="text-base font-semibold">Gastos Recurrentes</CardTitle>
              <CardDescription>Renta de inmuebles, CFE, servicios y mantenimiento</CardDescription>
            </div>
            <FileText className="h-5 w-5 text-muted-foreground" />
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between">
            {recurringContracts.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="Sin contratos registrados"
                description={
                  searchQuery
                    ? "No hay contratos que coincidan con la búsqueda."
                    : "Registra la renta mensual o CFE para habilitar alertas de vencimiento."
                }
                action={<CreateRecurringContractModal onSuccess={() => load(true)} />}
              />
            ) : (
              <div className="space-y-4">
                <div className="overflow-x-auto w-full -mx-2 px-2 sm:mx-0 sm:px-0">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Concepto</TableHead>
                        <TableHead>Tipo / Categoría</TableHead>
                        <TableHead>Frecuencia</TableHead>
                        <TableHead className="text-right">Monto Base</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recurringContracts.map((contract) => (
                        <TableRow key={contract.id} className="hover:bg-muted/50 transition-colors">
                          <TableCell className="font-medium text-sm">
                            <div>{contract.title}</div>
                            {contract.vendorName && (
                              <div className="text-xs text-muted-foreground">{contract.vendorName}</div>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Badge variant="outline" className="text-xs font-normal">
                              {CONTRACT_TYPE_MAP[contract.contractType] || contract.contractType}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                            {FREQUENCY_MAP[contract.paymentFrequency] || contract.paymentFrequency}
                          </TableCell>
                          <TableCell className="text-right font-medium text-sm whitespace-nowrap">
                            {formatCents(contract.baseAmountCents)}{" "}
                            <span className="text-xs text-muted-foreground">MXN</span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap justify-end items-center gap-2 pt-2">
                  <CreateRecurringContractModal
                    onSuccess={() => load(true)}
                    trigger={
                      <Button variant="outline" size="sm" className="text-xs h-9 sm:h-8">
                        <Plus className="mr-1.5 h-3.5 w-3.5" /> Registrar Otro
                      </Button>
                    }
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-xs h-9 sm:h-8"
                    asChild
                  >
                    <Link href="/dashboard/finance/payees">
                      Administrar contrapartes <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
