import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
    branches,
    folioCounters,
    operatingExpenses,
    paymentRequests,
    paymentRuns,
    purchaseOrders,
    serviceOrders,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";

/**
 * Generador de folios documentales consecutivos (finzasordenes.md §2/§3):
 *
 *   [TIPO]-[CODIGO_SUCURSAL|CORP]-[AÑO]-[CONSECUTIVO]
 *   ej. OS-CDMX01-2026-0045 · CP-CORP-2026-0001 · SP-CDMX01-2026-0012 · GO-CDMX01-2026-0003
 *
 * Tipos soportados:
 * - `OC` — Orden de Compra (`purchase_orders.po_number`)
 * - `OS` — Orden de Servicio (`service_orders.folio`)
 * - `CP` — Corrida de Pago (`payment_runs.folio`, emitido al enviar DRAFT → PENDING_APPROVAL)
 * - `SP` — Solicitud de Pago (`payment_requests.folio`, emitido al crear)
 * - `GO` — Gasto Operativo (`operating_expenses.folio`, emitido al registrar)
 *
 * Decisiones de diseño:
 * - **Atomicidad**: `INSERT .. ON CONFLICT DO UPDATE .. RETURNING` en una sola
 *   sentencia sobre `(company_id, scope_key, doc_type, year)`. Postgres serializa
 *   los conflictos sobre la fila del contador (lock de fila implícito), así que
 *   dos llamadas concurrentes nunca obtienen el mismo consecutivo.
 * - **Documentos con borrador (`OC`, `OS`, `CP`)**: el folio real se emite al
 *   formalizar (`DRAFT → PENDING_APPROVAL`), no al crear el borrador, para que
 *   un borrador cancelado no deje hueco en la serie. Los borradores usan
 *   `draftFolio()` y `parseFolio()` los descarta.
 * - **Alcance corporativo**: cuando `branchId` es `null`/`undefined` (corridas o
 *   solicitudes multi-sucursal), el código es `"CORP"` y `scopeKey = "CORP"`.
 */

export type FolioDocType = "OC" | "OS" | "CP" | "SP" | "GO";

/** Formato real emitido: TIPO-CÓDIGO-AÑO-SECUENCIA (4+ dígitos, ceros a la izquierda). */
const FOLIO_PATTERN = /^(OC|OS|CP|SP|GO)-([A-Z0-9]{1,12})-(\d{4})-(\d{4,})$/;

export const CORP_SCOPE_CODE = "CORP";

// ── Funciones puras (cubiertas por folio-generator.test.ts) ──

export function formatFolio(
    docType: FolioDocType,
    branchCode: string,
    year: number,
    sequence: number,
): string {
    return `${docType}-${branchCode.toUpperCase()}-${year}-${String(sequence).padStart(4, "0")}`;
}

export interface ParsedFolio {
    docType: FolioDocType;
    branchCode: string;
    year: number;
    sequence: number;
}

/**
 * Parsea un folio con formato real. Devuelve null para folios de borrador
 * (`DRAFT-XXXXXXXX`), legacy u otro formato — findFolioGaps solo audita series nuevas.
 */
export function parseFolio(folio: string | null | undefined): ParsedFolio | null {
    if (!folio) return null;
    const m = FOLIO_PATTERN.exec(folio);
    if (!m) return null;
    return {
        docType: m[1] as FolioDocType,
        branchCode: m[2],
        year: Number(m[3]),
        sequence: Number(m[4]),
    };
}

/** Folio placeholder único para borradores; se reemplaza al hacer submit. */
export function draftFolio(): string {
    const rand =
        globalThis.crypto?.randomUUID?.().replace(/-/g, "").slice(0, 8).toUpperCase() ??
        Math.random().toString(36).slice(2, 10).toUpperCase();
    return `DRAFT-${rand}`;
}

/**
 * Deriva un código corto alfanumérico desde el nombre de la sucursal cuando
 * `branches.code` aún no está configurado en finanzas (`CP`, `SP`, `GO`).
 */
export function deriveBranchCodeFallback(branchName: string | null | undefined): string {
    const cleaned = String(branchName ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^A-Za-z0-9]/g, "")
        .toUpperCase()
        .slice(0, 6);
    return cleaned || "SUC";
}

/**
 * Secuencias faltantes entre 1 y expectedMax (incluido), dadas las presentes.
 * Los duplicados/ceros/negativos en `present` se ignoran silenciosamente.
 */
export function detectGaps(present: Iterable<number>, expectedMax: number): number[] {
    const seen = new Set<number>();
    for (const s of present) {
        if (Number.isInteger(s) && s >= 1 && s <= expectedMax) seen.add(s);
    }
    const gaps: number[] = [];
    for (let s = 1; s <= expectedMax; s++) {
        if (!seen.has(s)) gaps.push(s);
    }
    return gaps;
}

// ── Acceso a datos ──

type DbExecutor = Pick<typeof db, "select" | "insert">;

async function resolveScope(
    executor: DbExecutor,
    branchId: string | null | undefined,
    docType: FolioDocType,
): Promise<{ branchId: string | null; scopeKey: string; branchCode: string }> {
    if (!branchId) {
        if (docType === "OC" || docType === "OS") {
            throw new ApiError(
                `Las órdenes ${docType} requieren una sucursal asignada para emitir folio.`,
                400,
            );
        }
        return {
            branchId: null,
            scopeKey: CORP_SCOPE_CODE,
            branchCode: CORP_SCOPE_CODE,
        };
    }

    const [branch] = await executor
        .select({ code: branches.code, name: branches.name })
        .from(branches)
        .where(eq(branches.id, branchId))
        .limit(1);

    if (!branch) {
        throw new ApiError(`Sucursal ${branchId} no encontrada`, 404);
    }

    const configuredCode = branch.code?.trim().toUpperCase();
    if (!configuredCode) {
        if (docType === "OC" || docType === "OS") {
            throw new ApiError(
                `La sucursal "${branch.name}" no tiene código configurado. ` +
                    `Asigna un código corto (ej. CDMX01) en la sucursal para poder emitir folios OC/OS.`,
                400,
            );
        }
        return {
            branchId,
            scopeKey: branchId,
            branchCode: deriveBranchCodeFallback(branch.name),
        };
    }

    return {
        branchId,
        scopeKey: branchId,
        branchCode: configuredCode,
    };
}

export interface NextFolioInput {
    companyId: string;
    /** Nullable para documentos corporativos (ej. `CP` / `SP` consolidados → `CORP`). */
    branchId?: string | null;
    docType: FolioDocType;
    /** Transacción externa opcional — pásala si el folio y el cambio de estado deben ser atómicos. */
    tx?: DbExecutor;
}

export interface IssuedFolio {
    folio: string;
    sequence: number;
    branchCode: string;
    year: number;
}

/**
 * Emite el siguiente folio de la serie (empresa, alcance, tipo, año actual).
 * Si se pasa `tx`, el incremento del contador participa de esa transacción.
 */
export async function nextFolio(input: NextFolioInput): Promise<IssuedFolio> {
    const { companyId, docType, tx } = input;
    const executor: DbExecutor = tx ?? db;

    const { branchId, scopeKey, branchCode } = await resolveScope(
        executor,
        input.branchId ?? null,
        docType,
    );
    const year = new Date().getFullYear();

    // Upsert atómico: inicializa en 1 o incrementa; RETURNING entrega el valor final.
    const [row] = await executor
        .insert(folioCounters)
        .values({ companyId, branchId, scopeKey, docType, year, lastSequence: 1 })
        .onConflictDoUpdate({
            target: [
                folioCounters.companyId,
                folioCounters.scopeKey,
                folioCounters.docType,
                folioCounters.year,
            ],
            set: {
                lastSequence: sql`${folioCounters.lastSequence} + 1`,
                updatedAt: new Date(),
            },
        })
        .returning({ lastSequence: folioCounters.lastSequence });

    const sequence = row.lastSequence;
    return {
        folio: formatFolio(docType, branchCode, year, sequence),
        sequence,
        branchCode,
        year,
    };
}

// ── Auditoría de huecos (finzasordenes.md §6: "números faltantes = investigación inmediata") ──

export interface FolioGapReport {
    docType: FolioDocType;
    branchCode: string;
    year: number;
    lastSequence: number;
    missingSequences: number[];
}

/**
 * Compara cada serie registrada en `folio_counters` contra los documentos
 * existentes. Reporta secuencias ausentes dentro de 1..lastSequence.
 * Los folios legacy (poNumber propio) y de borrador no participan.
 */
export async function findFolioGaps(companyId: string): Promise<FolioGapReport[]> {
    const counters = await db
        .select({
            branchId: folioCounters.branchId,
            scopeKey: folioCounters.scopeKey,
            docType: folioCounters.docType,
            year: folioCounters.year,
            lastSequence: folioCounters.lastSequence,
        })
        .from(folioCounters)
        .where(eq(folioCounters.companyId, companyId));

    if (counters.length === 0) return [];

    const branchIds = Array.from(
        new Set(counters.map((c) => c.branchId).filter((id): id is string => Boolean(id))),
    );
    const branchMetaById = new Map<string, { code: string | null; name: string }>();
    if (branchIds.length > 0) {
        const branchRows = await db
            .select({ id: branches.id, code: branches.code, name: branches.name })
            .from(branches)
            .where(
                sql`${branches.id} IN (${sql.join(
                    branchIds.map((id) => sql`${id}`),
                    sql`, `,
                )})`,
            );
        for (const b of branchRows) {
            branchMetaById.set(b.id, { code: b.code?.trim().toUpperCase() || null, name: b.name });
        }
    }

    // Series presentes: parseando folios reales ya emitidos en las 5 tablas auditables.
    const [osFolios, ocNumbers, cpFolios, spFolios, goFolios] = await Promise.all([
        db
            .select({ folio: serviceOrders.folio })
            .from(serviceOrders)
            .where(and(eq(serviceOrders.companyId, companyId), sql`${serviceOrders.folio} ~ '^OS-'`)),
        db
            .select({ poNumber: purchaseOrders.poNumber })
            .from(purchaseOrders)
            .where(and(eq(purchaseOrders.companyId, companyId), sql`${purchaseOrders.poNumber} ~ '^OC-'`)),
        db
            .select({ folio: paymentRuns.folio })
            .from(paymentRuns)
            .where(and(eq(paymentRuns.companyId, companyId), sql`${paymentRuns.folio} ~ '^CP-'`)),
        db
            .select({ folio: paymentRequests.folio })
            .from(paymentRequests)
            .where(and(eq(paymentRequests.companyId, companyId), sql`${paymentRequests.folio} ~ '^SP-'`)),
        db
            .select({ folio: operatingExpenses.folio })
            .from(operatingExpenses)
            .where(and(eq(operatingExpenses.companyId, companyId), sql`${operatingExpenses.folio} ~ '^GO-'`)),
    ]);

    // key: docType-branchCode-year -> Set<sequence>
    const presentBySeries = new Map<string, Set<number>>();
    const allFolioStrings = [
        ...osFolios.map((r) => r.folio),
        ...ocNumbers.map((r) => r.poNumber),
        ...cpFolios.map((r) => r.folio),
        ...spFolios.map((r) => r.folio),
        ...goFolios.map((r) => r.folio),
    ];
    for (const folio of allFolioStrings) {
        const parsed = parseFolio(folio);
        if (!parsed) continue;
        const key = `${parsed.docType}-${parsed.branchCode}-${parsed.year}`;
        const set = presentBySeries.get(key) ?? new Set<number>();
        set.add(parsed.sequence);
        presentBySeries.set(key, set);
    }

    const reports: FolioGapReport[] = [];
    for (const counter of counters) {
        const branchCode = counter.branchId
            ? (branchMetaById.get(counter.branchId)?.code ??
                deriveBranchCodeFallback(branchMetaById.get(counter.branchId)?.name))
            : CORP_SCOPE_CODE;
        const key = `${counter.docType}-${branchCode}-${counter.year}`;
        const present = presentBySeries.get(key) ?? new Set<number>();
        const missing = detectGaps(present, counter.lastSequence);
        if (missing.length > 0) {
            reports.push({
                docType: counter.docType as FolioDocType,
                branchCode,
                year: counter.year,
                lastSequence: counter.lastSequence,
                missingSequences: missing,
            });
        }
    }
    return reports;
}
