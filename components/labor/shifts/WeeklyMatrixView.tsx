"use client";

import { useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Calendar, Download, Plus } from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { Shift, ShiftFilters, LFTViolation, ValidationResult } from "@/lib/types";
import { getShifts, validateShifts } from "@/app/actions/shifts";
import {
  useShiftExport,
  type UseShiftsReturn,
  type UseWeeklyScheduleReturn,
} from "@/hooks";
import { ShiftEditorDialog } from "./ShiftEditorDialog";
import { FilterToolbar } from "./FilterToolbar";
import { EmployeeWeekMatrix, type MatrixEmployee } from "./EmployeeWeekMatrix";
import { useApprovedVacations } from "@/hooks/use-approved-vacations";
import type { WeekDay } from "@/hooks/use-weekly-schedule";

interface WeeklyMatrixViewProps {
  branches: { id: string; name: string }[];
  roles: string[];
  employees: { id: string; name: string; position?: string | null; branchId?: string | null }[];
  filters: ShiftFilters;
  onFiltersChange: (filters: ShiftFilters) => void;
  shiftsState: UseShiftsReturn;
  schedule: UseWeeklyScheduleReturn;
  weekShifts: Shift[];
  conflictsByShiftId: Map<string, LFTViolation[]>;
  conflictCount: number;
}

export function WeeklyMatrixView({
  branches,
  roles,
  employees,
  filters,
  onFiltersChange,
  shiftsState,
  schedule,
  weekShifts,
  conflictsByShiftId,
  conflictCount,
}: WeeklyMatrixViewProps) {
  const [editingShift, setEditingShift] = useState<Shift | undefined>();
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>();
  const [editorDefaults, setEditorDefaults] = useState<
    { userId?: string; branchId?: string; role?: string } | undefined
  >();
  const [shiftToDelete, setShiftToDelete] = useState<Shift | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [publication, setPublication] = useState<Shift[] | null>(null);
  const [publicationValidation, setPublicationValidation] = useState<ValidationResult | null>(null);
  const [publicationError, setPublicationError] = useState<string | null>(null);
  const [isReviewing, setIsReviewing] = useState(false);
  const publicationBusy = useRef(false);

  const {
    isLoading,
    isError,
    error,
    refetch,
    createShift,
    updateShift,
    deleteShift,
    isDeleting,
    publishShifts,
    isPublishing,
  } = shiftsState;
  const { exportToCSV, isExporting } = useShiftExport();
  const {
    weekDays,
    weekLabel,
    isCurrentWeek,
    goToPreviousWeek,
    goToNextWeek,
    goToCurrentWeek,
    weekStart,
    weekEnd,
  } = schedule;

  const showBranchName = !filters.branchId && branches.length > 1;
  const visibleDrafts = weekShifts.filter(shift => shift.status === "DRAFT");

  const { vacations, error: vacationsError } = useApprovedVacations(
    weekStart,
    weekEnd,
    filters.branchId
  );

  /**
   * Filas de la matriz. Sin filtro de rol o estado: el personal de la sucursal
   * (para poder asignar a quien aún no tiene turno) más quien ya tiene turno.
   * Con filtro de rol/estado, sólo quien tiene turnos que coinciden: si no, la
   * matriz mostraría filas vacías que parecen "sin turno".
   */
  const visibleEmployees = useMemo<MatrixEmployee[]>(() => {
    const search = filters.search?.trim().toLocaleLowerCase("es") ?? "";
    const matchesSearch = (name: string) =>
      !search || name.toLocaleLowerCase("es").includes(search);
    const withShifts = new Set(weekShifts.map((s) => s.userId));
    const narrowed = Boolean(filters.role || filters.status?.length);

    const rows = employees.filter((e) => {
      if (!matchesSearch(e.name)) return false;
      if (narrowed) return withShifts.has(e.id);
      if (withShifts.has(e.id)) return true;
      return !filters.branchId || !e.branchId || e.branchId === filters.branchId;
    });

    // Turnos de alguien fuera del catálogo (baja reciente): no se esconden.
    const known = new Set(employees.map((e) => e.id));
    for (const shift of weekShifts) {
      if (!known.has(shift.userId) && matchesSearch(shift.userName ?? "")) {
        known.add(shift.userId);
        rows.push({ id: shift.userId, name: shift.userName ?? "Sin nombre" });
      }
    }
    return rows;
  }, [employees, weekShifts, filters.search, filters.role, filters.status, filters.branchId]);

  const handleExport = () => {
    setExportError(null);
    try {
      exportToCSV(weekShifts, {
        filename: `turnos_${format(weekStart, "yyyy-MM-dd")}_${format(weekEnd, "yyyy-MM-dd")}.csv`,
      });
      toast.success("Turnos exportados a CSV");
    } catch {
      setExportError("No pudimos exportar los turnos. Intenta descargar el archivo de nuevo.");
    }
  };

  const handleCellClick = (date: Date, existingShift?: Shift) => {
    setSelectedDate(date);
    setEditingShift(existingShift);
    setEditorDefaults(
      filters.branchId ? { branchId: filters.branchId } : undefined
    );
    setIsEditorOpen(true);
  };

  const handleAddForEmployee = (employee: MatrixEmployee, day: WeekDay) => {
    const role =
      employee.position && roles.includes(employee.position)
        ? employee.position
        : undefined;
    setSelectedDate(day.date);
    setEditingShift(undefined);
    setEditorDefaults({
      userId: employee.id || undefined,
      branchId: filters.branchId ?? employee.branchId ?? undefined,
      role,
    });
    setIsEditorOpen(true);
  };

  // El error sube al diálogo, que se queda abierto con el motivo.
  const handleSave = async (data: Parameters<typeof createShift>[0]) => {
    if (editingShift) {
      await updateShift(editingShift.id, data);
      toast.success("Turno actualizado");
    } else {
      await createShift(data);
      toast.success("Turno creado");
    }
  };

  const confirmDelete = async () => {
    if (!shiftToDelete) return;
    try {
      await deleteShift(shiftToDelete.id);
      toast.success(`Turno de ${shiftToDelete.userName} eliminado`);
      setShiftToDelete(null);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "No se pudo eliminar el turno"
      );
    }
  };

  const handleDuplicate = async (shift: Shift) => {
    try {
      await createShift({
        userId: shift.userId,
        branchId: shift.branchId,
        role: shift.role,
        shiftDate: shift.shiftDate,
        startTime: shift.startTime,
        endTime: shift.endTime,
        notes: shift.notes || undefined,
        status: "DRAFT",
      });
      toast.success("Turno duplicado como borrador");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "No se pudo duplicar el turno"
      );
    }
  };

  // La revisión incluye los turnos publicados y otras sucursales del personal
  // seleccionado, aunque la matriz esté filtrada a borradores, rol o nombre.
  const checkPublication = async (selection: Shift[]) => {
    const current = await getShifts({
      startDate: format(weekStart, "yyyy-MM-dd"),
      endDate: format(weekEnd, "yyyy-MM-dd"),
    });
    const fingerprint = (shift: Shift) => JSON.stringify([
      shift.userId, shift.branchId, shift.role, shift.shiftDate,
      shift.startTime, shift.endTime, shift.status,
    ]);
    if (selection.some(original => !current.some(shift =>
      shift.id === original.id && shift.status === "DRAFT" && fingerprint(shift) === fingerprint(original)
    ))) {
      throw new Error("Los turnos cambiaron desde que abriste la revisión. Cierra este diálogo, actualiza la semana y vuelve a revisar.");
    }
    const users = new Set(selection.map(shift => shift.userId));
    return validateShifts(current.filter(shift => users.has(shift.userId) && shift.status !== "CANCELLED"));
  };

  const reviewPublication = async (selection: Shift[]) => {
    if (publicationBusy.current || selection.length === 0) return;
    publicationBusy.current = true;
    setPublication(selection);
    setPublicationValidation(null);
    setPublicationError(null);
    setIsReviewing(true);
    try {
      setPublicationValidation(await checkPublication(selection));
    } catch (err) {
      setPublicationError(err instanceof Error ? err.message : "No pudimos revisar los turnos. Reintenta la revisión.");
    } finally {
      setIsReviewing(false);
      publicationBusy.current = false;
    }
  };

  const confirmPublication = async () => {
    if (!publication || !publicationValidation?.isValid || publicationBusy.current) return;
    publicationBusy.current = true;
    setIsReviewing(true);
    setPublicationError(null);
    try {
      // Revalidar al confirmar: los datos pueden cambiar con el diálogo abierto.
      const result = await checkPublication(publication);
      setPublicationValidation(result);
      if (!result.isValid) return;
      await publishShifts(publication.map(shift => shift.id));
      toast.success(`${publication.length} turnos publicados`);
      setPublication(null);
    } catch (err) {
      setPublicationValidation(null);
      setPublicationError(err instanceof Error ? err.message : "No pudimos publicar. Revisa la semana antes de reintentar.");
    } finally {
      setIsReviewing(false);
      publicationBusy.current = false;
    }
  };

  return (
    <div className="space-y-4">
      {/* Week navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            aria-label="Semana anterior"
            onClick={goToPreviousWeek}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
          <span className="font-semibold text-base sm:text-lg min-w-[170px] sm:min-w-[200px] text-center">
            {weekLabel}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            aria-label="Semana siguiente"
            onClick={goToNextWeek}
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isCurrentWeek && (
            <Button variant="outline" className="min-h-11" onClick={goToCurrentWeek}>
              <Calendar className="h-4 w-4 mr-2" aria-hidden />
              Semana actual
            </Button>
          )}
          <Button
            variant="outline"
            className="min-h-11"
            onClick={handleExport}
            disabled={isLoading || isError || isExporting || weekShifts.length === 0}
          >
            <Download className="h-4 w-4 mr-2" aria-hidden />
            Exportar CSV
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => handleCellClick(weekStart)}
          >
            <Plus className="h-4 w-4 mr-2" aria-hidden />
            Nuevo turno
          </Button>
          <Button className="min-h-11" disabled={isLoading || isError || isPublishing || visibleDrafts.length === 0} onClick={() => { void reviewPublication(visibleDrafts); }}>
            Revisar y publicar{visibleDrafts.length > 0 ? ` (${visibleDrafts.length})` : ""}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <FilterToolbar
        filters={filters}
        onFiltersChange={onFiltersChange}
        branches={branches}
        roles={roles}
        conflictCount={conflictCount}
      />

      {exportError && (
        <Alert variant="destructive">
          <AlertDescription>{exportError}</AlertDescription>
        </Alert>
      )}
      {vacationsError && (
        <Alert>
          <AlertDescription>
            {vacationsError} La planificación sigue disponible, pero revisa ausencias antes de publicar.
          </AlertDescription>
        </Alert>
      )}
      {!isLoading && isError && (
        <Alert variant="destructive">
          <AlertDescription>
            No pudimos cargar los turnos. {error?.message}
            <Button
              variant="outline"
              size="sm"
              className="ml-2 min-h-11"
              onClick={() => refetch()}
            >
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {!isLoading && !isError && weekShifts.length === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          No hay turnos programados en esta semana con los filtros seleccionados.
        </p>
      )}

      {/* Weekly grid */}
      {isLoading ? (
        <div
          role="status"
          className="h-96 flex items-center justify-center text-muted-foreground"
        >
          Cargando turnos...
        </div>
      ) : isError ? null : (
        <EmployeeWeekMatrix
          employees={visibleEmployees}
          weekDays={weekDays}
          weekShifts={weekShifts}
          hoursShifts={shiftsState.shifts}
          vacations={vacations}
          conflictsByShiftId={conflictsByShiftId}
          showBranchName={showBranchName}
          onAdd={handleAddForEmployee}
          onEdit={(shift, day) => handleCellClick(day.date, shift)}
          onDelete={(s) => setShiftToDelete(s)}
          onDuplicate={handleDuplicate}
        />
      )}

      {/* Editor dialog */}
      <ShiftEditorDialog
        isOpen={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        onSave={handleSave}
        shift={editingShift}
        employees={employees}
        branches={branches}
        roles={roles}
        selectedDate={selectedDate}
        defaults={editorDefaults}
      />

      <AlertDialog open={publication !== null} onOpenChange={open => {
        if (!open && !publicationBusy.current) setPublication(null);
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publicar turnos visibles</AlertDialogTitle>
            <AlertDialogDescription>
              {publication?.length ?? 0} borradores · {weekLabel}. Sólo se publicarán los borradores que coinciden con los filtros visibles.
              {filters.branchId && <> Sucursal: {branches.find(branch => branch.id === filters.branchId)?.name}.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {isReviewing && <p role="status" className="text-sm">Comprobando turnos y conflictos…</p>}
          {publicationError && <p role="alert" className="text-sm text-destructive">{publicationError}</p>}
          {publicationValidation && !isReviewing && (
            <div className="space-y-2 text-sm" role={publicationValidation.isValid ? "status" : "alert"}>
              <p>{publicationValidation.isValid ? "Revisión completada. Puedes publicar estos turnos." : "Resuelve los conflictos antes de publicar."}</p>
              {[...publicationValidation.errors, ...publicationValidation.warnings].length > 0 && (
                <ul className="max-h-48 space-y-2 overflow-y-auto">
                  {[...publicationValidation.errors, ...publicationValidation.warnings].map((violation, index) => (
                    <li key={`${violation.shiftId}-${index}`} className={violation.severity === "error" ? "text-destructive" : "text-warning-text"}>{violation.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {vacationsError && <p className="text-sm text-warning-text">No pudimos consultar vacaciones. Comprueba las ausencias aprobadas antes de publicar.</p>}
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11" disabled={isReviewing || isPublishing}>Cancelar</AlertDialogCancel>
            {publicationError && <Button variant="outline" className="min-h-11" disabled={isReviewing || isPublishing} onClick={() => { if (publication) void reviewPublication(publication); }}>Reintentar revisión</Button>}
            <AlertDialogAction className="min-h-11" disabled={isReviewing || isPublishing || !publicationValidation?.isValid} onClick={event => { event.preventDefault(); void confirmPublication(); }}>
              {isPublishing ? "Publicando…" : "Publicar turnos"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirmation dialog */}
      <AlertDialog
        open={Boolean(shiftToDelete)}
        onOpenChange={(open) => {
          if (!open) setShiftToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar turno?</AlertDialogTitle>
            <AlertDialogDescription>
              {shiftToDelete && (
                <>
                  Se eliminará el turno de{" "}
                  <strong>{shiftToDelete.userName}</strong> el{" "}
                  <strong>{shiftToDelete.shiftDate}</strong> (
                  {shiftToDelete.startTime} – {shiftToDelete.endTime}).
                  {shiftToDelete.status === "PUBLISHED" && (
                    <> Este turno ya estaba publicado.</>
                  )}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? "Eliminando…" : "Eliminar turno"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
