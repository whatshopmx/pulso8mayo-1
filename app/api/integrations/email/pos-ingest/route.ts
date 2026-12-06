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

const inboundEmailSchema = z.object({
  to: z.string().trim().min(3),
  from: z.string().trim().min(3),
  subject: z.string().optional(),
  businessDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  source: z.enum(["pos", "uber", "rappi", "didi", "otros"]).default("pos"),
  branchCode: z.string().trim().min(1).optional(),
  attachments: z.array(attachmentSchema).min(1),
});

/** Extrae el código de sucursal de un alias tipo `cortes+CDMX01@ingest.pulso.mx`. */
export function extractBranchCodeFromRecipient(toAddress: string): string | null {
  const emailMatch = /([a-zA-Z0-9._%+-]+)@/.exec(toAddress);
  const localPart = emailMatch ? emailMatch[1] : toAddress;
  const plusIdx = localPart.indexOf("+");
  if (plusIdx < 0) return null;
  const tag = localPart.slice(plusIdx + 1).trim();
  return tag.length > 0 ? tag : null;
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
    const branchCode = payload.branchCode ?? extractBranchCodeFromRecipient(payload.to);
    if (!branchCode) {
      return NextResponse.json(
        { error: "No se identificó el código de sucursal en el destinatario (usa cortes+<codigo>@...)." },
        { status: 400 },
      );
    }

    const [branch] = await db
      .select({
        id: branches.id,
        companyId: branches.companyId,
        name: branches.name,
        code: branches.code,
        managerId: branches.managerId,
      })
      .from(branches)
      .where(ilike(branches.code, branchCode))
      .limit(1);

    if (!branch || !branch.companyId) {
      return NextResponse.json(
        { error: `Sucursal no encontrada para el código "${branchCode}".` },
        { status: 404 },
      );
    }

    const companyId = branch.companyId;
    const defaultDay = payload.businessDate ?? new Date().toISOString().slice(0, 10);
    const source: ChannelImportSource = payload.source;

    // Resolver actor corporativo para auditoría (remitente si es usuario de la empresa, o gerente/admin)
    const senderEmailMatch = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/.exec(payload.from);
    const senderEmail = senderEmailMatch ? senderEmailMatch[1].toLowerCase() : payload.from.toLowerCase();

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
