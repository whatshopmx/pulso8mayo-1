/**
 * QSR-INV-08 (Task 14b) — Webhook de Email-to-Ingest Zero-API para adjuntos
 * de cortes/mix POS (`.xlsx` / `.csv`).
 *
 * Compatible con Resend Inbound, Postmark Inbound o Cloudflare Email Workers.
 * - Verifica secreto webhook en tiempo constante (`POS_EMAIL_INGEST_SECRET`).
 * - Identifica la sucursal por alias `cortes+<branchCode>@...` o campo explícito.
 * - Parsea cada adjunto con `parsePosSpreadsheetBuffer` + plantilla corporativa.
 * - Nunca pierde el archivo: los productos conocidos se ingieren vía
 *   `SalesIngestService.ingest`; los productos nuevos quedan registrados en
 *   `channel_import_rows` con `rowStatus = 'PENDING_SKU'` para resolución en 1 clic.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, ilike, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { withCompanyContext } from "@/lib/db/tenant-context";
import {
  branches,
  channelSkuMappings,
  companies,
  recipes,
  users,
} from "@/lib/db/schema";
import type { ChannelImportSource } from "@/lib/db/schema/channel-integrations";
import { assertPosUploadValid } from "@/lib/storage/pos-upload";
import { parsePosSpreadsheetBuffer } from "@/lib/services/pos-spreadsheet-parser";
import { resolveCompanyMappingForHeaders } from "@/lib/services/pos-mapping-profile-service";
import { SalesIngestService, guessMapping } from "@/lib/services/sales-ingest-service";
import { importChannelBatch } from "@/lib/services/channel-import-service";
import { NotificationQueue } from "@/lib/notifications/notification-queue";

const attachmentSchema = z.object({
  filename: z.string().trim().min(1),
  contentType: z.string().optional(),
  contentBase64: z.string().min(1),
});

const recipientFieldSchema = z.union([z.string().trim().min(3), z.array(z.string().trim().min(3)).min(1)]);

const inboundEmailSchema = z.object({
  to: recipientFieldSchema,
  /** Destinatario real del envelope SMTP (Resend Inbound / Cloudflare Workers) para soportar CC y CCO (BCC). */
  envelopeTo: recipientFieldSchema.optional(),
  deliveredTo: z.string().trim().min(3).optional(),
  from: z.string().trim().min(3),
  subject: z.string().optional(),
  businessDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  source: z.enum(["pos", "uber", "rappi", "didi", "otros"]).default("pos"),
  companyId: z.string().uuid().optional(),
  companySlug: z.string().trim().min(1).optional(),
  branchCode: z.string().trim().min(1).optional(),
  attachments: z.array(attachmentSchema).min(1),
});

const GENERIC_LOCAL_PREFIXES = new Set(["cortes", "pos", "ventas", "ingest", "noreply"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeCompanySlug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Extrae `companyIdentifier` y `branchCode` de un destinatario de ingesta
 * tipo `<slugEmpresa>+<branchCode>@cortes.pulso.mx` o `<slugEmpresa>@cortes.pulso.mx`.
 */
export function parseIngestRecipient(toAddress: string): {
  companyIdentifier: string | null;
  branchCode: string | null;
} {
  const emailMatch = /([a-zA-Z0-9._%+-]+)@/.exec(toAddress);
  const localPart = (emailMatch ? emailMatch[1] : toAddress).trim();
  const plusIdx = localPart.indexOf("+");

  if (plusIdx < 0) {
    const prefix = localPart.toLowerCase();
    if (!prefix || GENERIC_LOCAL_PREFIXES.has(prefix)) {
      return { companyIdentifier: null, branchCode: null };
    }
    return { companyIdentifier: localPart, branchCode: null };
  }

  const rawPrefix = localPart.slice(0, plusIdx).trim();
  const rawTag = localPart.slice(plusIdx + 1).trim();
  const companyIdentifier =
    rawPrefix.length > 0 && !GENERIC_LOCAL_PREFIXES.has(rawPrefix.toLowerCase())
      ? rawPrefix
      : null;

  return {
    companyIdentifier,
    branchCode: rawTag.length > 0 ? rawTag : null,
  };
}

/** Extrae el código de sucursal de un alias tipo `grupomadera+CDMX01@cortes.pulso.mx`. */
export function extractBranchCodeFromRecipient(toAddress: string): string | null {
  return parseIngestRecipient(toAddress).branchCode;
}

function collectCandidateRecipients(payload: z.infer<typeof inboundEmailSchema>): string[] {
  const list: string[] = [];
  const pushField = (val?: string | string[]) => {
    if (!val) return;
    if (Array.isArray(val)) list.push(...val);
    else list.push(val);
  };
  // Envelope / Delivered-To first so BCC (CCO) works reliably
  pushField(payload.envelopeTo);
  pushField(payload.deliveredTo);
  pushField(payload.to);
  return list;
}

function verifyWebhookSecret(req: NextRequest): boolean {
  const configured = process.env.POS_EMAIL_INGEST_SECRET?.trim();
  if (!configured) return false;

  const headerSecret =
    req.headers.get("x-pulso-ingest-secret")?.trim() ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";

  const expectedBuf = Buffer.from(configured, "utf8");
  const actualBuf = Buffer.from(headerSecret, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

export async function POST(req: NextRequest) {
  try {
    if (!verifyWebhookSecret(req)) {
      return NextResponse.json(
        { error: "Webhook no autorizado: secreto de ingesta inválido o no configurado." },
        { status: 401 },
      );
    }

    const payload = inboundEmailSchema.parse(await req.json());
    const candidateRecipients = collectCandidateRecipients(payload);

    let parsedCompanyIdOrSlug: string | null = payload.companySlug ?? null;
    let parsedBranchCode: string | null = payload.branchCode ?? null;

    for (const addr of candidateRecipients) {
      const parsed = parseIngestRecipient(addr);
      if (!parsedCompanyIdOrSlug && parsed.companyIdentifier) {
        parsedCompanyIdOrSlug = parsed.companyIdentifier;
      }
      if (!parsedBranchCode && parsed.branchCode) {
        parsedBranchCode = parsed.branchCode;
      }
      if (parsedCompanyIdOrSlug && parsedBranchCode) break;
    }

    // 1. Resolve tenant (companyId) strictly BEFORE querying branches
    let resolvedCompanyId: string | null = payload.companyId ?? null;

    if (!resolvedCompanyId && parsedCompanyIdOrSlug) {
      if (UUID_RE.test(parsedCompanyIdOrSlug)) {
        const [byId] = await db
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.id, parsedCompanyIdOrSlug))
          .limit(1);
        resolvedCompanyId = byId?.id ?? null;
      } else {
        const targetSlug = normalizeCompanySlug(parsedCompanyIdOrSlug);
        const allCompanies = await db
          .select({ id: companies.id, name: companies.name, taxId: companies.taxId })
          .from(companies);
        const matches = allCompanies.filter(
          (c) =>
            normalizeCompanySlug(c.name) === targetSlug ||
            (c.taxId && normalizeCompanySlug(c.taxId) === targetSlug)
        );
        if (matches.length > 1) {
          return NextResponse.json(
            { error: `Identificador de empresa ambiguo "${parsedCompanyIdOrSlug}". Usa el RFC o ID de empresa.` },
            { status: 409 },
          );
        }
        resolvedCompanyId = matches[0]?.id ?? null;
      }
    }

    if (!resolvedCompanyId) {
      return NextResponse.json(
        {
          error:
            "No se pudo identificar la empresa en el destinatario. Usa <slugEmpresa>+<codigoSucursal>@cortes.pulso.mx (CC o CCO).",
        },
        { status: 400 },
      );
    }

    const senderEmailMatch = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/.exec(payload.from);
    const senderEmail = senderEmailMatch ? senderEmailMatch[1].toLowerCase() : payload.from.toLowerCase();

    // 2. Resolve branch STRICTLY within resolvedCompanyId (zero cross-tenant collisions)
    let branch:
      | { id: string; companyId: string | null; name: string; code: string | null; managerId: string | null }
      | undefined;

    if (parsedBranchCode) {
      const [matched] = await db
        .select({
          id: branches.id,
          companyId: branches.companyId,
          name: branches.name,
          code: branches.code,
          managerId: branches.managerId,
        })
        .from(branches)
        .where(
          and(
            eq(branches.companyId, resolvedCompanyId),
            ilike(branches.code, parsedBranchCode)
          )
        )
        .limit(1);
      branch = matched;
    } else {
      // Fallback for `<slugEmpresa>@cortes.pulso.mx`: infer branch from sender within same company, or single-branch company
      const [senderWithBranch] = await db
        .select({ branchId: users.branchId })
        .from(users)
        .where(and(eq(users.companyId, resolvedCompanyId), ilike(users.email, senderEmail)))
        .limit(1);

      if (senderWithBranch?.branchId) {
        const [bySender] = await db
          .select({
            id: branches.id,
            companyId: branches.companyId,
            name: branches.name,
            code: branches.code,
            managerId: branches.managerId,
          })
          .from(branches)
          .where(
            and(
              eq(branches.companyId, resolvedCompanyId),
              eq(branches.id, senderWithBranch.branchId)
            )
          )
          .limit(1);
        branch = bySender;
      } else {
        const companyBranches = await db
          .select({
            id: branches.id,
            companyId: branches.companyId,
            name: branches.name,
            code: branches.code,
            managerId: branches.managerId,
          })
          .from(branches)
          .where(eq(branches.companyId, resolvedCompanyId))
          .limit(2);
        if (companyBranches.length === 1) {
          branch = companyBranches[0];
        }
      }
    }

    if (!branch || branch.companyId !== resolvedCompanyId) {
      return NextResponse.json(
        {
          error: parsedBranchCode
            ? `Sucursal "${parsedBranchCode}" no encontrada para esta empresa.`
            : "No se pudo deducir la sucursal. Indica <slugEmpresa>+<codigoSucursal>@cortes.pulso.mx.",
        },
        { status: 404 },
      );
    }

    const companyId = resolvedCompanyId;
    const defaultDay = payload.businessDate ?? new Date().toISOString().slice(0, 10);
    const source: ChannelImportSource = payload.source;

    // Resolver actor corporativo para auditoría (remitente si es usuario de la empresa, o gerente/admin)

    const [senderUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.companyId, companyId), ilike(users.email, senderEmail)))
      .limit(1);

    const [fallbackAdmin] = !senderUser
      ? await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.companyId, companyId), sql`${users.role} IN ('OWNER', 'ADMIN')`))
          .limit(1)
      : [undefined];

    const actorId = senderUser?.id ?? branch.managerId ?? fallbackAdmin?.id;
    if (!actorId) {
      return NextResponse.json(
        { error: "La empresa no tiene un usuario activo para registrar el corte entrante." },
        { status: 422 },
      );
    }

    // Catálogo de recetas y mapeos activos para clasificar filas conocidas vs PENDING_SKU
    const { companyRecipes, activeMappings } = await withCompanyContext(
      { companyId, branchId: branch.id, actorId },
      async (tx) => {
        const [rec, maps] = await Promise.all([
          tx
            .select({ id: recipes.id, name: recipes.name })
            .from(recipes)
            .where(eq(recipes.companyId, companyId)),
          tx
            .select({
              externalProductCode: channelSkuMappings.externalProductCode,
              recipeId: channelSkuMappings.recipeId,
              version: channelSkuMappings.version,
            })
            .from(channelSkuMappings)
            .where(
              and(
                eq(channelSkuMappings.companyId, companyId),
                eq(channelSkuMappings.source, source),
                eq(channelSkuMappings.status, "ACTIVE"),
              ),
            ),
        ]);
        return { companyRecipes: rec, activeMappings: maps };
      },
    );

    const recipeById = new Set(companyRecipes.map((r) => r.id.toLowerCase()));
    const recipeByName = new Map(companyRecipes.map((r) => [r.name.trim().toLowerCase(), r.id]));
    const mappingByCode = new Map(
      activeMappings
        .filter((m) => Boolean(m.recipeId))
        .map((m) => [m.externalProductCode.trim().toLowerCase(), { recipeId: m.recipeId!, version: m.version }]),
    );

    const attachmentResults = [];

    for (const att of payload.attachments) {
      const buffer = Buffer.from(att.contentBase64, "base64");
      assertPosUploadValid({
        byteLength: buffer.length,
        mimeType: att.contentType || "application/octet-stream",
      });

      const fileHash = createHash("sha256").update(buffer).digest("hex");
      const parsedSheet = await parsePosSpreadsheetBuffer(buffer, att.filename, att.contentType);
      const savedMapping = await resolveCompanyMappingForHeaders(companyId, parsedSheet.headers, source);
      const mapping = savedMapping ?? guessMapping(parsedSheet.headers);

      if (!mapping) {
        attachmentResults.push({
          filename: att.filename,
          status: "UNMAPPED_COLUMNS",
          headers: parsedSheet.headers,
        });
        continue;
      }

      const built = SalesIngestService.buildRows(parsedSheet.csvText, mapping, {
        defaultDay,
        delimiter: parsedSheet.delimiter,
      });

      const resolvedSalesRows = [];
      const batchRows = [];
      let pendingSkuCount = 0;

      for (const row of built.rows) {
        const refNorm = row.recipeRef.trim().toLowerCase();
        const mapped = mappingByCode.get(refNorm);
        const resolvedRecipeId =
          mapped?.recipeId ??
          (recipeById.has(refNorm) ? row.recipeRef.trim() : recipeByName.get(refNorm) ?? null);

        const isPendingSku = !resolvedRecipeId;
        if (isPendingSku) {
          pendingSkuCount++;
        } else {
          resolvedSalesRows.push({ ...row, recipeRef: resolvedRecipeId });
        }

        batchRows.push({
          rowNumber: row.rowNumber,
          externalOrderId: `email:${fileHash.slice(0, 12)}:${row.rowNumber}`,
          businessDate: row.saleDay,
          externalProductCode: row.recipeRef,
          quantity: row.quantitySold,
          grossCents: row.totalRevenueCents ?? 0,
          resolvedMappingVersion: mapped?.version ?? null,
          pendingSku: isPendingSku,
        });
      }

      // Persistencia idempotente del lote por hash de archivo
      const importedBatch = await importChannelBatch({
        companyId,
        branchId: branch.id,
        source,
        importKey: `email:${branch.id}:${fileHash}`,
        fileName: att.filename,
        fileContent: parsedSheet.csvText,
        rows: batchRows,
        importedBy: actorId,
      });

      let salesIngestSummary = null;
      if (importedBatch.created && resolvedSalesRows.length > 0) {
        salesIngestSummary = await SalesIngestService.ingest({
          companyId,
          branchId: branch.id,
          userId: actorId,
          source: `email:${source}`,
          rows: resolvedSalesRows,
        });
      }

      if (importedBatch.created && pendingSkuCount > 0) {
        const admins = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.companyId, companyId), sql`${users.role} IN ('OWNER', 'ADMIN')`));

        for (const admin of admins) {
          await NotificationQueue.enqueue({
            userId: admin.id,
            title: `Productos nuevos sin mapear (${branch.name})`,
            message: `Llegó "${att.filename}" por correo con ${pendingSkuCount} fila(s) PENDING_SKU. Mapéalas en 1 clic desde Ventas POS.`,
            type: "warning",
            eventType: "stock_alert",
            actionUrl: `/dashboard/inventory/sales-entry`,
            actionLabel: "Mapear SKUs",
            metadata: {
              subtype: "pos_pending_sku",
              batchId: importedBatch.batch.id,
              branchId: branch.id,
              pendingSkuCount,
              dedupeKey: `pos-pending-sku:${importedBatch.batch.id}:${admin.id}`,
            },
          }).catch(() => undefined);
        }
      }

      attachmentResults.push({
        filename: att.filename,
        batchId: importedBatch.batch.id,
        created: importedBatch.created,
        totalRows: built.rows.length,
        resolvedRows: resolvedSalesRows.length,
        pendingSkuCount,
        parseErrorsCount: built.errors.length,
        salesIngestSummary,
      });
    }

    return NextResponse.json({
      success: true,
      branchId: branch.id,
      branchName: branch.name,
      attachments: attachmentResults,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Payload de correo inválido", details: error.issues }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Error al procesar correo entrante POS" },
      { status: 500 },
    );
  }
}
