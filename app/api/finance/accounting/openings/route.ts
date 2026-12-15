import type { NextRequest } from "next/server";
import { z } from "zod";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import { createOpening, getOpening } from "@/lib/services/accounting/opening-service";

/** FC-08 — balanced opening of the ledger. Single per legal entity and immutable. */
export async function GET(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "read");
    const rawEntity = req.nextUrl.searchParams.get("legalEntityId");
    const legalEntityId = rawEntity ? z.uuid().parse(rawEntity) : null;
    return journalResponse(await getOpening(ctx, legalEntityId));
  } catch (error) { return journalError(error); }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "publish");
    return journalResponse(await createOpening(ctx, await journalJson(req)), 201);
  } catch (error) { return journalError(error); }
}
