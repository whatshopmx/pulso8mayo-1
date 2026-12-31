import { timingSafeEqual } from "node:crypto";

export const INTERNAL_CRON_SECRET_HEADER = "x-internal-cron-secret";
export const INTERNAL_CRON_COMPANY_HEADER = "x-internal-company-id";

export function getInternalCronSecret(): string | null {
  const secret = (process.env.CRON_SECRET || process.env.INNGEST_SIGNING_KEY || "").trim();
  return secret.length > 0 ? secret : null;
}

export function buildInternalCronHeaders(companyId: string): Record<string, string> {
  const secret = getInternalCronSecret();
  if (!secret || !companyId.trim()) {
    return {};
  }
  return {
    [INTERNAL_CRON_SECRET_HEADER]: secret,
    [INTERNAL_CRON_COMPANY_HEADER]: companyId.trim(),
  };
}

/**
 * Valida llamadas servidor-a-servidor emitidas por crons de Inngest con
 * comparación en tiempo constante (`timingSafeEqual`). Fail-closed si no hay
 * secreto configurado o falta `x-internal-company-id`.
 */
export function verifyInternalCronRequest(
  headers: Headers,
): { ok: true; companyId: string } | { ok: false } {
  const expected = getInternalCronSecret();
  if (!expected) return { ok: false };

  const provided = headers.get(INTERNAL_CRON_SECRET_HEADER)?.trim() || "";
  const companyId = headers.get(INTERNAL_CRON_COMPANY_HEADER)?.trim() || "";
  if (!provided || !companyId) return { ok: false };

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) return { ok: false };

  if (!timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false };
  }

  return { ok: true, companyId };
}
