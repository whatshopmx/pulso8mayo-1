import { z } from "zod";
import { businessDateIso } from "@/lib/business-date";
import { equipmentDateSchema } from "./input";

export const warrantyDocumentUrlSchema = z.preprocess(value => value === "" ? undefined : value, z.string().max(2000).refine(value =>
  /^https?:\/\//i.test(value) ? z.url().safeParse(value).success : value.startsWith("/") && !value.startsWith("//") && !value.includes("\\"),
  "Usa una dirección HTTP/HTTPS o una ruta de archivo del sistema.").optional());

export const warrantyInputSchema = z.object({
  warrantyNumber: z.string().trim().max(120).optional(),
  warrantyType: z.enum(["MANUFACTURER", "EXTENDED", "THIRD_PARTY"]).default("MANUFACTURER"),
  provider: z.string().trim().min(1).max(200),
  providerContact: z.string().trim().max(300).optional(),
  providerPhone: z.string().trim().max(80).optional(),
  providerEmail: z.preprocess(value => value === "" ? undefined : value, z.email().optional()),
  coverageDescription: z.string().max(5000).optional(),
  warrantyTerms: z.string().max(5000).optional(),
  startDate: equipmentDateSchema,
  endDate: equipmentDateSchema,
  maxClaims: z.number().int().min(1).max(2147483647).optional(),
  warrantyDocumentUrl: warrantyDocumentUrlSchema,
  purchaseReceiptUrl: warrantyDocumentUrlSchema,
  alertDaysBefore: z.number().int().min(0).max(3650).default(30),
}).refine(data => new Date(data.startDate) <= new Date(data.endDate), { message: "El vencimiento no puede ser anterior al inicio.", path: ["endDate"] });

/** Warranty validity is civil: valid through the displayed end date. */
export function warrantyTiming(start: Date | string, end: Date | string, alertDaysBefore: number, now = new Date()) {
  const day = (value: Date | string) => (value instanceof Date ? value.toISOString() : value).slice(0, 10);
  const today = businessDateIso(now);
  const endDay = day(end);
  const daysRemaining = Math.round((Date.parse(`${endDay}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  const started = day(start) <= today;
  return { started, expired: daysRemaining < 0, daysRemaining, due: started && daysRemaining <= alertDaysBefore };
}

export function warrantyStatusLabel(warranty: { status: string; startDate: string; endDate: string }, now = new Date()) {
  if (warranty.status !== "ACTIVE") return ({ EXPIRED: "Vencida", CLAIMED: "Reclamada", VOID: "Anulada", CANCELLED: "Cancelada" } as Record<string, string>)[warranty.status] || warranty.status;
  const timing = warrantyTiming(warranty.startDate, warranty.endDate, 0, now);
  return timing.expired ? "Vencida" : !timing.started ? "Aún no inicia" : "Vigente";
}
