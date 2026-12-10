"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";

export interface ApprovedVacation {
  id: string;
  userId: string;
  userName?: string;
  startDate: string; // YYYY-MM-DD (día civil)
  endDate: string; // YYYY-MM-DD (día civil)
}

interface State {
  key: string | null;
  vacations: ApprovedVacation[];
  error: string | null;
}

/**
 * Vacaciones aprobadas que se cruzan con la semana visible.
 *
 * `/api/vacations` valida `startDate`/`endDate` como día civil (`yyyy-MM-dd`).
 * El planificador anterior mandaba ISO con hora y recibía 400, así que la capa
 * de vacaciones nunca se pintaba. Aquí se manda el día civil.
 *
 * Un fallo no bloquea la planificación: la matriz sigue funcionando y se avisa.
 */
export function useApprovedVacations(
  weekStart: Date,
  weekEnd: Date,
  branchId?: string
) {
  const start = format(weekStart, "yyyy-MM-dd");
  const end = format(weekEnd, "yyyy-MM-dd");
  const key = `${start}|${end}|${branchId ?? ""}`;
  const [state, setState] = useState<State>({ key: null, vacations: [], error: null });

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ status: "APPROVED", startDate: start, endDate: end });
    if (branchId) params.set("branchId", branchId);

    fetch(`/api/vacations?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("No pudimos cargar las vacaciones aprobadas.");
        const body = (await res.json()) as { data?: ApprovedVacation[] };
        setState({ key, vacations: body.data ?? [], error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          key,
          vacations: [],
          error: err instanceof Error ? err.message : "No pudimos cargar las vacaciones aprobadas.",
        });
      });

    return () => controller.abort();
  }, [key, start, end, branchId]);

  const isCurrent = state.key === key;
  return {
    vacations: isCurrent ? state.vacations : [],
    isLoading: !isCurrent,
    error: isCurrent ? state.error : null,
  };
}

/** `true` si el día civil `day` cae dentro de alguna vacación del usuario. */
export function isOnVacation(
  vacations: ApprovedVacation[],
  userId: string,
  day: string
): boolean {
  return vacations.some((v) => v.userId === userId && v.startDate <= day && v.endDate >= day);
}
