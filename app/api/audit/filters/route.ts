import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { users, branches } from "@/lib/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

const AUDIT_READ_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
    "READONLY",
]);

export async function GET() {
    try {
        const session = await auth.api.getSession({
            headers: await headers()
        });

        if (!session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const actorRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
        const actorBranchId = (session.user as { branchId?: string | null }).branchId ?? null;

        if (!AUDIT_READ_ROLES.has(actorRole)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const scope = resolveBranchScope(actorRole, actorBranchId, null);
        if (scope.kind === "NONE") {
            return NextResponse.json({ success: true, users: [], branches: [] });
        }

        const userConditions = [
            eq(users.companyId, session.user.companyId),
            isNull(users.deletedAt),
        ];
        const branchConditions = [eq(branches.companyId, session.user.companyId)];

        if (scope.kind === "BRANCH") {
            userConditions.push(eq(users.branchId, scope.branchId));
            branchConditions.push(eq(branches.id, scope.branchId));
        }

        // Fetch users
        const usersList = await db.select({
            id: users.id,
            name: users.name,
        })
            .from(users)
            .where(and(...userConditions));

        // Fetch branches
        const branchesList = await db.select({
            id: branches.id,
            name: branches.name,
        })
            .from(branches)
            .where(and(...branchConditions));

        return NextResponse.json({
            success: true,
            users: usersList,
            branches: branchesList,
        });
    } catch (error) {
        console.error("Failed to fetch audit filter options:", error);
        return NextResponse.json(
            { error: "Failed to fetch audit filter options" },
            { status: 500 }
        );
    }
}
