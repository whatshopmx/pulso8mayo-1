import type { NextRequest } from "next/server";
import { z } from "zod";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import {
  createFixedAsset,
  createFixedAssetSchema,
  listFixedAssets,
} from "@/lib/services/accounting/depreciation-service";

export async function GET(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "read");
    const branchId = req.nextUrl.searchParams.get("branchId") || null;
    const validBranch = branchId ? z.uuid().parse(branchId) : null;
    const items = await listFixedAssets(ctx, validBranch);
    return journalResponse({ items });
  } catch (error) {
    return journalError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "create");
    const body = createFixedAssetSchema.parse(await journalJson(req));
    const created = await createFixedAsset(ctx, body);
    return journalResponse(created, 201);
  } catch (error) {
    return journalError(error);
  }
}
