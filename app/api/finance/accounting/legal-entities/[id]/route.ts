import type { NextRequest } from "next/server";
import { z } from "zod";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import {
  updateLegalEntity,
  updateLegalEntitySchema,
} from "@/lib/services/accounting/legal-entity-service";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await journalPrincipal(req, "update");
    const { id } = await context.params;
    const validId = z.uuid().parse(id);
    const body = updateLegalEntitySchema.parse(await journalJson(req));
    const updated = await updateLegalEntity(ctx, validId, body);
    return journalResponse(updated);
  } catch (error) {
    return journalError(error);
  }
}
