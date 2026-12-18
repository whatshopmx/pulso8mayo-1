import { db } from "@/lib/db";
import { companies, branches, users, tenantOperatingConfig, configChangeLogs } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { CreateCompanyInput, UpdateCompanyInput } from "@/lib/validations/company";
import { ApiError } from "@/lib/api/error";
import { HolidayCatalogService } from "./holiday-catalog";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";

export class CompanyService {
    static async bootstrapCompany(input: {
        company: CreateCompanyInput;
        ownerUserId: string;
        initialBranch?: {
            name: string;
            address?: string;
            timezone?: string;
        };
    }) {
        const ownerUserId = input.ownerUserId?.trim();
        if (!ownerUserId) {
            throw ApiError.badRequest("Falta el usuario propietario para el alta inicial.");
        }

        const result = await db.transaction(async (tx) => {
            // Serialize concurrent onboarding/company-creation attempts for the same user.
            const [owner] = await tx
                .select({ id: users.id, companyId: users.companyId })
                .from(users)
                .where(eq(users.id, ownerUserId))
                .for("update");

            if (!owner) {
                throw ApiError.notFound("Usuario no encontrado.");
            }
            if (owner.companyId !== null) {
                throw ApiError.conflict(
                    "Tu cuenta ya pertenece a una empresa. No puedes ejecutar el alta inicial nuevamente."
                );
            }

            const [company] = await tx
                .insert(companies)
                .values({
                    name: input.company.name,
                    taxId: input.company.taxId,
                    plan: input.company.plan,
                })
                .returning();

            await tx
                .insert(tenantOperatingConfig)
                .values({ companyId: company.id })
                .onConflictDoNothing();

            let branch: typeof branches.$inferSelect | null = null;
            if (input.initialBranch) {
                const [createdBranch] = await tx
                    .insert(branches)
                    .values({
                        name: input.initialBranch.name,
                        companyId: company.id,
                        address: input.initialBranch.address || "",
                        timezone: input.initialBranch.timezone || "America/Mexico_City",
                        active: true,
                    })
                    .returning();
                branch = createdBranch;
            }

            await tx
                .update(users)
                .set({
                    companyId: company.id,
                    branchId: branch?.id ?? null,
                    role: "ADMIN",
                    updatedAt: new Date(),
                })
                .where(eq(users.id, ownerUserId));

            return { company, branch };
        });

        // Best-effort non-critical catalog seed outside the bootstrap transaction.
        const currentYear = new Date().getFullYear();
        await HolidayCatalogService.seedHolidaysForCompany(result.company.id, currentYear).catch(() => {});
        await HolidayCatalogService.seedHolidaysForCompany(result.company.id, currentYear + 1).catch(() => {});

        return result;
    }

    static async createCompany(data: CreateCompanyInput, ownerUserId?: string) {
        if (ownerUserId) {
            const { company } = await this.bootstrapCompany({
                company: data,
                ownerUserId,
            });
            return company;
        }

        const company = await db.transaction(async (tx) => {
            const [created] = await tx
                .insert(companies)
                .values({
                    name: data.name,
                    taxId: data.taxId,
                    plan: data.plan,
                })
                .returning();

            await tx
                .insert(tenantOperatingConfig)
                .values({ companyId: created.id })
                .onConflictDoNothing();

            return created;
        });

        const currentYear = new Date().getFullYear();
        await HolidayCatalogService.seedHolidaysForCompany(company.id, currentYear).catch(() => {});
        await HolidayCatalogService.seedHolidaysForCompany(company.id, currentYear + 1).catch(() => {});

        return company;
    }

    static async getCompany(id: string) {
        const company = await db.query.companies.findFirst({
            where: eq(companies.id, id)
        });
        if (!company) throw ApiError.notFound("Company not found");
        return company;
    }

    static async updateCompany(id: string, data: UpdateCompanyInput) {
        const updated = await db.update(companies).set({
            ...data,
            updatedAt: new Date()
        }).where(eq(companies.id, id)).returning();

        return updated[0];
    }

    /** Administrative profile edit; the caller supplies the authenticated company and actor. */
    static async updateProfileWithAudit(
        companyId: string,
        data: Pick<UpdateCompanyInput, "name" | "taxId">,
        audit: { actorId: string; reason: string },
    ) {
        const reason = configChangeReasonSchema.parse(audit.reason);
        if (!audit.actorId?.trim()) throw ApiError.badRequest("Falta el autor del cambio.");
        return db.transaction(async tx => {
            const [previous] = await tx.select().from(companies)
                .where(eq(companies.id, companyId)).for("update");
            if (!previous) throw ApiError.notFound("Company not found");
            const changes = (["name", "taxId"] as const).filter(field =>
                data[field] !== undefined && data[field] !== previous[field]);
            if (!changes.length) return previous;
            const patch = Object.fromEntries(changes.map(field => [field, data[field]]));
            const [updated] = await tx.update(companies).set({ ...patch, updatedAt: new Date() })
                .where(eq(companies.id, companyId)).returning();
            await tx.insert(configChangeLogs).values(changes.map(field => ({
                companyId, userId: audit.actorId, fieldName: `company.${field}`,
                oldValue: previous[field], newValue: data[field], reason,
                performedAt: sql`clock_timestamp()`,
            })));
            return updated;
        });
    }
}
