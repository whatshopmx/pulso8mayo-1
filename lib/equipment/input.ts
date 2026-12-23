import { z } from "zod";
import { equipmentTypes } from "@/lib/equipment-constants";

export const equipmentTypeSchema = z.enum(equipmentTypes.map((item) => item.value));
export const equipmentDateSchema = z.iso.date().or(z.iso.datetime({ offset: true }));
// PostgreSQL integer columns store centavos, not pesos.
export const equipmentPriceSchema = z.number().int().min(0).max(2_147_483_647);
export const equipmentPriceTextSchema = z.string()
  .regex(/^(?:\d+(?:\.\d{1,2})?)?$/, "Usa pesos con hasta dos decimales, sin separadores de miles")
  .refine((value) => value === "" || Number(value) * 100 <= 2_147_483_647, "El precio excede el límite permitido");

export function equipmentPriceToCents(value: string): number | null {
  equipmentPriceTextSchema.parse(value);
  if (value === "") return null;
  const [pesos, decimals = ""] = value.split(".");
  return Number(pesos) * 100 + Number(decimals.padEnd(2, "0"));
}
