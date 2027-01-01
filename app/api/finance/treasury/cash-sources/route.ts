import { sql } from "drizzle-orm";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { withCompanyContext } from "@/lib/db/tenant-context";

const uuid = z.string().uuid();
const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link"), accountId: uuid, entityId: uuid }).strict(),
  z.object({ action: z.literal("disable"), sourceId: uuid }).strict(),
  z.object({ action: z.literal("open"), sourceId:uuid, countedCents:z.number().int().safe().nonnegative(),
    evidence:z.string().trim().min(4).max(160) }).strict(),
]);

async function handle(req: NextRequest, write: boolean) {
  try {
    if (process.env.NEXT_PUBLIC_TREASURY_CASH_CONFIG !== "1") throw ApiError.notFound("Función deshabilitada");
    const branchId = uuid.parse(req.nextUrl.searchParams.get("branchId"));
    const { ctx } = await requirePermissionApi("accounting", write ? "update" : "read", {
      classification: "FINANCIAL", targetBranchId: branchId, audit: {action: write ? "UPDATE" : "READ", req},
    });
    const companyId = ctx.userCompanyId;
    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, branchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== branchId))
      throw ApiError.forbidden("Sucursal no autorizada");
    await assertBranchOfCompany(companyId, branchId);
    const actorId = ctx.userId;
    const canManage = ["ADMIN","OWNER","SUPER_ADMIN"].includes(ctx.userRole);
    if (write && !canManage) throw ApiError.forbidden("No puedes modificar las cuentas de caja");
    const action = write ? change.parse(await req.json()) : null;
    const data = await withCompanyContext({companyId, branchId, actorId}, async tx => {
      if (action?.action === "link") {
        const result = await tx.execute(sql`INSERT INTO treasury_cash_sources
          (company_id,branch_id,legal_entity_id,account_id,created_by)
          VALUES (${companyId},${branchId},${action.entityId},${action.accountId},${actorId})
          ON CONFLICT DO NOTHING RETURNING id`);
        if (!result.rows.length) throw ApiError.conflict("La sucursal ya tiene una caja vinculada.");
      } else if (action?.action === "open") {
        if (process.env.ACCOUNTING_POSTING_ENABLED !== "1") throw ApiError.conflict("La publicación contable está desactivada.");
        await tx.execute(sql`INSERT INTO treasury_cash_openings
          (company_id,branch_id,source_id,counted_cents,evidence,counted_by)
          VALUES (${companyId},${branchId},${action.sourceId},${action.countedCents},${action.evidence},${actorId})
          ON CONFLICT DO NOTHING`);
        const existing = await tx.execute(sql`SELECT 1 FROM treasury_cash_openings WHERE source_id=${action.sourceId}
          AND counted_cents=${action.countedCents} AND evidence=${action.evidence} AND counted_by=${actorId}`);
        if (!existing.rows.length) throw ApiError.conflict("Ya existe una apertura distinta para esta caja.");
      } else if (action?.action === "disable") {
        const result = await tx.execute(sql`UPDATE treasury_cash_sources SET disabled_by=${actorId}
          WHERE id=${action.sourceId} AND company_id=${companyId} AND branch_id=${branchId}
          AND disabled_at IS NULL RETURNING id`);
        if (!result.rows.length) throw ApiError.conflict("La caja cambió. Actualiza la página.");
      }

      const active = await tx.execute(sql`SELECT s.id, a.code, a.name, le.razon_social AS entity,
        tec_cash_eligible(s.company_id,s.branch_id,s.legal_entity_id,s.account_id) AS eligible,
        o.counted_at AS "countedAt", ledger.balance::text AS balance,
        funds.reserved::text AS reserved, funds.available::text AS available,
        ledger.ambiguous OR ledger.retroactive OR o.entry_count IS DISTINCT FROM ledger.entries AND o.source_id IS NOT NULL AS blocked
        FROM treasury_cash_sources s JOIN accounting_accounts a ON a.id=s.account_id AND a.company_id=s.company_id
        JOIN legal_entities le ON le.company_id=s.company_id AND le.id=s.legal_entity_id
        LEFT JOIN treasury_cash_openings o ON o.source_id=s.id
        CROSS JOIN LATERAL tec_cash_ledger(s.id) ledger
        LEFT JOIN LATERAL tec_available(s.id) funds ON true
        WHERE s.company_id=${companyId} AND s.branch_id=${branchId} AND s.disabled_at IS NULL`);
      const options = !active.rows.length && canManage ? (await tx.execute(sql`
        SELECT a.id, a.code, a.name, le.id AS "entityId", le.razon_social AS entity
        FROM accounting_accounts a JOIN legal_entities le ON le.company_id=a.company_id
        WHERE a.company_id=${companyId} AND tec_cash_eligible(a.company_id,${branchId},le.id,a.id)
        ORDER BY a.code`)).rows : [];
      return {drafts:process.env.TREASURY_CASH_DRAFTS==="1",active: active.rows[0] ?? null, options, canManage, posting: process.env.ACCOUNTING_POSTING_ENABLED === "1"};
    });
    return ApiHandler.success(data);
  } catch (error) {
    if ((error as {cause?:{code?:string}})?.cause?.code === "23514")
      return ApiHandler.error(ApiError.conflict("Verifica el conteo, la sucursal y la vigencia de la cuenta."));
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return ApiHandler.error(ApiError.badRequest("Revisa la sucursal y la cuenta seleccionadas."));
    return ApiHandler.error(error);
  }
}

export const GET = (req: NextRequest) => handle(req, false);
export const POST = (req: NextRequest) => handle(req, true);
