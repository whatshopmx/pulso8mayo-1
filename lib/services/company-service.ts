import { db } from "@/lib/db";
import { companies, branches, users, tenantOperatingConfig, configChangeLogs } from "@/lib/db/schema";
import { eq, desc, sql } from "drizzle-orm";
import { CreateCompanyInput, UpdateCompanyInput } from "@/lib/validations/company";
import { ApiError } from "@/lib/api/error";
import { HolidayCatalogService } from "./holiday-catalog";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";

export class CompanyService {
    static async createCompany(data: CreateCompanyInput, ownerUserId?: string) {
        // 1. Create Company
        const newCompany = await db.insert(companies).values({
            name: data.name,
            taxId: data.taxId,
            plan: data.plan
        }).returning();

        const company = newCompany[0];

        // 2. Create the operating-model config with Case-A defaults (T41).
        //    The 7 dimensions can be reconfigured later from settings;
        //    getTenantOperatingConfig() also lazily falls back to these
        //    defaults for companies created before this hook existed.
        await db.insert(tenantOperatingConfig).values({
            companyId: company.id,
        }).onConflictDoNothing();

        // 3. Auto-poblar días festivos oficiales de la LFT (Art. 74) para el año en curso y siguiente
        const currentYear = new Date().getFullYear();
        await HolidayCatalogService.seedHolidaysForCompany(company.id, currentYear).catch(() => {});
        await HolidayCatalogService.seedHolidaysForCompany(company.id, currentYear + 1).catch(() => {});

        // 4. If an owner is provided, assign them to this company and set as ADMIN/SUPER_ADMIN
        if (ownerUserId) {
            await db.update(users).set({
                companyId: company.id,
                role: 'ADMIN'
            }).where(eq(users.id, ownerUserId));
        }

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
