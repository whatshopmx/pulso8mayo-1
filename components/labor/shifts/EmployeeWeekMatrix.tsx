"use client";

import { useMemo, useState } from "react";
import { Plus, TreePalm } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Shift, LFTViolation } from "@/lib/types";
import type { WeekDay } from "@/hooks/use-weekly-schedule";
import { isOnVacation, type ApprovedVacation } from "@/hooks/use-approved-vacations";
import { ShiftCell } from "./ShiftCell";
import { LFT_WEEKLY_HOURS, formatHours, shiftHours } from "./shift-hours";

export interface MatrixEmployee {
  id: string;
  name: string;
  position?: string | null;
  branchId?: string | null;
}

interface EmployeeWeekMatrixProps {
  employees: MatrixEmployee[];
  weekDays: WeekDay[];
  weekShifts: Shift[];
  hoursShifts?: Shift[];
  vacations: ApprovedVacation[];
  conflictsByShiftId: Map<string, LFTViolation[]>;
  showBranchName: boolean;
  onAdd: (employee: MatrixEmployee, day: WeekDay) => void;
  onEdit: (shift: Shift, day: WeekDay) => void;
  onDelete: (shift: Shift) => void;
  onDuplicate: (shift: Shift) => void;
}

const todayString = () => new Date().toLocaleDateString("en-CA");

/**
 * Matriz empleado × día: así planifica un gerente de restaurante. Cada fila
 * suma las horas de la semana contra el límite LFT, y las vacaciones aprobadas
 * se ven en la celda antes de asignar.
 *
 * En pantallas angostas la tabla se cambia por una lista por día (`md:hidden`).
 */
export function EmployeeWeekMatrix({
  employees,
  weekDays,
  weekShifts,
  hoursShifts = weekShifts,
  vacations,
  conflictsByShiftId,
  showBranchName,
  onAdd,
  onEdit,
  onDelete,
  onDuplicate,
}: EmployeeWeekMatrixProps) {
  const today = todayString();
  const [selectedDay, setSelectedDay] = useState("");
  const mobileDay = weekDays.find(day => day.dateString === selectedDay) ?? weekDays[0];

  const { byCell, hoursByUser } = useMemo(() => {
    const cells = new Map<string, Shift[]>();
    const hours = new Map<string, number>();
    for (const shift of weekShifts) {
      const key = `${shift.userId}|${shift.shiftDate}`;
      const list = cells.get(key);
      if (list) list.push(shift);
      else cells.set(key, [shift]);
    }
    for (const shift of hoursShifts) {
      if (shift.status !== "CANCELLED") {
        hours.set(shift.userId, (hours.get(shift.userId) ?? 0) + shiftHours(shift));
      }
    }
    for (const list of cells.values()) {
      list.sort((a, b) => a.startTime.localeCompare(b.startTime));
    }
    return { byCell: cells, hoursByUser: hours };
  }, [weekShifts, hoursShifts]);

  if (employees.length === 0) {
    return (
      <p role="status" className="rounded-lg border border-border px-4 py-10 text-center text-sm text-muted-foreground">
        Ningún empleado coincide con los filtros. Ajusta la búsqueda o usa Limpiar.
      </p>
    );
  }

  return (
    <>
      {/* Escritorio / tablet horizontal: matriz empleado × día */}
      <div className="hidden md:block overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[960px] border-collapse text-sm">
          <caption className="sr-only">
            Turnos de la semana por empleado y día, con horas acumuladas
          </caption>
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <th
                scope="col"
                className="sticky left-0 z-10 w-52 bg-muted px-3 py-2 text-left font-medium"
              >
                Empleado
              </th>
              {weekDays.map((day) => (
                <th
                  key={day.dateString}
                  scope="col"
                  className={cn(
                    "px-2 py-2 text-center font-medium capitalize",
                    day.dateString === today && "text-primary"
                  )}
                >
                  <span className="block">{day.dayName.slice(0, 3)}</span>
                  <span
                    className={cn(
                      "block text-xs tabular-nums",
                      day.dateString === today ? "font-semibold" : "text-muted-foreground"
                    )}
                  >
                    {day.dayNumber}
                    {day.dateString === today && <span className="sr-only"> (hoy)</span>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {employees.map((employee) => {
              const hours = hoursByUser.get(employee.id) ?? 0;
              const overLimit = hours > LFT_WEEKLY_HOURS;
              return (
                <tr key={employee.id} className="border-b border-border last:border-b-0 hover:bg-muted/20">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-card px-3 py-2 text-left align-top font-normal"
                  >
                    <span className="block truncate font-medium">{employee.name}</span>
                    {employee.position && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {employee.position}
                      </span>
                    )}
                    <span
                      className={cn(
                        "mt-1 block text-xs tabular-nums",
                        overLimit ? "font-semibold text-destructive" : "text-muted-foreground"
                      )}
                    >
                      {formatHours(hours)} / {LFT_WEEKLY_HOURS} h
                      {overLimit && <span className="sr-only"> — excede el límite semanal LFT</span>}
                    </span>
                  </th>
                  {weekDays.map((day) => {
                    const cellShifts = byCell.get(`${employee.id}|${day.dateString}`) ?? [];
                    const onVacation = isOnVacation(vacations, employee.id, day.dateString);
                    return (
                      <td
                        key={day.dateString}
                        className={cn(
                          "group/day p-1.5 align-top",
                          day.dateString === today && "bg-primary/[0.03]",
                          onVacation && "bg-info/5"
                        )}
                      >
                        <div className="space-y-1.5">
                          {onVacation && (
                            <span className="flex items-center gap-1 rounded border border-info/25 bg-info/10 px-1.5 py-0.5 text-xs text-info">
                              <TreePalm className="h-3 w-3 shrink-0" aria-hidden />
                              Vacaciones
                            </span>
                          )}
                          {cellShifts.map((shift) => (
                            <ShiftCell
                              key={shift.id}
                              shift={shift}
                              compact
                              conflicts={conflictsByShiftId.get(shift.id)}
                              showBranchName={showBranchName}
                              onEdit={(s) => onEdit(s, day)}
                              onDelete={onDelete}
                              onDuplicate={onDuplicate}
                            />
                          ))}
                          {cellShifts.length === 0 && !onVacation ? (
                            <ShiftCell
                              isEmpty
                              compact
                              addLabel={`Agregar turno a ${employee.name} el ${day.dayName} ${day.dayNumber}`}
                              onAdd={() => onAdd(employee, day)}
                              className="h-11"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => onAdd(employee, day)}
                              aria-label={`Agregar otro turno a ${employee.name} el ${day.dayName} ${day.dayNumber}`}
                              className="flex min-h-11 min-w-11 w-full items-center justify-center rounded text-xs text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/day:opacity-100 pointer-coarse:opacity-100"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden />
                            </button>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Móvil: un día y todo su personal, con disponibilidad antes de asignar. */}
      {mobileDay && <section aria-label="Disponibilidad del personal" className="space-y-4 md:hidden">
        <div className="space-y-2">
          <label htmlFor="mobile-shift-day" className="text-sm font-medium">Día de la semana</label>
          <select id="mobile-shift-day" value={mobileDay.dateString} onChange={event => setSelectedDay(event.target.value)} className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {weekDays.map(day => <option key={day.dateString} value={day.dateString}>{day.dayName} {day.dayNumber}{day.dateString === today ? " (hoy)" : ""}</option>)}
          </select>
          <p className="text-sm text-muted-foreground">Horas acumuladas de la semana y vacaciones del día seleccionado.</p>
        </div>
        <div className="divide-y divide-border">
          {employees.map(employee => {
            const cellShifts = byCell.get(`${employee.id}|${mobileDay.dateString}`) ?? [];
            const hours = hoursByUser.get(employee.id) ?? 0;
            const onVacation = isOnVacation(vacations, employee.id, mobileDay.dateString);
            return <div key={employee.id} className="space-y-3 py-4 first:pt-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <h3 className="break-words text-base font-medium">{employee.name}</h3>
                  {employee.position && <p className="text-sm text-muted-foreground">{employee.position}</p>}
                </div>
                <span className={cn("text-sm tabular-nums", hours > LFT_WEEKLY_HOURS ? "font-semibold text-destructive" : "text-muted-foreground")}>{formatHours(hours)} / {LFT_WEEKLY_HOURS} h</span>
              </div>
              {onVacation && <p className="flex items-center gap-2 text-sm text-info"><TreePalm className="size-4 shrink-0" aria-hidden />Vacaciones aprobadas</p>}
              {cellShifts.length === 0 && <p className="text-sm text-muted-foreground">Sin turno este día</p>}
              {cellShifts.map(shift => <ShiftCell key={shift.id} shift={shift} compact conflicts={conflictsByShiftId.get(shift.id)} showBranchName={showBranchName} onEdit={s => onEdit(s, mobileDay)} onDelete={onDelete} onDuplicate={onDuplicate} />)}
              <ShiftCell isEmpty compact addLabel={`Agregar turno a ${employee.name} el ${mobileDay.dayName} ${mobileDay.dayNumber}`} className="h-11" onAdd={() => onAdd(employee, mobileDay)} />
            </div>;
          })}
        </div>
      </section>}
    </>
  );
}
