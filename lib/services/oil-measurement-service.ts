/**
 * OPE-03.aceite — Servicio de medición de aceite, acción automática fuera de
 * rango e historial con recambio y evidencia.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branchEquipments,
  branches,
  fryerOilMeasurements,
} from "@/lib/db/schema";
import type { OilMeasurementUnit } from "@/lib/db/schema/oil-measurements";
import { ApiError } from "@/lib/api/error";
import { ExceptionService } from "./exception-service";
import {
  evaluateOilMeasurement,
  validateOilReplacement,
} from "./oil-measurement-rules";

export const OIL_QUALITY_SUBJECT_TYPE = "oil_quality" as const;

export type OilMeasurementRow = typeof fryerOilMeasurements.$inferSelect;

export async function recordOilMeasurement(params: {
  companyId: string;
  branchId: string;
  equipmentId?: string | null;
  stationName: string;
  readingValue: number;
  unit: OilMeasurementUnit;
  maxAllowedValue?: number | null;
  oilReplaced?: boolean;
  replacedBy?: string | null;
  evidenceId?: string | null;
  evidenceUrl?: string | null;
  notes?: string | null;
  measuredBy: string;
}): Promise<OilMeasurementRow> {
  const station = params.stationName.trim();
  if (!station) {
    throw ApiError.badRequest("stationName es obligatorio.");
  }

  const evalRes = evaluateOilMeasurement({
    readingValue: params.readingValue,
    unit: params.unit,
    maxAllowedValue: params.maxAllowedValue,
  });
  if ("error" in evalRes) {
    throw ApiError.badRequest(evalRes.error);
  }

  const oilReplaced = params.oilReplaced === true;
  const repCheck = validateOilReplacement({
    oilReplaced,
    replacedBy: oilReplaced ? (params.replacedBy ?? params.measuredBy) : null,
  });
  if ("error" in repCheck) {
    throw ApiError.badRequest(repCheck.error);
  }

  const { evaluation } = evalRes;

  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)))
      .limit(1);
    if (!branch) {
      throw ApiError.notFound("Sucursal no encontrada para la empresa.");
    }

    if (params.equipmentId) {
      const [eqRow] = await tx
        .select({ id: branchEquipments.id, branchId: branchEquipments.branchId })
        .from(branchEquipments)
        .where(
          and(
            eq(branchEquipments.id, params.equipmentId),
            eq(branchEquipments.companyId, params.companyId),
          ),
        )
        .limit(1);
      if (!eqRow) throw ApiError.notFound("Equipo no encontrado para la empresa.");
      if (eqRow.branchId !== params.branchId) {
        throw ApiError.forbidden("El equipo pertenece a otra sucursal.");
      }
    }

    const now = new Date();
    const [inserted] = await tx
      .insert(fryerOilMeasurements)
      .values({
        companyId: params.companyId,
        branchId: params.branchId,
        equipmentId: params.equipmentId ?? null,
        stationName: station,
        readingValue: String(evaluation.readingValue),
        unit: evaluation.unit,
        maxAllowedValue: String(evaluation.maxAllowedValue),
        outOfRange: evaluation.outOfRange,
        actionRequired: evaluation.actionRequired,
        oilReplaced,
        replacedBy: oilReplaced ? (params.replacedBy ?? params.measuredBy) : null,
        replacedAt: oilReplaced ? now : null,
        evidenceId: params.evidenceId ?? null,
        evidenceUrl: params.evidenceUrl ?? null,
        notes: params.notes?.trim() || null,
        measuredBy: params.measuredBy,
        measuredAt: now,
      })
      .returning();

    // Fuera de rango sin recambio inmediato -> genera acción canónica en `exceptions`.
    if (evaluation.outOfRange && !oilReplaced) {
      try {
        const raised = await ExceptionService.raise(
          {
            companyId: params.companyId,
            branchId: params.branchId,
            domain: "cumplimiento",
            qsrCategory: "INOCUIDAD",
            severity: evaluation.severity,
            subjectType: OIL_QUALITY_SUBJECT_TYPE,
            subjectId: inserted.id,
            reason: `Aceite fuera de rango en ${station}: ${evaluation.readingValue} ${evaluation.unit} (límite ${evaluation.maxAllowedValue})`,
            actionMeta: {
              type: evaluation.actionRequired,
              label:
                evaluation.actionRequired === "DISCARD_AND_CLEAN"
                  ? "Descartar aceite y limpiar freidora"
                  : "Cambiar aceite",
              url: `/dashboard/operations`,
            },
            metadata: {
              measurementId: inserted.id,
              stationName: station,
              readingValue: evaluation.readingValue,
              unit: evaluation.unit,
              maxAllowedValue: evaluation.maxAllowedValue,
              actionRequired: evaluation.actionRequired,
              evidenceId: params.evidenceId ?? null,
              evidenceUrl: params.evidenceUrl ?? null,
            },
          },
          tx,
        );
        const [linked] = await tx
          .update(fryerOilMeasurements)
          .set({ actionExceptionId: raised.id })
          .where(eq(fryerOilMeasurements.id, inserted.id))
          .returning();
        return linked;
      } catch {
        // Si la tabla de excepciones no existe en un entorno mínimo, conserva `actionRequired` explícito.
      }
    }

    return inserted;
  });
}

export async function markOilMeasurementReplaced(params: {
  companyId: string;
  branchId: string;
  measurementId: string;
  replacedBy: string;
  evidenceId?: string | null;
  evidenceUrl?: string | null;
  notes?: string | null;
}): Promise<OilMeasurementRow> {
  const repCheck = validateOilReplacement({ oilReplaced: true, replacedBy: params.replacedBy });
  if ("error" in repCheck) {
    throw ApiError.badRequest(repCheck.error);
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(fryerOilMeasurements)
      .where(
        and(
          eq(fryerOilMeasurements.id, params.measurementId),
          eq(fryerOilMeasurements.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!existing) {
      throw ApiError.notFound("Medición de aceite no encontrada.");
    }
    if (existing.branchId !== params.branchId) {
      throw ApiError.forbidden("La medición pertenece a otra sucursal.");
    }

    const [updated] = await tx
      .update(fryerOilMeasurements)
      .set({
        oilReplaced: true,
        replacedBy: params.replacedBy,
        replacedAt: new Date(),
        evidenceId: params.evidenceId ?? existing.evidenceId,
        evidenceUrl: params.evidenceUrl ?? existing.evidenceUrl,
        notes: params.notes?.trim() || existing.notes,
      })
      .where(eq(fryerOilMeasurements.id, existing.id))
      .returning();

    // Al confirmar el recambio, resuelve la excepción de inocuidad asociada si sigue abierta.
    if (existing.actionExceptionId) {
      try {
        await ExceptionService.resolve(
          existing.actionExceptionId,
          params.companyId,
          params.replacedBy,
          params.notes?.trim() || "Recambio de aceite confirmado",
          tx,
        );
      } catch {
        // Si la excepción ya fue cerrada o no existe en entorno mínimo, no bloquea el recambio.
      }
    }

    return updated;
  });
}

export async function listOilMeasurements(params: {
  companyId: string;
  branchId?: string;
  equipmentId?: string;
  limit?: number;
}): Promise<Array<OilMeasurementRow & { branchName: string | null }>> {
  const conditions = [eq(fryerOilMeasurements.companyId, params.companyId)];
  if (params.branchId) {
    conditions.push(eq(fryerOilMeasurements.branchId, params.branchId));
  }
  if (params.equipmentId) {
    conditions.push(eq(fryerOilMeasurements.equipmentId, params.equipmentId));
  }

  const rows = await db
    .select({
      measurement: fryerOilMeasurements,
      branchName: branches.name,
    })
    .from(fryerOilMeasurements)
    .leftJoin(branches, eq(fryerOilMeasurements.branchId, branches.id))
    .where(and(...conditions))
    .orderBy(desc(fryerOilMeasurements.measuredAt))
    .limit(Math.min(200, Math.max(1, params.limit ?? 50)));

  return rows.map((r) => ({
    ...r.measurement,
    branchName: r.branchName ?? null,
  }));
}
