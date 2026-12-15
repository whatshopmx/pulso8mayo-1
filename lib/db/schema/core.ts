import { pgTable, pgPolicy, text, timestamp, boolean, uuid, jsonb, unique, uniqueIndex, index, foreignKey, integer, pgEnum, numeric, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./auth";

/**
 * Pilar 4 — Aislamiento sucursales propias vs franquiciadas.
 *OWNED = sucursal operada por el grupo; FRANCHISE = operada por un franquiciatario.
 * See docs/pulso-executive-os-security.md §8. Without this, a franchise manager
 * with `users: ['read']` can read employees of any branch in the company.
 */
export const branchOwnershipEnum = pgEnum("branch_ownership", ['OWNED', 'FRANCHISE']);

/** QSR-INV-09 (Task 15): distingue sucursales de venta de centros de producción/abasto (CEDIS). */
export type BranchType = "STORE" | "CEDIS" | "DARK_KITCHEN";

export function isStoreBranch(branch: { branchType?: string | null }): boolean {
  return (branch.branchType ?? "STORE") !== "CEDIS";
}

// Companies table - Core entity for multi-tenant architecture
export const companies = pgTable("companies", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  name: text("name").notNull(),
  taxId: text("tax_id"),
  plan: text("plan").default('FREE'),
  billingStatus: text("billing_status").default('ACTIVE'),
  stripeCustomerId: text("stripe_customer_id"),
  blindStockCount: boolean("blind_stock_count").default(false),
  // Task 3 (plan-loteprod-gaps §8.1): tope mensual de mermas STAFF/COURTESY en
  // centavos, a nivel empresa. Null = sin tope: cualquier GERENTE aprueba.
  courtesyWasteMonthlyCapCents: integer("courtesy_waste_monthly_cap_cents"),
  costingMethod: text("costing_method").default('LAST_PRICE'), // 'LAST_PRICE' | 'AVERAGE_COST'
  taxRate: integer("tax_rate").default(16), // IVA percentage default 16%
  /**
   * Prima de riesgo de trabajo (plan-imss, decisión 4): se captura como DATO DE
   * REGISTRO y no alimenta ningún cálculo. Las cuotas obrero-patronales (SBC,
   * topes UMA, ramas de seguro, SIPARE) están fuera del alcance de este módulo.
   */
  imssPrimaRiesgoTrabajo: numeric("imss_prima_riesgo_trabajo", { precision: 5, scale: 4 }),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/**
 * Fase 4.1 — Entidades legales (razones sociales / RFCs) de un grupo.
 * Permite operar varias S.A. / CEDIS / personas morales bajo una sola marca (`company_id`)
 * manteniendo aislamiento fiscal estricto por RFC y vista consolidada de grupo.
 */
export const legalEntities = pgTable("legal_entities", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  /** RFC mexicano normalizado en mayúsculas (nullable en entidad default inicial hasta captura fiscal). */
  rfc: text("rfc"),
  razonSocial: text("razon_social").notNull(),
  /** Clave de régimen fiscal SAT de 3 dígitos (ej. 601, 612, 626). */
  regimenFiscal: text("regimen_fiscal"),
  /** Código postal fiscal (5 dígitos). */
  postalCode: text("postal_code"),
  isDefault: boolean("is_default").default(false).notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("legal_entities_company_id_unique").on(table.companyId, table.id),
  uniqueIndex("legal_entities_company_rfc_unique")
    .on(table.companyId, table.rfc)
    .where(sql`${table.rfc} IS NOT NULL`),
  uniqueIndex("legal_entities_company_default_unique")
    .on(table.companyId)
    .where(sql`${table.isDefault} = true`),
  index("legal_entities_company_idx").on(table.companyId, table.active),
  check("legal_entities_rfc_check", sql`${table.rfc} IS NULL OR (${table.rfc} = upper(btrim(${table.rfc})) AND ${table.rfc} ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$')`),
  check("legal_entities_razon_social_check", sql`${table.razonSocial} = btrim(${table.razonSocial}) AND length(${table.razonSocial}) BETWEEN 1 AND 200`),
  check("legal_entities_regimen_fiscal_check", sql`${table.regimenFiscal} IS NULL OR ${table.regimenFiscal} ~ '^[0-9]{3}$'`),
  check("legal_entities_postal_code_check", sql`${table.postalCode} IS NULL OR ${table.postalCode} ~ '^[0-9]{5}$'`),
  pgPolicy("legal_entities_tenant", {
    for: "all",
    to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
  }),
]).enableRLS();

// Branches table - Locations within a company
export const branches = pgTable("branches", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id"),
  /** Fase 4.1 — razón social (RFC) a la que pertenece esta sucursal o CEDIS. */
  legalEntityId: uuid("legal_entity_id"),
  name: text("name").notNull(),
  // Código corto de sucursal para folios documentales (OC-CDMX01-2026-0045).
  // Catálogo maestro (finzasordenes.md §2): único por empresa, configurable por el admin.
  code: text("code"),
  address: text("address"),
  timezone: text("timezone").default('America/Mexico_City'),
  operatingHours: jsonb("operating_hours"),
  location: jsonb("location"),
  managerId: text("manager_id"),
  inviteToken: uuid("invite_token").default(sql`gen_random_uuid()`),
  managerInviteToken: uuid("manager_invite_token").default(sql`gen_random_uuid()`),
  active: boolean("active").default(true),
  costingMethod: text("costing_method"), // 'LAST_COST' | 'AVERAGE_COST' — overrides company default

  /**
   * Registro patronal IMSS de ESTE centro de trabajo (plan-imss, decisión 4).
   * 11 caracteres: primera posición alfanumérica y 10 dígitos. El registro se asigna
   * por centro de trabajo, no por empresa, y IDSE/SUA se envían por registro —
   * por eso el generador se NIEGA a mezclar dos registros en un mismo archivo
   * en vez de emitir un archivo inválido en silencio.
   */
  imssRegistroPatronal: text("imss_registro_patronal"),

  // ── Pilar 4: franchise isolation (docs §8.2) ──
  ownershipType: branchOwnershipEnum("ownership_type").default('OWNED').notNull(),
  /** QSR-INV-09 (Task 15): tipo de unidad ('STORE' | 'CEDIS' | 'DARK_KITCHEN'). */
  branchType: text("branch_type").$type<BranchType>().default("STORE").notNull(),
  /** If FRANCHISE, the Pulso user_id of the franchisee responsible for this branch. */
  franchiseeUserId: text("franchisee_user_id"),
  /** External reference to the franchise agreement (contract id). */
  franchiseAgreementRef: text("franchise_agreement_ref"),
  /** Commercial config: royalty percent paid to the franchisor (0–100). */
  franchiseRoyaltyPercent: integer("franchise_royalty_percent"),

  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    branchesInviteTokenUnique: uniqueIndex("branches_invite_token_unique").on(table.inviteToken),
    branchesManagerInviteTokenUnique: uniqueIndex("branches_manager_invite_token_unique").on(table.managerInviteToken),
    // Único solo cuando code está asignado (NULL no participa en el índice parcial)
    branchesCompanyCodeUnique: uniqueIndex("branches_company_code_unique")
      .on(table.companyId, table.code)
      .where(sql`code is not null`),
    branchesManagerIdFk: foreignKey({
      columns: [table.managerId],
      foreignColumns: [users.id],
      name: "branches_manager_id_fkey"
    }),
    branchesLegalEntityCompanyFk: foreignKey({
      columns: [table.companyId, table.legalEntityId],
      foreignColumns: [legalEntities.companyId, legalEntities.id],
      name: "branches_legal_entity_company_fk",
    }),
    branchesLegalEntityIdx: index("branches_legal_entity_idx").on(table.companyId, table.legalEntityId),
  };
});

// Holidays table - Company-wide and branch-specific holidays
export const holidays = pgTable("holidays", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull(),
  name: text("name").notNull(),
  date: text("date").notNull(),
  description: text("description"),
  isMandatory: boolean("is_mandatory").default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
