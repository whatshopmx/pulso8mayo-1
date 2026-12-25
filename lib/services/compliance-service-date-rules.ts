import { businessDateIso, businessDayStart } from "@/lib/business-date";
import { ApiError } from "@/lib/api/error";

/** Compliance renewal starts with the signed service day; month ends are clamped. */
export function nextComplianceServiceDate(completed: Date, frequency: string, customDays?: number | null): Date {
  const civil = new Date(`${businessDateIso(completed)}T12:00:00Z`);
  const days: Record<string, number> = { DAILY: 1, WEEKLY: 7, BIWEEKLY: 14 };
  const months: Record<string, number> = { MONTHLY: 1, BIMONTHLY: 2, QUARTERLY: 3, SEMIANNUAL: 6, ANNUAL: 12 };
  if (frequency === "CUSTOM") {
    if (!Number.isInteger(customDays) || customDays! < 1 || customDays! > 3650) throw ApiError.badRequest("Corrige los días de la frecuencia personalizada antes de firmar.");
    civil.setUTCDate(civil.getUTCDate() + customDays!);
  } else if (days[frequency]) civil.setUTCDate(civil.getUTCDate() + days[frequency]);
  else if (months[frequency]) {
    const day = civil.getUTCDate();
    civil.setUTCDate(1);
    civil.setUTCMonth(civil.getUTCMonth() + months[frequency]);
    const last = new Date(Date.UTC(civil.getUTCFullYear(), civil.getUTCMonth() + 1, 0)).getUTCDate();
    civil.setUTCDate(Math.min(day, last));
  } else throw ApiError.badRequest("Frecuencia de servicio inválida.");
  return businessDayStart(civil);
}
