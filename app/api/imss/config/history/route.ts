import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { branches, configChangeLogs, users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { branchAuditKey } from "@/lib/company/branch-audit-contract";
import { imssConfigAccess, imssError } from "@/lib/services/compliance/imss-http";

/** Preserve historical scalar text; capture validation must not rewrite history. */
function registration(payload: unknown, field: string) {
    const value = payload && typeof payload === "object" && !Array.isArray(payload) && Object.hasOwn(payload, field)
        ? (payload as Record<string, unknown>)[field] : undefined;
    return value === null || typeof value === "string"
        ? { recorded: true, value }
        : { recorded: false, value: null };
}

export async function GET(request: NextRequest) {
    try {
        const access = await imssConfigAccess();
        // Same authority as administrative branch history, including persisted profiles.
        if (!access.canConfigure) throw ApiError.forbidden("No tienes permiso para consultar este historial");
        const query = request.nextUrl.searchParams;
        const branchId = z.string().uuid().transform(value => value.toLowerCase()).parse(query.get("branchId"));
        const limit = z.coerce.number().int().min(1).max(100).default(50).parse(query.get("limit") ?? undefined);
        const data = await withCompanyContext({ companyId: access.companyId, actorId: access.actorId }, async tx => {
            const [branch] = await tx.select({ id: branches.id, name: branches.name }).from(branches)
                .where(and(eq(branches.id, branchId), eq(branches.companyId, access.companyId))).limit(1);
            if (!branch) throw ApiError.notFound("Sucursal no encontrada");

            const legacyName = "branches.imssRegistroPatronal";
            const oldSubject = sql`${configChangeLogs.oldValue}->>'branchId'`;
            const newSubject = sql`${configChangeLogs.newValue}->>'branchId'`;
            const relevant = or(
                and(eq(configChangeLogs.fieldName, legacyName),
                    sql`coalesce(${newSubject}, ${oldSubject}) = ${branchId}`,
                    sql`(${oldSubject} IS NULL OR ${oldSubject} = ${branchId})`),
                and(inArray(configChangeLogs.fieldName, ["CREATE", "UPDATE", "DEACTIVATE"].map(action =>
                    branchAuditKey(branchId, action as "CREATE" | "UPDATE" | "DEACTIVATE"))),
                    sql`(${configChangeLogs.oldValue}->'imssRegistroPatronal') IS DISTINCT FROM (${configChangeLogs.newValue}->'imssRegistroPatronal')`),
            );
            const rows = await tx.select({ id: configChangeLogs.id, fieldName: configChangeLogs.fieldName,
                oldValue: configChangeLogs.oldValue, newValue: configChangeLogs.newValue,
                userId: configChangeLogs.userId, userName: users.name, reason: configChangeLogs.reason,
                performedAt: configChangeLogs.performedAt,
            }).from(configChangeLogs)
                .leftJoin(users, and(eq(users.id, configChangeLogs.userId), eq(users.companyId, access.companyId)))
                .where(and(eq(configChangeLogs.companyId, access.companyId), relevant))
                .orderBy(desc(configChangeLogs.performedAt), desc(configChangeLogs.id)).limit(limit + 1);

            const entries = rows.slice(0, limit).map(row => {
                const legacy = row.fieldName === legacyName;
                const field = legacy ? "registroPatronal" : "imssRegistroPatronal";
                return { id: row.id, source: legacy ? "IMSS" : "BRANCHES", userId: row.userId,
                    userName: row.userName, reason: row.reason, performedAt: row.performedAt,
                    before: registration(row.oldValue, field), after: registration(row.newValue, field) };
            });
            return { branch, entries, truncated: rows.length > limit };
        });
        return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return imssError(error); }
}
