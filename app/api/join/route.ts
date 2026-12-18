import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users, branches } from "@/lib/db/schema";
import { eq, or, sql } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";

export async function POST(req: NextRequest) {
    try {
        let rawBody: unknown;
        try {
            rawBody = await req.json();
        } catch {
            throw ApiError.badRequest("Invalid request body");
        }
        if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
            throw ApiError.badRequest("Invalid request body");
        }

        const { name, email, password, inviteToken, phone } = rawBody as Record<string, unknown>;

        if (!inviteToken || typeof inviteToken !== "string") {
            throw ApiError.badRequest("Invalid or missing invite token");
        }

        const normalizedToken = inviteToken.trim();

        // Validate UUID format without echoing invitation material
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!uuidRegex.test(normalizedToken)) {
            throw ApiError.badRequest("Invalid invite token format");
        }

        // 1. Validate Token - check both employee and manager invite tokens
        const branchesFound = await db.query.branches.findMany({
            where: or(
                eq(branches.inviteToken, normalizedToken),
                eq(branches.managerInviteToken, normalizedToken)
            )
        });

        if (branchesFound.length === 0) throw ApiError.badRequest("Invalid invite link");

        const branch = branchesFound[0];

        // Determine role based on which token matched
        const isManagerInvite = branch.managerInviteToken === normalizedToken;
        const role = isManagerInvite ? "GERENTE" : "EMPLEADO";

        const session = await auth.api.getSession({ headers: req.headers });
        const sessionUserId = session?.user?.id ?? null;

        const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
        const normalizedName = typeof name === "string" ? name.trim() : "";
        const normalizedPhone = typeof phone === "string" && phone.trim() ? phone.trim() : undefined;

        // 2. Check if user already exists
        let existingUser = null;
        if (normalizedEmail) {
            existingUser = await db.query.users.findFirst({
                where: sql`lower(${users.email}) = ${normalizedEmail}`
            });
        } else if (sessionUserId) {
            existingUser = await db.query.users.findFirst({
                where: eq(users.id, sessionUserId)
            });
        } else {
            throw ApiError.badRequest("Email is required");
        }

        if (existingUser) {
            if (!sessionUserId) {
                throw ApiError.unauthorized(
                    "Debes iniciar sesión con tu cuenta existente para aceptar esta invitación"
                );
            }
            if (sessionUserId !== existingUser.id) {
                throw ApiError.forbidden(
                    "La sesión activa no corresponde a la cuenta indicada"
                );
            }

            // User exists and session matches persisted subject; preserve emailVerified
            const updateData: Record<string, unknown> = {
                companyId: branch.companyId,
                branchId: branch.id,
                role: role,
                name: normalizedName || existingUser.name,
            };
            if (normalizedPhone) {
                updateData.whatsappPhone = normalizedPhone;
            }

            await db.update(users).set(updateData).where(eq(users.id, existingUser.id));

            // Only update branch managerId if this is a manager invite
            if (isManagerInvite) {
                await db.update(branches).set({
                    managerId: existingUser.id
                }).where(eq(branches.id, branch.id));
            }

            return ApiHandler.success({ userId: existingUser.id, existing: true, role });
        }

        if (sessionUserId) {
            throw ApiError.forbidden(
                "Cierra la sesión activa antes de registrar una cuenta diferente"
            );
        }

        if (!normalizedEmail) {
            throw ApiError.badRequest("Email is required");
        }
        if (typeof password !== "string" || !password) {
            throw ApiError.badRequest("Password is required");
        }

        // 3. Create new user via Auth (emailVerified stays under Auth provider)
        const newUserRes = await auth.api.signUpEmail({
            body: {
                email: normalizedEmail,
                password,
                name: normalizedName
            },
            asResponse: false
        });

        if (!newUserRes?.user) throw new Error("Failed to create user");

        // 4. Update User with Role and Branch without altering emailVerified
        const newUserUpdateData: Record<string, unknown> = {
            companyId: branch.companyId,
            branchId: branch.id,
            role: role,
        };
        if (normalizedPhone) {
            newUserUpdateData.whatsappPhone = normalizedPhone;
        }
        await db.update(users).set(newUserUpdateData).where(eq(users.id, newUserRes.user.id));

        // Only update branch managerId if this is a manager invite
        if (isManagerInvite) {
            await db.update(branches).set({
                managerId: newUserRes.user.id
            }).where(eq(branches.id, branch.id));
        }

        return ApiHandler.success({ userId: newUserRes.user.id, existing: false, role });

    } catch (error) {
        return ApiHandler.error(error);
    }
}
