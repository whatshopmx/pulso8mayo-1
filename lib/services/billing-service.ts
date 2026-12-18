import { db } from "@/lib/db";
import { companies, configChangeLogs } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { ApiError } from "@/lib/api/error";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";

export const PLANS = {
    FREE: {
        id: 'FREE',
        name: 'Free Starter',
        price: 0,
        limits: {
            branches: 1,
            users: 5,
            storage: 1 // GB
        },
        features: ['Basic Workflows', 'Email Support']
    },
    BASIC: {
        id: 'BASIC',
        name: 'Basic',
        price: 2900, // Cents
        limits: {
            branches: 3,
            users: 10,
            storage: 5
        },
        features: ['Advanced Workflows', 'Priority Support', 'WhatsApp Integration (Basic)']
    },
    PRO: {
        id: 'PRO',
        name: 'Pro',
        price: 7900,
        limits: {
            branches: 10,
            users: 1000, // Unlimited effectively
            storage: 50
        },
        features: ['AI Verification', 'API Access', 'Custom Reports', 'WhatsApp Automation']
    },
    ENTERPRISE: {
        id: 'ENTERPRISE',
        name: 'Enterprise',
        price: 0, // Contact Sales
        limits: {
            branches: 1000,
            users: 10000,
            storage: 1000
        },
        features: ['SLA', 'Dedicated Manager', 'Custom Integrations']
    }
};

export type PlanId = keyof typeof PLANS;

export class BillingService {

    /**
     * Get current plan and usage for a company
     */
    static async getCompanyPlan(companyId: string) {
        const company = await db.query.companies.findFirst({
            where: eq(companies.id, companyId)
        });

        if (!company) throw new Error("Company not found");

        const planId = (company.plan as PlanId) || 'FREE';
        const planDetails = PLANS[planId];

        return {
            ...planDetails,
            status: company.billingStatus,
            trialEndsAt: null, // Implement trial logic later if needed
            stripeCustomerId: company.stripeCustomerId
        };
    }

    /**
     * Subscribe to a new plan (Simulated — no real payment provider or AUD-02 accounting movement).
     */
    static async subscribe(
        companyId: string,
        planId: PlanId,
        author?: { actorId: string; reason?: string }
    ) {
        if (!PLANS[planId]) throw ApiError.badRequest("Invalid plan ID");

        const reason = author?.reason
            ? configChangeReasonSchema.parse(author.reason)
            : `Cambio de suscripción simulada a plan ${PLANS[planId].name}`;

        const result = await withCompanyContext({ companyId, actorId: author?.actorId }, async (tx) => {
            const [company] = await tx
                .select({
                    id: companies.id,
                    plan: companies.plan,
                    billingStatus: companies.billingStatus,
                })
                .from(companies)
                .where(eq(companies.id, companyId))
                .for("update");

            if (!company) {
                throw ApiError.notFound("Company not found");
            }

            if (company.plan === planId && company.billingStatus === "ACTIVE") {
                return { changed: false };
            }

            await tx
                .update(companies)
                .set({
                    plan: planId,
                    billingStatus: "ACTIVE",
                    updatedAt: new Date(),
                })
                .where(eq(companies.id, companyId));

            if (author?.actorId) {
                await tx.insert(configChangeLogs).values({
                    companyId,
                    userId: author.actorId,
                    fieldName: "company.subscription_plan",
                    oldValue: {
                        plan: company.plan ?? null,
                        billingStatus: company.billingStatus ?? null,
                    },
                    newValue: {
                        plan: planId,
                        billingStatus: "ACTIVE",
                        simulated: true,
                    },
                    reason,
                    performedAt: sql`clock_timestamp()`,
                });
            }

            return { changed: true };
        });

        return {
            success: true,
            simulated: true,
            changed: result.changed,
            planId,
            message: `Subscribed to ${PLANS[planId].name}`,
        };
    }

    /**
     * Generates a link to the customer portal (Mock)
     */
    static async generatePortalLink(_companyId: string) {
        void _companyId;
        // Mock URL
        return "https://billing.stripe.com/p/login/test";
    }

    /**
     * Check if company has reached a limit
     */
    static async checkLimit(companyId: string, limitType: keyof typeof PLANS['FREE']['limits'], currentUsage: number): Promise<boolean> {
        const { limits } = await this.getCompanyPlan(companyId);
        const limit = limits[limitType];

        if (limit === undefined) return true; // No limit defined
        return currentUsage < limit;
    }
}
