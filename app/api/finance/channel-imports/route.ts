import { NextRequest } from "next/server";
import { z } from "zod";
import { assertFunctionalPermission, withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { hasPermission } from "@/lib/permissions";
import { enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import {
  importChannelBatch,
  listChannelImportBatches,
  voidChannelImportBatch,
} from "@/lib/services/channel-import-service";
import type { ChannelImportSource } from "@/lib/db/schema/channel-integrations";

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("IMPORT"),
    branchId: z.string().uuid(),
    source: z.enum(["pos", "uber", "rappi", "didi", "otros"]),
    importKey: z.string().min(3).max(160),
    fileName: z.string().min(1).max(200),
    fileContent: z.string(),
    rows: z.array(
      z.object({
        rowNumber: z.number().int().min(1),
        externalOrderId: z.string(),
        businessDate: z.string(),
        externalProductCode: z.string(),
        quantity: z.number(),
        grossCents: z.number(),
        commissionCents: z.number().optional(),
        netCents: z.number().optional(),
        resolvedMappingVersion: z.number().int().nullable().optional(),
        pendingSku: z.boolean().optional(),
      }),
    ),
  }),
  z.object({
    action: z.literal("VOID"),
    batchId: z.string().uuid(),
    reason: z.string().min(4).max(500),
  }),
]);

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "financial-summary", "read")) {
    throw ApiError.forbidden("No tienes permisos para consultar importaciones de canal.");
  }
  assertFunctionalPermission(
    auth.user,
    "financial-summary",
    "read",
    "No tienes permisos para consultar importaciones de canal.",
  );
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const source = (searchParams.get("source") || undefined) as ChannelImportSource | undefined;
  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    return ApiHandler.success({ batches: [] });
  }
  const batches = await listChannelImportBatches({
    companyId: auth.tenantId,
    branchId: scope.kind === "BRANCH" ? scope.branchId : undefined,
    source,
  });
  return ApiHandler.success({ batches });
});

export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "financial-summary", "read")) {
    throw ApiError.forbidden("No tienes permisos para operar importaciones de canal.");
  }
  assertFunctionalPermission(
    auth.user,
    "treasury",
    "create",
    "No tienes permisos para operar importaciones de canal.",
  );
  const raw = await req.json().catch(() => null);
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de importación inválidos.", {
      issues: parsed.error.issues,
    });
  }
  const data = parsed.data;
  if (data.action === "VOID") {
    const batch = await voidChannelImportBatch({
      companyId: auth.tenantId,
      batchId: data.batchId,
      actorId: auth.user.id,
      reason: data.reason,
    });
    return ApiHandler.success({ batch });
  }

  const effectiveBranchId = enforceBranchScope(auth.user.role, auth.user.branchId, data.branchId);
  if (effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes importar archivos en tu sucursal.");
  }

  const res = await importChannelBatch({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    source: data.source,
    importKey: data.importKey,
    fileName: data.fileName,
    fileContent: data.fileContent,
    rows: data.rows,
    importedBy: auth.user.id,
  });
  return ApiHandler.success(res);
});
