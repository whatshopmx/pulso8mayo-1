/**
 * OPE-03.aceite — Reglas puras de medición de calidad de aceite.
 *
 * - Unidades soportadas y límites vigentes por defecto (NOM-251 / estándar HORECA):
 *   - `TPM_PERCENT`: 24.0% máximo (crítico >= 27.0%)
 *   - `TEST_STRIP_LEVEL`: 3.0 máximo (crítico >= 4.0)
 *   - `COLOR_SCALE`: 4.0 máximo (crítico >= 5.0)
 * - Evalúa `outOfRange`, determina `actionRequired` (`NONE` | `REPLACE_OIL` |
 *   `DISCARD_AND_CLEAN`) y exige responsable (`replacedBy`) cuando `oilReplaced = true`.
 */
import type {
  OilActionRequired,
  OilMeasurementUnit,
} from "@/lib/db/schema/oil-measurements";

export const VALID_OIL_UNITS: readonly OilMeasurementUnit[] = [
  "TPM_PERCENT",
  "TEST_STRIP_LEVEL",
  "COLOR_SCALE",
];

export const DEFAULT_OIL_MAX_LIMITS: Record<OilMeasurementUnit, number> = {
  TPM_PERCENT: 24,
  TEST_STRIP_LEVEL: 3,
  COLOR_SCALE: 4,
};

export const DEFAULT_OIL_CRITICAL_LIMITS: Record<OilMeasurementUnit, number> = {
  TPM_PERCENT: 27,
  TEST_STRIP_LEVEL: 4,
  COLOR_SCALE: 5,
};

export interface OilReadingEvaluation {
  unit: OilMeasurementUnit;
  readingValue: number;
  maxAllowedValue: number;
  outOfRange: boolean;
  actionRequired: OilActionRequired;
  severity: "warning" | "high" | "critical";
}

export function evaluateOilMeasurement(params: {
  readingValue: number;
  unit: OilMeasurementUnit;
  maxAllowedValue?: number | null;
}): { ok: true; evaluation: OilReadingEvaluation } | { ok: false; error: string } {
  if (!VALID_OIL_UNITS.includes(params.unit)) {
    return { ok: false, error: `Unidad de medición de aceite inválida: ${params.unit}` };
  }
  if (!Number.isFinite(params.readingValue) || params.readingValue < 0) {
    return { ok: false, error: "La lectura de aceite debe ser un número mayor o igual a 0." };
  }
  const maxAllowed =
    params.maxAllowedValue !== undefined && params.maxAllowedValue !== null
      ? params.maxAllowedValue
      : DEFAULT_OIL_MAX_LIMITS[params.unit];

  if (!Number.isFinite(maxAllowed) || maxAllowed <= 0) {
    return { ok: false, error: "El límite máximo vigente debe ser mayor a 0." };
  }

  const outOfRange = params.readingValue > maxAllowed;
  const criticalThreshold = Math.max(
    DEFAULT_OIL_CRITICAL_LIMITS[params.unit],
    maxAllowed * 1.125,
  );

  let actionRequired: OilActionRequired = "NONE";
  let severity: "warning" | "high" | "critical" = "warning";
  if (outOfRange) {
    if (params.readingValue >= criticalThreshold) {
      actionRequired = "DISCARD_AND_CLEAN";
      severity = "critical";
    } else {
      actionRequired = "REPLACE_OIL";
      severity = "high";
    }
  }

  return {
    ok: true,
    evaluation: {
      unit: params.unit,
      readingValue: Math.round(params.readingValue * 100) / 100,
      maxAllowedValue: Math.round(maxAllowed * 100) / 100,
      outOfRange,
      actionRequired,
      severity,
    },
  };
}

export function validateOilReplacement(params: {
  oilReplaced: boolean;
  replacedBy?: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (params.oilReplaced && !(params.replacedBy ?? "").trim()) {
    return {
      ok: false,
      error: "Al registrar recambio de aceite es obligatorio indicar el responsable (replacedBy).",
    };
  }
  return { ok: true };
}
