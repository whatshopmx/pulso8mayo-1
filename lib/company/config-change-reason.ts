import { z } from "zod";

/** Count PostgreSQL characters, including supplementary Unicode characters. */
export const configChangeReasonSchema = z.string({ error: "Escribe el motivo del cambio." }).trim()
  .refine(value => Array.from(value).length >= 4, "Explica el motivo con al menos 4 caracteres.")
  .refine(value => Array.from(value).length <= 1000, "El motivo no puede superar 1000 caracteres.");
