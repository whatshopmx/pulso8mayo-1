import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import {
    acceptBranchInvite,
    preflightBranchInviteToken,
} from "@/lib/services/branch-invite-acceptance";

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

        // 1. Preflight invite capability (valid, active, unambiguous) before any auth/user mutation
        const { normalizedToken } = await preflightBranchInviteToken(inviteToken);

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

            const result = await acceptBranchInvite({
                inviteToken: normalizedToken,
                subjectUserId: existingUser.id,
                existing: true,
                channel: "WEB_JOIN",
                name: normalizedName || undefined,
                phone: normalizedPhone,
            });

            return ApiHandler.success(result);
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

        // 4. Transactional membership, manager assignment, and audit trail
        const result = await acceptBranchInvite({
            inviteToken: normalizedToken,
            subjectUserId: newUserRes.user.id,
            existing: false,
            channel: "WEB_JOIN",
            phone: normalizedPhone,
        });

        return ApiHandler.success(result);

    } catch (error) {
        return ApiHandler.error(error);
    }
}
