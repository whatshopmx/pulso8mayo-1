"use client";

/**
 * Shifts Page - Updated with new Shift Scheduler System
 * Consolidates weekly-shift-planner and schedule-builder into unified view
 */

import { ShiftSchedulerContainer } from "@/components/labor/shifts";
import { Skeleton } from "@/components/ui/skeleton";
import { useRequireRole } from "@/hooks/use-session";

export default function ShiftsPage() {
  const { loading } = useRequireRole([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
  ]);

  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Cargando gestión de turnos">
        <div className="space-y-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Skeleton className="h-24 rounded-lg" />
          <Skeleton className="h-24 rounded-lg" />
          <Skeleton className="h-24 rounded-lg" />
          <Skeleton className="h-24 rounded-lg" />
        </div>
        <Skeleton className="h-96 rounded-lg" />
      </div>
    );
  }

  return <ShiftSchedulerContainer />;
}
