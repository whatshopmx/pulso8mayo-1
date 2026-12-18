import { NextRequest } from "next/server";
import { branches, configChangeLogs } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { Resend } from "resend";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireRoleAuth, assertFunctionalPermission } from "@/lib/api/with-auth";
import { hasPermission } from "@/lib/permissions";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { z } from "zod";

const inviteSchema = z.object({
    branchId: z.string().trim().uuid().transform((v) => v.toLowerCase()),
    email: z.string().trim().email(),
});

export async function POST(req: NextRequest) {
    try {
        const { user } = await requireRoleAuth(["SUPER_ADMIN", "OWNER", "ADMIN"]);
        const companyId = user.companyId;
        if (!hasPermission(user.role, "branches", "update")) {
            throw ApiError.forbidden("No tienes permiso para emitir invitaciones de gerente.");
        }
        assertFunctionalPermission(
            user,
            "branches",
            "update",
            "Tu perfil funcional no puede emitir invitaciones de gerente.",
        );

        let rawBody: unknown;
        try {
            rawBody = await req.json();
        } catch {
            throw ApiError.badRequest("Cuerpo JSON inválido");
        }
        const { branchId, email } = inviteSchema.parse(rawBody);

        // Lock branch within tenant context, verify active status, persist token & public-only audit
        const issued = await withCompanyContext({ companyId, actorId: user.id }, async (tx) => {
            const [branch] = await tx
                .select({
                    id: branches.id,
                    companyId: branches.companyId,
                    name: branches.name,
                    active: branches.active,
                    managerInviteToken: branches.managerInviteToken,
                })
                .from(branches)
                .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)))
                .for("update");

            if (!branch) {
                throw ApiError.notFound("Sucursal no encontrada.");
            }
            if (branch.active === false) {
                throw ApiError.badRequest("No se puede emitir una invitación para una sucursal inactiva.");
            }

            const tokenGenerated = !branch.managerInviteToken;
            const managerInviteToken = branch.managerInviteToken || crypto.randomUUID();

            if (tokenGenerated) {
                await tx
                    .update(branches)
                    .set({ managerInviteToken })
                    .where(and(eq(branches.id, branch.id), eq(branches.companyId, companyId)));
            }

            // Record ONLY public metadata in audit trail — never store token or recipient PII
            await tx.insert(configChangeLogs).values({
                companyId,
                userId: user.id,
                fieldName: "branches.manager_invite_issued",
                oldValue: {
                    branchId: branch.id,
                    hadInviteToken: !tokenGenerated,
                },
                newValue: {
                    branchId: branch.id,
                    branchName: branch.name,
                    role: "GERENTE",
                    tokenGenerated,
                },
                reason: `Emisión de invitación de gerente para sucursal ${branch.name.slice(0, 120)}`,
                performedAt: sql`clock_timestamp()`,
            });

            return { branchName: branch.name, managerInviteToken };
        });

        // Send email via Resend (never log inviteUrl / managerInviteToken)
        const resend = new Resend(process.env.RESEND_KEY);
        const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
        const inviteUrl = `${baseUrl}/join/${issued.managerInviteToken}?email=${encodeURIComponent(email)}`;

        const emailResult = await resend.emails.send({
            from: "Pulso <onboarding@resend.dev>",
            to: [email],
            subject: `Invitación para ser Gerente en ${issued.branchName}`,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                    <h2>¡Te han invitado a unirte a Pulso!</h2>
                    <p>Has sido invitado como <strong>Gerente</strong> de la sucursal <strong>${issued.branchName}</strong>.</p>
                    <p>Para aceptar la invitación y crear tu cuenta, haz clic en el siguiente enlace:</p>
                    <p style="text-align: center; margin: 30px 0;">
                        <a href="${inviteUrl}"
                           style="background-color: #2563eb; color: white; padding: 12px 24px;
                                  text-decoration: none; border-radius: 6px; display: inline-block;">
                            Aceptar Invitación
                        </a>
                    </p>
                    <p>O copia y pega este enlace en tu navegador:</p>
                    <p style="word-break: break-all; color: #6b7280; font-size: 14px;">${inviteUrl}</p>
                    <hr style="margin-top: 30px; border: none; border-top: 1px solid #e5e7eb;">
                    <p style="color: #6b7280; font-size: 12px;">
                        Si no esperabas esta invitación, puedes ignorar este correo.
                    </p>
                </div>
            `,
        });

        if (emailResult.error) {
            console.error("[Invite Manager] Resend error:", emailResult.error);
            throw new Error(`Failed to send email: ${emailResult.error.message || JSON.stringify(emailResult.error)}`);
        }

        return ApiHandler.success({
            message: "Invitation sent successfully",
            managerInviteToken: issued.managerInviteToken,
        });
    } catch (error) {
        return ApiHandler.error(error);
    }
}
