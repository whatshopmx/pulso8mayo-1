import type { NextRequest } from "next/server";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import {
  createLegalEntity,
  createLegalEntitySchema,
  listLegalEntities,
} from "@/lib/services/accounting/legal-entity-service";

export async function GET(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "read");
    const data = await listLegalEntities(ctx);
    return journalResponse(data);
  } catch (error) {
    return journalError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "create");
    const body = createLegalEntitySchema.parse(await journalJson(req));
    const created = await createLegalEntity(ctx, body);
    return journalResponse(created, 201);
  } catch (error) {
    return journalError(error);
  }
}
