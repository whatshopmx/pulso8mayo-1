"use client";

import { useState, useEffect, useMemo } from "react";
import { format, parseISO } from "date-fns";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertTriangle,
  Calendar,
  Users,
  RefreshCw,
  Building2,
} from "lucide-react";
import { WeeklyMatrixView } from "./WeeklyMatrixView";
import { ShiftTemplatePlanner } from "./ShiftTemplatePlanner";
import {
  useShiftValidation,
  useSchedulerCatalog,
  useShifts,
  useWeeklySchedule,
} from "@/hooks";
import { useBranch } from "@/lib/branch-context";
import type { ShiftFilters, LFTViolation } from "@/lib/types";

/**
 * Planificador unificado de turnos.
 *
 * Centraliza el catálogo real (`useSchedulerCatalog`), la semana activa
 * (`useWeeklySchedule`), los turnos (`useShifts`) y la validación LFT
 * (`useShiftValidation`) en un solo punto de verdad para que los KPIs,
 * la matriz, los filtros y las acciones masivas nunca discrepen.
 */
export function ShiftSchedulerContainer() {
  const [activeTab, setActiveTab] = useState("weekly");
  const { selectedBranchId } = useBranch();
  const [localFilters, setLocalFilters] = useState<ShiftFilters>({});
  const [branchOverride, setBranchOverride] = useState<string | null | undefined>(
    undefined
  );

  const globalBranchId =
    selectedBranchId && selectedBranchId !== "all" ? selectedBranchId : undefined;

  const filters = useMemo<ShiftFilters>(
    () => ({
      ...localFilters,
      branchId:
        branchOverride === undefined
          ? globalBranchId
          : branchOverride ?? undefined,
    }),
    [localFilters, branchOverride, globalBranchId]
  );

  const handleFiltersChange = (next: ShiftFilters) => {
    setLocalFilters(next);
    if (next.branchId !== filters.branchId) {
      setBranchOverride(next.branchId ?? null);
    }
  };

  const {
    branches,
    employees,
    roles,
    sinAlcance,
    isLoading: isCatalogLoading,
    isError: isCatalogError,
    error: catalogError,
    refetch: refetchCatalog,
  } = useSchedulerCatalog();

  const schedule = useWeeklySchedule();
  // Leer sólo la semana y sucursal activas. Buscar, rol y estado son filtros
  // locales: no disparan consultas ni recortan el contexto de validación.
  const queryFilters = useMemo<ShiftFilters>(() => ({
    branchId: filters.branchId,
    startDate: format(schedule.weekStart, "yyyy-MM-dd"),
    endDate: format(schedule.weekEnd, "yyyy-MM-dd"),
  }), [filters.branchId, schedule.weekStart, schedule.weekEnd]);
  const shiftsState = useShifts(queryFilters);
  const {
    validationState,
    validateShifts,
    clearValidation,
    conflictSummary,
  } = useShiftValidation();

  // Depende del callback estable y de los turnos, no del objeto `schedule`:
  // con el objeto completo la lista cambiaba de identidad en cada render y el
  // efecto de validación entraba en bucle (`Maximum update depth exceeded`).
  const { getShiftsForWeek } = schedule;
  const shiftsList = useMemo(() => {
    // El servicio devuelve IDs como nombres; el catálogo ya contiene las
    // etiquetas autorizadas. Resolverlas aquí sirve a búsqueda, matriz y CSV
    // sin añadir consultas ni cambiar los IDs usados para publicar.
    const employeeNames = new Map(employees.map(employee => [employee.id, employee.name]));
    const branchNames = new Map(branches.map(branch => [branch.id, branch.name]));
    return shiftsState.shifts.map(shift => ({
      ...shift,
      userName: employeeNames.get(shift.userId) ?? shift.userName,
      branchName: branchNames.get(shift.branchId) ?? shift.branchName,
    }));
  }, [shiftsState.shifts, employees, branches]);
  const scheduledShifts = useMemo(
    () => getShiftsForWeek(shiftsList, true),
    [getShiftsForWeek, shiftsList]
  );
  const weekShifts = useMemo(() => {
    const search = filters.search?.trim().toLocaleLowerCase("es") ?? "";
    return scheduledShifts.filter(shift =>
      (!filters.role || shift.role === filters.role) &&
      (!filters.employeeId || shift.userId === filters.employeeId) &&
      (!filters.status?.length || filters.status.includes(shift.status)) &&
      (!search || shift.userName.toLocaleLowerCase("es").includes(search))
    );
  }, [scheduledShifts, filters]);
  const validationShifts = useMemo(
    () => scheduledShifts.filter(shift => shift.status !== "CANCELLED"),
    [scheduledShifts]
  );
  const validationCurrent = validationState.scopeKey === JSON.stringify(validationShifts);
  const validationVerified = !shiftsState.isLoading && !shiftsState.isError &&
    validationCurrent && validationState.status === "validated";

  useEffect(() => {
    if (shiftsState.isLoading || shiftsState.isError) {
      clearValidation();
      return;
    }
    void validateShifts(validationShifts).catch(() => { /* El hook conserva el error y permite reintentar. */ });
  }, [validationShifts, shiftsState.isLoading, shiftsState.isError, validateShifts, clearValidation]);

  const conflictsByShiftId = useMemo(() => {
    const map = new Map<string, LFTViolation[]>();
    if (!validationVerified) return map;
    const all = [...validationState.errors, ...validationState.warnings];
    for (const violation of all) {
      const existing = map.get(violation.shiftId);
      if (existing) {
        existing.push(violation);
      } else {
        map.set(violation.shiftId, [violation]);
      }
    }
    return map;
  }, [validationState.errors, validationState.warnings, validationVerified]);

  const draftCount = useMemo(
    () => weekShifts.filter((s) => s.status === "DRAFT").length,
    [weekShifts]
  );
  const publishedCount = useMemo(
    () => weekShifts.filter((s) => s.status === "PUBLISHED").length,
    [weekShifts]
  );

  const puedePlanificar =
    !isCatalogLoading && !isCatalogError && !sinAlcance && employees.length > 0;

  const plannerContext = { ...queryFilters, role: filters.role };
  const handleViewShifts = (applied?: { branchId: string; startDate: string }) => {
    if (applied) {
      setLocalFilters({});
      setBranchOverride(applied.branchId);
      schedule.goToWeek(parseISO(applied.startDate));
    }
    void shiftsState.refetch();
    setActiveTab("weekly");
  };

  return (
    <div className="container mx-auto py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            Gestión de Turnos
          </h1>
          <p className="text-sm text-muted-foreground">
            Planificación semanal, descansos obligatorios y cumplimiento LFT en un solo lugar
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {validationVerified && conflictSummary.hasConflicts && (
            <Alert variant="destructive" className="w-auto py-2 px-3">
              <AlertTriangle className="h-4 w-4" aria-hidden />
              <AlertDescription className="text-xs sm:text-sm">
                {conflictSummary.total} conflicto{conflictSummary.total !== 1 ? "s" : ""} LFT detectado{conflictSummary.total !== 1 ? "s" : ""}
              </AlertDescription>
            </Alert>
          )}
        </div>
      </div>

      {/* Estado del catálogo: carga, error y falta de alcance */}
      {isCatalogError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" aria-hidden />
          <AlertDescription className="flex-1">
            No pudimos cargar las sucursales ni el personal, así que no se puede
            planificar. {catalogError?.message}
          </AlertDescription>
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => refetchCatalog()}
          >
            <RefreshCw className="h-4 w-4 mr-2" aria-hidden />
            Reintentar
          </Button>
        </Alert>
      )}

      {!isCatalogError && sinAlcance && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" aria-hidden />
          <AlertDescription>
            Tu usuario está acotado a una sucursal y no tiene ninguna asignada.
            Pide que te asignen una antes de planificar turnos.
          </AlertDescription>
        </Alert>
      )}

      {!isCatalogError && !sinAlcance && !isCatalogLoading && employees.length === 0 && (
        <Alert>
          <Building2 className="h-4 w-4" aria-hidden />
          <AlertDescription>
            Todavía no hay personal dado de alta en esta empresa. Los turnos se
            crean cuando existan empleados: sin ellos no hay a quién asignar un
            horario.
          </AlertDescription>
        </Alert>
      )}

      {/* Stats cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Turnos</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" aria-hidden />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {shiftsState.isLoading ? "—" : weekShifts.length}
            </div>
            <p className="text-xs text-muted-foreground">
              {shiftsState.isLoading
                ? "Cargando semana"
                : `${publishedCount} publicados · ${draftCount} borradores${weekShifts.some(shift => shift.status === "CANCELLED") ? ` · ${weekShifts.filter(shift => shift.status === "CANCELLED").length} cancelados` : ""}`}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Empleados</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" aria-hidden />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {isCatalogLoading ? "—" : employees.length}
            </div>
            <p className="text-xs text-muted-foreground">
              {isCatalogLoading ? "Cargando" : "En tu alcance"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Sucursales</CardTitle>
            <Building2 className="h-4 w-4 text-muted-foreground" aria-hidden />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {isCatalogLoading ? "—" : branches.length}
            </div>
            <p className="text-xs text-muted-foreground">
              {isCatalogLoading ? "Cargando" : "Visibles"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Conflictos LFT</CardTitle>
            <AlertTriangle
              className={`h-4 w-4 ${
                conflictSummary.errorCount > 0
                  ? "text-destructive"
                  : conflictSummary.warningCount > 0
                    ? "text-warning-text"
                    : "text-muted-foreground"
              }`}
              aria-hidden
            />
          </CardHeader>
          <CardContent>
            <div
              className={`text-2xl font-bold tabular-nums ${
                conflictSummary.errorCount > 0
                  ? "text-destructive"
                  : conflictSummary.warningCount > 0
                    ? "text-warning-text"
                    : ""
              }`}
            >
              {!validationVerified
                ? "—"
                : conflictSummary.total}
            </div>
            <p className="text-xs text-muted-foreground">
              {shiftsState.isLoading ? "Cargando semana"
                : shiftsState.isError ? "Sin verificar: no se cargaron los turnos"
                  : validationCurrent && validationState.status === "error" ? "No pudimos verificar"
                    : !validationVerified ? "Validando conflictos…"
                      : validationShifts.length === 0 ? "Sin turnos activos que verificar"
                        : conflictSummary.total === 0 ? "Sin conflictos en la semana y sucursal"
                          : `${conflictSummary.errorCount} errores · ${conflictSummary.warningCount} avisos`}
            </p>
          </CardContent>
        </Card>
      </div>

      {validationCurrent && validationState.status === "error" && !shiftsState.isLoading && !shiftsState.isError && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>{validationState.error}</p>
            <Button variant="outline" className="min-h-11" onClick={() => { void validateShifts(validationShifts).catch(() => {}); }}>
              Reintentar validación
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Main content */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex flex-wrap h-auto gap-1">
          <TabsTrigger value="weekly" className="min-h-11">
            Vista Semanal
          </TabsTrigger>
          <TabsTrigger value="templates" disabled={!puedePlanificar} className="min-h-11">
            Plantillas
          </TabsTrigger>
          <TabsTrigger value="bulk" disabled={!puedePlanificar} className="min-h-11">
            Asignación Masiva
          </TabsTrigger>
        </TabsList>

        <TabsContent value="weekly" className="mt-6">
          {puedePlanificar ? (
            <WeeklyMatrixView
              branches={branches}
              roles={roles}
              employees={employees}
              filters={filters}
              onFiltersChange={handleFiltersChange}
              shiftsState={shiftsState}
              schedule={schedule}
              weekShifts={weekShifts}
              conflictsByShiftId={conflictsByShiftId}
              conflictCount={validationVerified ? conflictSummary.total : 0}
            />
          ) : (
            <Card>
              <CardContent className="py-10 text-center text-muted-foreground">
                {isCatalogLoading
                  ? "Cargando tu catálogo de turnos…"
                  : isCatalogError
                    ? "Sin catálogo no hay planificación. Usa Reintentar cuando se haya resuelto."
                    : sinAlcance
                      ? "Sin sucursal asignada no hay nada que planificar."
                      : "Sin personal no hay turnos que crear."}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="templates" className="mt-6">
          {puedePlanificar && (
            <ShiftTemplatePlanner
              branches={branches}
              roles={roles}
              employees={employees}
              context={plannerContext}
              onViewShifts={handleViewShifts}
            />
          )}
        </TabsContent>

        <TabsContent value="bulk" className="mt-6">
          {puedePlanificar && (
            <ShiftTemplatePlanner
              mode="bulk"
              branches={branches}
              roles={roles}
              employees={employees}
              context={plannerContext}
              onViewShifts={handleViewShifts}
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
