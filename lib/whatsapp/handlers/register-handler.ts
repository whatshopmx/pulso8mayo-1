/**
 * WhatsApp Register Handler
 *
 * Handles the WhatsApp-first employee registration flow:
 * 1. Authenticated WhatsApp webhook delivers sender phone + invite token (UUID)
 * 2. Handler validates invite capability (valid, active, unambiguous)
 * 3. If a single verified phone owner exists: accepts via transactional contract
 * 4. If no user owns the phone: returns web join link without untrusted phone binding
 */

import { db } from "@/lib/db";
import { branches, users, companies, whatsappConversationStates } from "@/lib/db/schema";
import { eq, or } from "drizzle-orm";
import { isApiError } from "@/lib/api/error";
import {
    acceptBranchInvite,
    preflightBranchInviteToken,
} from "@/lib/services/branch-invite-acceptance";

export interface RegisterResult {
    success: boolean;
    message: string;
    branchName?: string;
    companyName?: string;
    role?: string;
    joinUrl?: string;
}

export class RegisterHandler {
    /**
     * Process an invite token received via an authenticated WhatsApp webhook.
     * @param phoneNumber Verified WhatsApp sender phone number from webhook
     * @param inviteToken Invite token (UUID) to validate
     * @param baseUrl Base URL for generating web join links
     */
    async processInviteToken(
        phoneNumber: string,
        inviteToken: string,
        baseUrl: string
    ): Promise<RegisterResult> {
        try {
            const normalizedPhone = typeof phoneNumber === "string" ? phoneNumber.trim() : "";
            if (!normalizedPhone) {
                return {
                    success: false,
                    message: "❌ No pudimos verificar el número remitente de WhatsApp.",
                };
            }

            // 1. Validate invite capability (valid, active, unambiguous) before any user/state write
            const { normalizedToken, companyId, branchId, role } =
                await preflightBranchInviteToken(inviteToken);

            const [branch, company] = await Promise.all([
                db.query.branches.findFirst({
                    where: eq(branches.id, branchId),
                    columns: { name: true },
                }),
                db.query.companies.findFirst({
                    where: eq(companies.id, companyId),
                    columns: { name: true },
                }),
            ]);

            const branchName = branch?.name || "la sucursal";
            const companyName = company?.name || "la empresa";

            // 2. Verify unambiguous phone ownership (fail-closed if multiple accounts share the number)
            const matchedUsers = await db
                .select({ id: users.id })
                .from(users)
                .where(
                    or(
                        eq(users.whatsappPhone, normalizedPhone),
                        eq(users.phone, normalizedPhone),
                    ),
                )
                .limit(2);

            if (matchedUsers.length > 1) {
                return {
                    success: false,
                    message:
                        "❌ Este número aparece en más de una cuenta. Pide a tu administrador resolver el duplicado antes de aceptar la invitación.",
                };
            }

            if (matchedUsers.length === 1) {
                const existingUser = matchedUsers[0];
                const result = await acceptBranchInvite({
                    inviteToken: normalizedToken,
                    subjectUserId: existingUser.id,
                    existing: true,
                    channel: "WHATSAPP_JOIN",
                    phone: normalizedPhone,
                });

                return {
                    success: true,
                    message:
                        `✅ *¡Ya estás vinculado a ${branchName}!*\n\n` +
                        `Tu número ha sido asociado a:\n` +
                        `🏢 ${companyName}\n` +
                        `📍 ${branchName}\n` +
                        `👤 Rol: ${result.role}\n\n` +
                        `Ya puedes usar los comandos de Pulso:\n` +
                        `• *entrada* - Registrar entrada\n` +
                        `• *salida* - Registrar salida\n` +
                        `• *tareas* - Ver tareas pendientes\n\n` +
                        `Escribe *ayuda* para ver todos los comandos.`,
                    branchName,
                    companyName,
                    role: result.role,
                };
            }

            // 3. No verified owner yet: separate web signup from WhatsApp phone binding (no ?phone= in URL, no raw token in state)
            const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
            await db.insert(whatsappConversationStates).values({
                userPhone: normalizedPhone,
                status: "ACTIVE",
                lastMessageAt: new Date(),
                expiresAt,
                context: {
                    type: "REGISTER",
                    branchId,
                    companyId,
                    role,
                },
            });

            const joinUrl = `${baseUrl}/join/${normalizedToken}`;

            return {
                success: true,
                message:
                    `👋 *¡Bienvenido a ${companyName}!*\n\n` +
                    `Has sido invitado a unirte como *${role}* a:\n` +
                    `📍 ${branchName}\n\n` +
                    `Primero crea tu cuenta o inicia sesión aquí:\n` +
                    `${joinUrl}\n\n` +
                    `Después podrás vincular este número desde tu perfil verificado. Este enlace expira en 24 horas.`,
                branchName,
                companyName,
                role,
                joinUrl,
            };
        } catch (error) {
            if (isApiError(error)) {
                return {
                    success: false,
                    message: `❌ ${error.message}`,
                };
            }
            console.error("[RegisterHandler] Error processing invite token:", error);
            return {
                success: false,
                message: "❌ Ocurrió un error al procesar tu invitación. Por favor intenta de nuevo más tarde.",
            };
        }
    }
}

export const registerHandler = new RegisterHandler();
