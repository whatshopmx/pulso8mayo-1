/**
 * QSR-INV-08 (Task 14a) — Cadencia configurable de cortes y mix de ventas POS
 * (`DAILY` | `WEEKLY` | `BIWEEKLY` | `MONTHLY`).
 *
 * Sin DB a propósito: compartido entre `cron-sales-cut-reminder`, workflows de
 * cierre y pruebas unitarias.
 */

export type SalesMixCadence = "DAILY" | "WEEKLY" | "BIWEEKLY" | "MONTHLY";

export interface CadenceWindow {
  cadence: SalesMixCadence;
  periodKey: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  label: string;
}

export function resolveSalesMixCadence(raw?: string | null): SalesMixCadence {
  if (raw === "WEEKLY" || raw === "BIWEEKLY" || raw === "MONTHLY") return raw;
  return "DAILY";
}

function isoDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function lastDayOfMonth(year: number, monthZeroBased: number): number {
  return new Date(Date.UTC(year, monthZeroBased + 1, 0)).getUTCDate();
}

/**
 * Calcula la ventana vigente (inicio, fin y clave de deduplicación) para la
 * cadencia elegida en torno a `now`.
 */
export function computeCadenceWindow(
  cadence: SalesMixCadence,
  now: Date = new Date(),
): CadenceWindow {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  const ym = `${y}-${String(m + 1).padStart(2, "0")}`;

  if (cadence === "DAILY") {
    const day = isoDate(now);
    return {
      cadence,
      periodKey: day,
      startDate: day,
      endDate: day,
      label: `corte diario (${day})`,
    };
  }

  if (cadence === "WEEKLY") {
    // Semana ISO lunes (1) .. domingo (7)
    const dow = now.getUTCDay(); // 0=dom, 1=lun..6=sab
    const diffToMonday = dow === 0 ? -6 : 1 - dow;
    const monday = new Date(Date.UTC(y, m, d + diffToMonday));
    const sunday = new Date(Date.UTC(y, m, d + diffToMonday + 6));
    const startDate = isoDate(monday);
    const endDate = isoDate(sunday);
    return {
      cadence,
      periodKey: `W-${startDate}`,
      startDate,
      endDate,
      label: `corte semanal (${startDate} a ${endDate})`,
    };
  }

  if (cadence === "BIWEEKLY") {
    const isFirstHalf = d <= 15;
    const endDay = isFirstHalf ? 15 : lastDayOfMonth(y, m);
    const startDate = `${ym}-${isFirstHalf ? "01" : "16"}`;
    const endDate = `${ym}-${String(endDay).padStart(2, "0")}`;
    return {
      cadence,
      periodKey: `${isFirstHalf ? "Q1" : "Q2"}-${ym}`,
      startDate,
      endDate,
      label: `corte quincenal (${startDate} a ${endDate})`,
    };
  }

  // MONTHLY
  const endDay = lastDayOfMonth(y, m);
  const startDate = `${ym}-01`;
  const endDate = `${ym}-${String(endDay).padStart(2, "0")}`;
  return {
    cadence: "MONTHLY",
    periodKey: `M-${ym}`,
    startDate,
    endDate,
    label: `corte mensual (${ym})`,
  };
}

/**
 * Evita spam diario en empresas con cadencia semanal, quincenal o mensual:
 * solo dispara recordatorio en los días de cierre/entrega del periodo.
 */
export function shouldSendCadenceReminder(
  cadence: SalesMixCadence,
  now: Date,
  hasCutInWindow: boolean,
): boolean {
  if (hasCutInWindow) return false;
  if (cadence === "DAILY") return true;

  const dayOfMonth = now.getUTCDate();
  const lastDay = lastDayOfMonth(now.getUTCFullYear(), now.getUTCMonth());

  if (cadence === "WEEKLY") {
    // Recordar domingo (cierre de semana) o lunes (entrega)
    const dow = now.getUTCDay();
    return dow === 0 || dow === 1;
  }

  if (cadence === "BIWEEKLY") {
    return dayOfMonth === 15 || dayOfMonth === 16 || dayOfMonth === lastDay || dayOfMonth === 1;
  }

  // MONTHLY: último día del mes o días 1–2
  return dayOfMonth === lastDay || dayOfMonth <= 2;
}
