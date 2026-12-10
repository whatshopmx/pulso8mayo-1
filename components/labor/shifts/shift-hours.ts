import type { Shift } from "@/lib/types";

/** Límite semanal de la jornada diurna (LFT art. 61: 8 h × 6 días). */
export const LFT_WEEKLY_HOURS = 48;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Duración en horas. Si el fin es anterior al inicio, el turno cruza medianoche.
 * Inicio y fin iguales no es un turno de 24 h: es un turno de duración cero,
 * y contarlo como día completo inflaba las horas de la semana contra el tope LFT.
 */
export function shiftHours(shift: Pick<Shift, "startTime" | "endTime">): number {
  const start = toMinutes(shift.startTime);
  const end = toMinutes(shift.endTime);
  if (end === start) return 0;
  return (end < start ? end + 24 * 60 - start : end - start) / 60;
}

export function formatHours(hours: number): string {
  return Number.isInteger(hours) ? `${hours} h` : `${hours.toFixed(1)} h`;
}
