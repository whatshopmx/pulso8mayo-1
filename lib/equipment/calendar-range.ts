import { z } from "zod";
import { businessDayStart } from "@/lib/business-date";
import { equipmentDateSchema } from "./input";

const civilDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).pipe(equipmentDateSchema);
const querySchema = z.object({ start: civilDate.optional(), end: civilDate.optional(), days: z.coerce.number().int().min(1).max(366).optional() })
  .refine(v => !!v.start === !!v.end, "Envía inicio y fin del período.")
  .refine(v => !v.start || v.days === undefined, "Usa período o días, no ambos.");

/** Explicit calendar ranges are civil days, inclusive at both ends. */
export function equipmentCalendarRange(query: URLSearchParams, now = new Date()) {
  const value = querySchema.parse(Object.fromEntries(["start", "end", "days"].filter(k => query.has(k)).map(k => [k, query.get(k)])));
  if (value.start && value.end) {
    const start = businessDayStart(new Date(`${value.start}T12:00:00Z`));
    const last = new Date(`${value.end}T12:00:00Z`);
    const span = (last.getTime() - Date.parse(`${value.start}T12:00:00Z`)) / 86400000;
    z.number().int().min(0).max(365).parse(span);
    last.setUTCDate(last.getUTCDate() + 1);
    return { start, endExclusive: businessDayStart(last), includeOverdue: false };
  }
  const start = businessDayStart(now);
  const last = new Date(start);
  last.setUTCDate(last.getUTCDate() + (value.days ?? 60) + 1);
  return { start, endExclusive: businessDayStart(last), includeOverdue: true };
}
