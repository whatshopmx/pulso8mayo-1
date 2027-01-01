import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { configChangeLogs, companies } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { hasActorPermission } from "@/lib/permissions";
import { diferenciasDeConfig, type ConfigChange } from "@/lib/company/config-change-log";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import {
  getTenantOperatingConfig,
  upsertTenantOperatingConfig,
  invalidateTenantOperatingConfig,
  type UpsertTenantOperatingConfigInput,
} from "@/lib/services/tenant-config-service";
import {
  mergeCompanyLaborOverride,
  resolveLaborLawRules,
  type CompanyLaborOverride,
} from "@/lib/services/labor-rules-resolver";

/**
 * Configuración del modelo operativo del grupo (diseño §2) + umbrales.
 *
 * Esta ruta consumía `tenant-operating-config-service`, un segundo servicio
 * sobre la MISMA tabla que no invalidaba el caché. Como `tenant-config-service`
 * cachea las lecturas 5 minutos con `unstable_cache`, guardar desde el
 * formulario no refrescaba nada: los objetivos financieros que lee
 * `getFinancialTargets` seguían sirviendo el valor viejo hasta que expirara el
 * TTL. Se unificó en el servicio cacheado, que sí llama a `revalidateTag`.
 *
 * También se eliminó la ruta gemela `/api/tenant/operating-config`, que hacía
 * lo mismo y no tenía un solo llamador.
 */

const dimensionEnums = {
  purchasingStructure: z.enum(["CENTRALIZADA", "POR_SUCURSAL", "HIBRIDO"], { error: "Elige una estructura de compras." }),
  foodProduction: z.enum(["IN_SITU", "COCINA_CENTRAL", "MIXTO"], { error: "Elige un modelo de producción de alimentos." }),
  treasuryModel: z.enum(["CUENTA_UNICA", "CUENTA_POR_SUCURSAL", "MIXTO"], { error: "Elige un modelo de tesorería." }),
  supplierPayment: z.enum(["CENTRALIZADO", "POR_SUCURSAL", "HIBRIDO"], { error: "Elige una política de pago a proveedores." }),
  managerAutonomy: z.enum(["ALTA", "MEDIA", "BAJA"], { error: "Elige un nivel de autonomía del gerente." }),
  payrollDispersion: z.enum(["CONSOLIDADA", "POR_RAZON_SOCIAL", "MIXTO"], { error: "Elige una política de dispersión de nómina." }),
  tenantType: z.enum(["GRUPO_PROPIO", "MIXTO_FRANQUICIAS"], { error: "Elige un tipo de empresa." }),
} as const;

/**
 * Umbrales monetarios en centavos; `null` significa "sin tope".
 *
 * Los mensajes nombran la unidad porque el contrato habla de centavos y el
 * formulario de pesos: un entero Rechazado tiene que decir si se esperaba un
 * número entero de centavos, no "expected integer".
 */
const thresholdSchema = z
  .number({ error: "Escribe un monto o déjalo vacío para quitar el tope." })
  .int("El monto debe enviarse en centavos, sin decimales.")
  .min(0, "El monto no puede ser negativo.")
  .max(2147483647, "El monto no puede superar 2147483647 centavos.")
  .nullable();

/**
 * Porcentaje objetivo. Se recibe como número (el formulario captura "30.5") y
 * se persiste como `numeric(5,2)`, que Drizzle escribe desde string.
 */
const percentSchema = z
  .number({ error: "Escribe un porcentaje entre 0 y 100." })
  .min(0, "El porcentaje no puede ser negativo.")
  .max(100, "El porcentaje no puede ser mayor a 100.");

/**
 * Parámetro fiscal/laboral/merma: porcentaje que además admite `null`, que no
 * es "cero" sino un estado distinto con su propio efecto en el consumidor
 * (C14): `vatRatePercent` null apaga la estimación de venta neta,
 * `laborBurdenFactorPercent`/`payrollStateTaxPercent` null dejan la nómina
 * bruta sin semáforo cargado, y `mermaVarianceThresholdPct` null hace que el
 * conteo use el 5% del sistema.
 */
const nullablePercentSchema = percentSchema.nullable();

const updateConfigSchema = z
  .object({
    ...dimensionEnums,
    expirationAlertDays: z.number().int().min(1).max(30).optional(),
    managerAuthLimitCents: thresholdSchema,
    doubleApprovalThresholdCents: thresholdSchema,
    pettyCashLimitCents: thresholdSchema,
    emergencyPurchaseCapCents: thresholdSchema,
    courtesyWasteMonthlyCapCents: thresholdSchema,
    foodCostTargetPercent: percentSchema,
    foodCostWarnPercent: percentSchema,
    laborCostTargetPercent: percentSchema,
    laborCostWarnPercent: percentSchema,
    healthyMarginTargetPercent: percentSchema,
    healthyMarginWarnPercent: percentSchema,
    // C14 — parámetros que los motores ya consumían sin editor. El vacío del
    // formulario viaja como `null` explícito, nunca como 0 ni como ausente.
    mermaVarianceThresholdPct: nullablePercentSchema,
    vatRatePercent: nullablePercentSchema,
    laborBurdenFactorPercent: nullablePercentSchema,
    payrollStateTaxPercent: nullablePercentSchema,
    // Task 10 plan-aguinaldo: práctica de nómina y base del aguinaldo.
    // `null` = default (FORMAL / REGISTERED) — inquilino sin configurar.
    payrollPracticeMode: z.enum(["FORMAL", "MIXED"]).nullable(),
    aguinaldoBase: z.enum(["REGISTERED", "EFFECTIVE"]).nullable(),
    // LEG-01: overrides laborales más restrictivos que la LFT (nunca más laxos).
    laborOverrides: z
      .object({
        maxWeeklyHours: z.number().int().min(1).max(60).optional(),
        maxDoubleOvertimeHours: z.number().int().min(0).max(24).optional(),
        maxTripleOvertimeHours: z.number().int().min(0).max(24).optional(),
        maxExtraHoursPerDay: z.number().int().min(0).max(12).optional(),
        maxExtraDaysPerWeek: z.number().int().min(0).max(7).optional(),
      })
      .strict()
      .nullable(),
  })
  .partial()
  .superRefine((data, ctx) => {
    // Un semáforo cuyo umbral de precaución es más estricto que el objetivo no
    // tiene zona amarilla: saltaría de "saludable" a "crítico". Se rechaza en
    // vez de guardarse y producir lecturas imposibles en el dashboard.
    const costPairs = [
      ["foodCostTargetPercent", "foodCostWarnPercent", "food cost"],
      ["laborCostTargetPercent", "laborCostWarnPercent", "labor cost"],
    ] as const;

    for (const [targetKey, warnKey, label] of costPairs) {
      const target = data[targetKey];
      const warn = data[warnKey];
      if (target !== undefined && warn !== undefined && warn < target) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [warnKey],
          message: `El umbral de precaución de ${label} debe ser mayor o igual al objetivo (en costos, menor es mejor).`,
        });
      }
    }

    // El margen va al revés: mayor es mejor, así que el piso de precaución
    // debe quedar por DEBAJO del objetivo.
    const marginTarget = data.healthyMarginTargetPercent;
    const marginWarn = data.healthyMarginWarnPercent;
    if (marginTarget !== undefined && marginWarn !== undefined && marginWarn > marginTarget) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["healthyMarginWarnPercent"],
        message:
          "El piso de precaución del margen debe ser menor o igual al objetivo (en margen, mayor es mejor).",
      });
    }
  });

/** Semáforos cuyo par objetivo/precaución debe validarse juntos. */
const PAIR_FIELDS = [
  "foodCostTargetPercent",
  "foodCostWarnPercent",
  "laborCostTargetPercent",
  "laborCostWarnPercent",
  "healthyMarginTargetPercent",
  "healthyMarginWarnPercent",
] as const;

/** Campos `numeric` que Drizzle persiste como string (o `null` explícito). */
const PERCENT_FIELDS = [
  ...PAIR_FIELDS,
  "mermaVarianceThresholdPct",
  "vatRatePercent",
  "laborBurdenFactorPercent",
  "payrollStateTaxPercent",
] as const;

export async function GET(req?: NextRequest) {
  try {
    const { tenantId, user } = await requireTenantAuth();
    const tenant = { id: tenantId };
    if (!tenant.id) {
      throw ApiError.badRequest("No hay una empresa seleccionada.");
    }

    if (!hasActorPermission(user, "settings", "read")) {
      throw ApiError.forbidden("No tienes permiso para consultar la configuración operativa.");
    }

    const dateParam = req?.url ? new URL(req.url).searchParams.get("date") : null;
    const referenceDate =
      dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
        ? new Date(`${dateParam}T12:00:00Z`)
        : new Date();
    if (Number.isNaN(referenceDate.getTime())) {
      throw ApiError.badRequest("El parámetro date debe tener formato YYYY-MM-DD.");
    }

    const [config, courtesyWaste, laborLaw] = await Promise.all([
      getTenantOperatingConfig(tenant.id),
      leerCourtesyWaste(tenant.id),
      resolveLaborLawRules(referenceDate),
    ]);
    const mergedLabor = mergeCompanyLaborOverride(laborLaw, config.laborOverrides ?? null);

    return ApiHandler.success({
      ...config,
      courtesyWasteMonthlyCapCents: courtesyWaste,
      laborLaw,
      effectiveLaborRule: mergedLabor.rule,
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { tenantId, user } = await requireTenantAuth();
    const tenant = { id: tenantId };
    if (!tenant.id) {
      throw ApiError.badRequest("No hay una empresa seleccionada.");
    }

    if (!hasActorPermission(user, "settings", "update")) {
      throw ApiError.forbidden(
        "Solo un administrador u owner puede modificar la configuración del modelo operativo.",
      );
    }

    const body = await req.json();
    const data = updateConfigSchema.parse(body);

    if (Object.keys(data).length === 0) {
      throw ApiError.badRequest("No se enviaron campos para actualizar.");
    }
    const { reason } = z.object({ reason: configChangeReasonSchema }).parse(body);

    // LEG-01: validar server-side que ningún override laboral sea más laxo que la LFT vigente.
    const currentLaw = await resolveLaborLawRules(new Date());
    if (data.laborOverrides !== undefined && data.laborOverrides !== null) {
      const check = mergeCompanyLaborOverride(
        currentLaw,
        data.laborOverrides as CompanyLaborOverride,
      );
      if (check.rejectedOverrideFields.length > 0) {
        throw ApiError.badRequest(
          `Override laboral rechazado: no puede ser más laxo que la LFT vigente (${check.rejectedOverrideFields.join(", ")}).`,
        );
      }
    }

    const result = await db.transaction(async (tx) => {
      // Lock the company even when its operating-config row does not exist yet.
      // All writes from this endpoint share the lock before reading audit values.
      await tx.execute(sql`SELECT id FROM companies WHERE id = ${tenant.id} FOR UPDATE`);

      // El valor anterior se lee directo de BD (sin caché stale-while-revalidate)
      // para validar pares de semáforo y cerrar el historial de C14.2 sin duplicados.
      const anterior = await getTenantOperatingConfig(tenant.id, { executor: tx });

      // Al actualizar sólo un extremo, comprobar el par efectivo antes de escribir.
      if (PAIR_FIELDS.some((field) => data[field] !== undefined)) {
        const effective: Record<string, number> = {};
        for (const field of PAIR_FIELDS) {
          if (data[field] !== undefined) effective[field] = data[field];
          else if (anterior[field] !== null && anterior[field] !== undefined) effective[field] = Number(anterior[field]);
        }
        updateConfigSchema.parse(effective);
      }

      // El tope de cortesías vive en `companies`: su valor anterior también es
      // parte del historial, y se lee antes de sobrescribirlo.
      const courtesyAnterior =
        data.courtesyWasteMonthlyCapCents !== undefined
          ? await leerCourtesyWaste(tenant.id, tx)
          : undefined;

      if (data.courtesyWasteMonthlyCapCents !== undefined) {
        await tx
          .update(companies)
          .set({
            courtesyWasteMonthlyCapCents: data.courtesyWasteMonthlyCapCents,
            updatedAt: new Date(),
          })
          .where(eq(companies.id, tenant.id));
      }

      // Los porcentajes se separan del resto por nombre: viajan como número y la
      // columna es `numeric(5,2)`, que Drizzle escribe desde string. Se
      // destructuran en vez de borrarse de una copia para que el tipo de
      // `dimensions` refleje que ya no los contiene.
      const {
        foodCostTargetPercent,
        foodCostWarnPercent,
        laborCostTargetPercent,
        laborCostWarnPercent,
        healthyMarginTargetPercent,
        healthyMarginWarnPercent,
        mermaVarianceThresholdPct,
        vatRatePercent,
        laborBurdenFactorPercent,
        payrollStateTaxPercent,
        courtesyWasteMonthlyCapCents: _c,
        ...dimensions
      } = data;

      const percents: UpsertTenantOperatingConfigInput = {};
      const incoming = {
        foodCostTargetPercent,
        foodCostWarnPercent,
        laborCostTargetPercent,
        laborCostWarnPercent,
        healthyMarginTargetPercent,
        healthyMarginWarnPercent,
        mermaVarianceThresholdPct,
        vatRatePercent,
        laborBurdenFactorPercent,
        payrollStateTaxPercent,
      };
      for (const field of PERCENT_FIELDS) {
        const value = incoming[field];
        if (value === undefined) continue;
        // `null` significa "apagado/sin capturar" y se persiste tal cual; sólo un
        // número se fija a dos decimales para que la columna no reciba notación
        // exponencial.
        percents[field] = value === null ? null : value.toFixed(2);
      }

      const updated = await upsertTenantOperatingConfig(tenant.id, {
        ...dimensions,
        ...percents,
      }, { executor: tx });

      // C14.2 — una fila por campo que realmente cambió, con actor y valores.
      const cambios = diferenciasDeConfig(anterior as Record<string, unknown>, data as Record<string, unknown>, {
        anterior: courtesyAnterior ?? null,
        nuevo: data.courtesyWasteMonthlyCapCents,
      });
      await registrarCambios(tx, tenant.id, user.id, cambios, reason);

      // El tope de cortesías vive en `companies`, no en la fila de configuración:
      // se responde con lo que quedó, no con lo que pidió el formulario. Antes
      // devolvía `undefined` cuando se acababa de quitar el tope, que no es lo que
      // se guardó.
      const courtesyWaste =
        data.courtesyWasteMonthlyCapCents !== undefined
          ? data.courtesyWasteMonthlyCapCents
          : await leerCourtesyWaste(tenant.id, tx);
      return { updated, courtesyWaste };
    });

    invalidateTenantOperatingConfig(tenant.id);
    const { updated, courtesyWaste } = result;
    const mergedLabor = mergeCompanyLaborOverride(currentLaw, updated.laborOverrides ?? null);
    return ApiHandler.success({
      ...updated,
      courtesyWasteMonthlyCapCents: courtesyWaste,
      laborLaw: currentLaw,
      effectiveLaborRule: mergedLabor.rule,
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
}

async function leerCourtesyWaste(companyId: string, executor: Pick<typeof db, "select"> = db): Promise<number | null> {
  const [row] = await executor
    .select({ courtesyWasteMonthlyCapCents: companies.courtesyWasteMonthlyCapCents })
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  return row?.courtesyWasteMonthlyCapCents ?? null;
}

/** A failed audit insert must abort the same transaction as its business data. */
async function registrarCambios(executor: Pick<typeof db, "insert">, companyId: string, userId: string, cambios: ConfigChange[], reason: string): Promise<void> {
  if (cambios.length === 0) return;
  await executor.insert(configChangeLogs).values(
    cambios.map((cambio) => ({
      companyId,
      userId,
      fieldName: cambio.campo,
      oldValue: cambio.anterior,
      newValue: cambio.nuevo,
      reason,
      // Transaction start can precede a lock wait; record the actual write time.
      performedAt: sql`clock_timestamp()`,
    }))
  );
}
