import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgPolicy, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies, branches, legalEntities } from "./core";
import { users } from "./auth";
import { costCenters } from "./service-orders";
import { companyBankAccounts } from "./treasury";
import { terminalAcquirerEnum } from "./finance";
import { financialPeriods, inventoryMovements, payrollRuns, payrollPayslips, paymentRunItems, pettyCashFunds, pettyCashTransactions } from "../schema";

// Ledger structure only. Operational classification remains in cost_centers;
// bank numbers/purpose remain in company_bank_accounts. No default mappings.
export const accountingAccounts = pgTable("accounting_accounts", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  code: text("code").notNull(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"] }).notNull(),
  normalBalance: text("normal_balance", { enum: ["DEBIT", "CREDIT"] }).notNull(),
  /** Código agrupador SAT Anexo 24 (ej. 102.01, 401.01, 601.01). */
  satGroupCode: text("sat_group_code"),
  /** Clasificación explícita de flujo de efectivo (precede a heurísticas legadas). */
  cashFlowRole: text("cash_flow_role", { enum: ["CASH", "OPERATING", "INVESTING", "FINANCING", "NONE"] }),
  parentId: uuid("parent_id"),
  postable: boolean("postable").default(true).notNull(),
  active: boolean("active").default(true).notNull(),
  validFrom: date("valid_from").notNull(),
  validTo: date("valid_to"),
  createdBy: text("created_by").notNull().references(() => users.id),
  updatedBy: text("updated_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, table => [
  unique("accounting_accounts_company_id_unique").on(table.companyId, table.id),
  uniqueIndex("accounting_accounts_company_code_unique").on(table.companyId, table.code),
  index("accounting_accounts_parent_idx").on(table.companyId, table.parentId),
  foreignKey({ name: "accounting_accounts_parent_company_fk", columns: [table.companyId, table.parentId],
    foreignColumns: [table.companyId, table.id] }),
  check("accounting_accounts_code_check", sql`${table.code} ~ '^[A-Z0-9][A-Z0-9._-]{0,31}$'`),
  check("accounting_accounts_name_check", sql`${table.name} = btrim(${table.name}) AND length(${table.name}) BETWEEN 1 AND 160`),
  check("accounting_accounts_kind_check", sql`${table.kind} IN ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE')`),
  check("accounting_accounts_normal_balance_check", sql`${table.normalBalance} IN ('DEBIT','CREDIT')`),
  check("accounting_accounts_dates_check", sql`${table.validTo} IS NULL OR ${table.validTo} >= ${table.validFrom}`),
  check("accounting_accounts_parent_self_check", sql`${table.parentId} IS NULL OR ${table.parentId} <> ${table.id}`),
  check("accounting_accounts_sat_group_code_check", sql`${table.satGroupCode} IS NULL OR ${table.satGroupCode} ~ '^\\d{3}(\\.\\d{2})?$'`),
  check("accounting_accounts_cash_flow_role_check", sql`${table.cashFlowRole} IS NULL OR ${table.cashFlowRole} IN ('CASH','OPERATING','INVESTING','FINANCING','NONE')`),
  pgPolicy("accounting_accounts_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

// Current catalog links, not versioned recognition rules (FC-08). A cost center
// or own bank account maps once; no sensitive bank columns are duplicated.
export const accountingSourceLinks = pgTable("accounting_source_links", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull(),
  accountId: uuid("account_id").notNull(),
  costCenterId: uuid("cost_center_id"),
  bankAccountId: uuid("bank_account_id"),
  createdBy: text("created_by").notNull().references(() => users.id),
  updatedBy: text("updated_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, table => [
  uniqueIndex("accounting_links_cost_center_unique").on(table.companyId, table.costCenterId),
  uniqueIndex("accounting_links_bank_unique").on(table.companyId, table.bankAccountId),
  index("accounting_links_account_idx").on(table.companyId, table.accountId),
  foreignKey({ name: "accounting_links_account_company_fk", columns: [table.companyId, table.accountId],
    foreignColumns: [accountingAccounts.companyId, accountingAccounts.id] }),
  foreignKey({ name: "accounting_links_cost_center_company_fk", columns: [table.companyId, table.costCenterId],
    foreignColumns: [costCenters.companyId, costCenters.id] }),
  foreignKey({ name: "accounting_links_bank_company_fk", columns: [table.companyId, table.bankAccountId],
    foreignColumns: [companyBankAccounts.companyId, companyBankAccounts.id] }),
  check("accounting_links_one_source_check", sql`(${table.costCenterId} IS NOT NULL) <> (${table.bankAccountId} IS NOT NULL)`),
  pgPolicy("accounting_links_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/**
 * FC-12 — acquirer → destination. A settlement is reported by acquirer, never by
 * cost center or bank account, and it clears the "por liquidar" account that the
 * declared destination names. Without this link the fact stays pending: the
 * account is never inferred from a code, a name or the deposit's own account.
 * Its own table because the catalog links above are read by every expense and
 * treasury client; widening that row shape for one fact would couple FC-12 to
 * unrelated writes.
 */
export const accountingGatewayLinks = pgTable("accounting_gateway_links", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull(),
  accountId: uuid("account_id").notNull(),
  gatewayAcquirer: terminalAcquirerEnum("gateway_acquirer").notNull(),
  salesDestination: text("sales_destination", { enum: ["CARD", "PLATFORM", "OTHER"] }).notNull(),
  createdBy: text("created_by").notNull().references(() => users.id),
  updatedBy: text("updated_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, table => [
  uniqueIndex("accounting_gateway_links_company_acquirer_unique").on(table.companyId, table.gatewayAcquirer),
  index("accounting_gateway_links_account_idx").on(table.companyId, table.accountId),
  foreignKey({ name: "accounting_gateway_links_account_company_fk", columns: [table.companyId, table.accountId],
    foreignColumns: [accountingAccounts.companyId, accountingAccounts.id] }),
  check("accounting_gateway_links_destination_check", sql`${table.salesDestination} IN ('CARD','PLATFORM','OTHER')`),
  pgPolicy("accounting_gateway_links_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/**
 * FC-08 — recognition rules. One row is one immutable version of a rule; a
 * revision is a new row that supersedes it with its own effective date. Journals
 * record the applied rule id and version, so a later revision cannot change a
 * posted entry. Entries map a stable role (CASH, PAYABLE, …) to an account; no
 * account is assigned automatically and no rule is seeded here.
 */
export const accountingRules = pgTable("accounting_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  code: text("code").notNull(),
  name: text("name").notNull(),
  eventType: text("event_type").notNull(),
  version: integer("version").notNull().default(1),
  effectiveFrom: date("effective_from").notNull(),
  supersedesId: uuid("supersedes_id"),
  active: boolean("active").default(true).notNull(),
  notes: text("notes"),
  createdBy: text("created_by").notNull().references(() => users.id),
  updatedBy: text("updated_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, table => [
  unique("accounting_rules_company_id_unique").on(table.companyId, table.id),
  uniqueIndex("accounting_rules_company_code_version_unique").on(table.companyId, table.code, table.version),
  uniqueIndex("accounting_rules_company_code_from_unique").on(table.companyId, table.code, table.effectiveFrom),
  index("accounting_rules_effective_idx").on(table.companyId, table.eventType, table.effectiveFrom),
  foreignKey({ name: "accounting_rules_supersedes_company_fk", columns: [table.companyId, table.supersedesId],
    foreignColumns: [table.companyId, table.id] }),
  check("accounting_rules_code_check", sql`${table.code} ~ '^[A-Z][A-Z0-9_]{2,31}$'`),
  check("accounting_rules_event_type_check", sql`${table.eventType} ~ '^[A-Z][A-Z0-9_]{2,39}$'`),
  check("accounting_rules_name_check", sql`${table.name} = btrim(${table.name}) AND length(${table.name}) BETWEEN 1 AND 160`),
  check("accounting_rules_version_check", sql`${table.version} >= 1`),
  check("accounting_rules_supersedes_self_check", sql`${table.supersedesId} IS NULL OR ${table.supersedesId} <> ${table.id}`),
  check("accounting_rules_notes_check", sql`${table.notes} IS NULL OR (${table.notes} = btrim(${table.notes}) AND length(${table.notes}) BETWEEN 1 AND 500)`),
  pgPolicy("accounting_rules_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Role → account mapping of one rule version. `required` marks what a fact cannot omit. */
export const accountingRuleEntries = pgTable("accounting_rule_entries", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull(),
  ruleId: uuid("rule_id").notNull(),
  role: text("role").notNull(),
  accountId: uuid("account_id").notNull(),
  costCenterId: uuid("cost_center_id"),
  required: boolean("required").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  unique("accounting_rule_entries_role_unique").on(table.companyId, table.ruleId, table.role),
  index("accounting_rule_entries_rule_idx").on(table.companyId, table.ruleId),
  foreignKey({ name: "accounting_rule_entries_rule_fk", columns: [table.companyId, table.ruleId],
    foreignColumns: [accountingRules.companyId, accountingRules.id] }).onDelete("cascade"),
  foreignKey({ name: "accounting_rule_entries_account_fk", columns: [table.companyId, table.accountId],
    foreignColumns: [accountingAccounts.companyId, accountingAccounts.id] }),
  foreignKey({ name: "accounting_rule_entries_cost_center_fk", columns: [table.companyId, table.costCenterId],
    foreignColumns: [costCenters.companyId, costCenters.id] }),
  check("accounting_rule_entries_role_check", sql`${table.role} ~ '^[A-Z][A-Z0-9_]{2,39}$'`),
  pgPolicy("accounting_rule_entries_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/**
 * Journal (póliza) header. Drafts may be unbalanced and edited with optimistic
 * `version`; posting assigns `number` and makes the row immutable. Balance,
 * account validity and overflow are re-checked inside PostgreSQL on the DRAFT →
 * POSTED transition (migration 0128), not only by the caller.
 */
export const accountingJournals = pgTable("accounting_journals", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  number: integer("number"),
  status: text("status", { enum: ["DRAFT", "POSTED"] }).notNull().default("DRAFT"),
  accountingDate: date("accounting_date").notNull(),
  businessDate: date("business_date"),
  description: text("description").notNull(),
  currency: text("currency").notNull().default("MXN"),
  branchId: uuid("branch_id"),
  /** Fase 4.1 — razón social (RFC) titular de la póliza. */
  legalEntityId: uuid("legal_entity_id"),
  /** Fase 4.1 — marca pólizas 100% intercompañía excluidas en la vista consolidada de grupo. */
  isIntercompanyElimination: boolean("is_intercompany_elimination").default(false).notNull(),
  sourceType: text("source_type"),
  sourceId: text("source_id"),
  sourceVersion: integer("source_version"),
  eventType: text("event_type"),
  ruleId: uuid("rule_id"),
  ruleVersion: integer("rule_version"),
  reversalOfId: uuid("reversal_of_id"),
  replacementOfId: uuid("replacement_of_id"),
  postingReason: text("posting_reason"),
  version: integer("version").notNull().default(1),
  createdBy: text("created_by").notNull().references(() => users.id),
  updatedBy: text("updated_by").notNull().references(() => users.id),
  postedBy: text("posted_by").references(() => users.id),
  postedAt: timestamp("posted_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, table => [
  unique("accounting_journals_company_id_unique").on(table.companyId, table.id),
  uniqueIndex("accounting_journals_company_number_unique").on(table.companyId, table.number)
    .where(sql`${table.number} IS NOT NULL`),
  uniqueIndex("accounting_journals_source_unique")
    .on(table.companyId, table.sourceType, table.sourceId, table.eventType, table.sourceVersion)
    .where(sql`${table.sourceId} IS NOT NULL`),
  index("accounting_journals_business_idx").on(table.companyId, table.status, table.accountingDate),
  index("accounting_journals_legal_entity_idx").on(table.companyId, table.legalEntityId, table.status, table.accountingDate),
  foreignKey({ name: "accounting_journals_legal_entity_fk", columns: [table.companyId, table.legalEntityId],
    foreignColumns: [legalEntities.companyId, legalEntities.id] }),
  foreignKey({ name: "accounting_journals_reversal_company_fk", columns: [table.companyId, table.reversalOfId],
    foreignColumns: [table.companyId, table.id] }),
  foreignKey({ name: "accounting_journals_replacement_company_fk", columns: [table.companyId, table.replacementOfId],
    foreignColumns: [table.companyId, table.id] }),
  foreignKey({ name: "accounting_journals_rule_company_fk", columns: [table.companyId, table.ruleId],
    foreignColumns: [accountingRules.companyId, accountingRules.id] }),
  uniqueIndex("accounting_journals_reversal_unique").on(table.companyId, table.reversalOfId)
    .where(sql`${table.reversalOfId} IS NOT NULL`),
  uniqueIndex("accounting_journals_replacement_unique").on(table.companyId, table.replacementOfId)
    .where(sql`${table.replacementOfId} IS NOT NULL`),
  check("accounting_journals_correction_check", sql`num_nonnulls(${table.reversalOfId}, ${table.replacementOfId}) <= 1
    AND (${table.replacementOfId} IS NULL OR ${table.replacementOfId} <> ${table.id})`),
  check("accounting_journals_reason_check", sql`${table.postingReason} IS NULL OR
    (${table.postingReason} = btrim(${table.postingReason}) AND length(${table.postingReason}) BETWEEN 5 AND 500)`),
  check("accounting_journals_status_check", sql`${table.status} IN ('DRAFT','POSTED')`),
  check("accounting_journals_currency_check", sql`${table.currency} = 'MXN'`),
  check("accounting_journals_description_check", sql`${table.description} = btrim(${table.description}) AND length(${table.description}) BETWEEN 1 AND 500`),
  check("accounting_journals_number_check", sql`${table.number} IS NULL OR ${table.number} > 0`),
  check("accounting_journals_version_check", sql`${table.version} >= 1`),
  check("accounting_journals_posting_check", sql`
    (${table.status} = 'DRAFT' AND ${table.number} IS NULL AND ${table.postedAt} IS NULL AND ${table.postedBy} IS NULL)
    OR (${table.status} = 'POSTED' AND ${table.number} IS NOT NULL AND ${table.postedAt} IS NOT NULL AND ${table.postedBy} IS NOT NULL)`),
  check("accounting_journals_source_check", sql`
    num_nonnulls(${table.sourceType}, ${table.sourceId}, ${table.sourceVersion}, ${table.eventType}) IN (0, 4)
    OR (${table.sourceType} IN ('OPENING', 'ANNUAL_CLOSE') AND ${table.sourceId} IS NOT NULL
      AND ${table.sourceVersion} IS NOT NULL AND ${table.eventType} IS NULL)`),
  check("accounting_journals_source_version_check", sql`${table.sourceVersion} IS NULL OR ${table.sourceVersion} >= 1`),
  check("accounting_journals_rule_check", sql`num_nonnulls(${table.ruleId}, ${table.ruleVersion}) IN (0, 2)
    AND (${table.ruleVersion} IS NULL OR ${table.ruleVersion} >= 1)`),
  check("accounting_journals_reversal_self_check", sql`${table.reversalOfId} IS NULL OR ${table.reversalOfId} <> ${table.id}`),
  pgPolicy("accounting_journals_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Journal lines keep integer cents; each line posts to exactly one side. */
export const accountingJournalLines = pgTable("accounting_journal_lines", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull(),
  journalId: uuid("journal_id").notNull(),
  lineNumber: integer("line_number").notNull(),
  accountId: uuid("account_id").notNull(),
  costCenterId: uuid("cost_center_id"),
  debitCents: bigint("debit_cents", { mode: "number" }).notNull().default(0),
  creditCents: bigint("credit_cents", { mode: "number" }).notNull().default(0),
  memo: text("memo"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  unique("accounting_journal_lines_number_unique").on(table.companyId, table.journalId, table.lineNumber),
  index("accounting_journal_lines_journal_idx").on(table.companyId, table.journalId),
  index("accounting_journal_lines_account_idx").on(table.companyId, table.accountId),
  foreignKey({ name: "accounting_journal_lines_journal_fk", columns: [table.companyId, table.journalId],
    foreignColumns: [accountingJournals.companyId, accountingJournals.id] }).onDelete("cascade"),
  foreignKey({ name: "accounting_journal_lines_account_fk", columns: [table.companyId, table.accountId],
    foreignColumns: [accountingAccounts.companyId, accountingAccounts.id] }),
  foreignKey({ name: "accounting_journal_lines_cost_center_fk", columns: [table.companyId, table.costCenterId],
    foreignColumns: [costCenters.companyId, costCenters.id] }),
  check("accounting_journal_lines_number_check", sql`${table.lineNumber} BETWEEN 1 AND 999`),
  check("accounting_journal_lines_side_check", sql`(${table.debitCents} > 0) <> (${table.creditCents} > 0)`),
  check("accounting_journal_lines_range_check", sql`${table.debitCents} >= 0 AND ${table.creditCents} >= 0
    AND ${table.debitCents} <= 9007199254740991 AND ${table.creditCents} <= 9007199254740991`),
  check("accounting_journal_lines_memo_check", sql`${table.memo} IS NULL OR (${table.memo} = btrim(${table.memo}) AND length(${table.memo}) BETWEEN 1 AND 200)`),
  pgPolicy("accounting_journal_lines_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Fase 1.3 — trazabilidad N:M de CFDIs (UUID) asociados a pólizas contables. */
export const accountingJournalCfdis = pgTable("accounting_journal_cfdis", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  journalId: uuid("journal_id").notNull(),
  cfdiUuid: text("cfdi_uuid").notNull(),
  rfcEmisor: text("rfc_emisor"),
  rfcReceptor: text("rfc_receptor"),
  totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
  currency: text("currency").notNull().default("MXN"),
  sourceTable: text("source_table").notNull(),
  sourceRecordId: text("source_record_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex("accounting_journal_cfdis_unique").on(table.companyId, table.journalId, table.cfdiUuid),
  index("accounting_journal_cfdis_journal_idx").on(table.companyId, table.journalId),
  index("accounting_journal_cfdis_uuid_idx").on(table.companyId, table.cfdiUuid),
  foreignKey({ name: "accounting_journal_cfdis_journal_fk", columns: [table.companyId, table.journalId],
    foreignColumns: [accountingJournals.companyId, accountingJournals.id] }).onDelete("cascade"),
  check("accounting_journal_cfdis_uuid_check", sql`${table.cfdiUuid} = lower(btrim(${table.cfdiUuid}))
    AND ${table.cfdiUuid} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`),
  check("accounting_journal_cfdis_total_check", sql`${table.totalCents} >= 0 AND ${table.totalCents} <= 9007199254740991`),
  check("accounting_journal_cfdis_currency_check", sql`${table.currency} = upper(btrim(${table.currency})) AND length(${table.currency}) = 3`),
  check("accounting_journal_cfdis_source_check", sql`${table.sourceTable} = btrim(${table.sourceTable}) AND length(${table.sourceTable}) BETWEEN 1 AND 80
    AND ${table.sourceRecordId} = btrim(${table.sourceRecordId}) AND length(${table.sourceRecordId}) BETWEEN 1 AND 120`),
  pgPolicy("accounting_journal_cfdis_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/**
 * FC-08 — opening balances. One opening per company: it fixes the start date,
 * the journal that carries the balanced entry and the supporting documents
 * reviewed with the accountant. The date and journal links are frozen after
 * creation, and the opening must not overlap journals already posted on or
 * before that date.
 */
export const accountingOpenings = pgTable("accounting_openings", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  /** Fase 4.1 — apertura independiente por razón social (RFC). */
  legalEntityId: uuid("legal_entity_id"),
  journalId: uuid("journal_id").notNull(),
  openingDate: date("opening_date").notNull(),
  memo: text("memo"),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  unique("accounting_openings_company_id_unique").on(table.companyId, table.id),
  uniqueIndex("accounting_openings_company_entity_unique").on(table.companyId, table.legalEntityId)
    .where(sql`${table.legalEntityId} IS NOT NULL`),
  uniqueIndex("accounting_openings_company_null_entity_unique").on(table.companyId)
    .where(sql`${table.legalEntityId} IS NULL`),
  uniqueIndex("accounting_openings_journal_unique").on(table.companyId, table.journalId),
  foreignKey({ name: "accounting_openings_legal_entity_fk", columns: [table.companyId, table.legalEntityId],
    foreignColumns: [legalEntities.companyId, legalEntities.id] }),
  foreignKey({ name: "accounting_openings_journal_fk", columns: [table.companyId, table.journalId],
    foreignColumns: [accountingJournals.companyId, accountingJournals.id] }),
  check("accounting_openings_memo_check", sql`${table.memo} IS NULL OR (${table.memo} = btrim(${table.memo}) AND length(${table.memo}) BETWEEN 1 AND 500)`),
  pgPolicy("accounting_openings_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Supporting documents of the opening. References only; no file content is copied here. */
export const accountingOpeningDocuments = pgTable("accounting_opening_documents", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull(),
  openingId: uuid("opening_id").notNull(),
  label: text("label").notNull(),
  reference: text("reference").notNull(),
  amountCents: bigint("amount_cents", { mode: "number" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  unique("accounting_opening_documents_label_unique").on(table.companyId, table.openingId, table.label),
  index("accounting_opening_documents_opening_idx").on(table.companyId, table.openingId),
  foreignKey({ name: "accounting_opening_documents_opening_fk", columns: [table.companyId, table.openingId],
    foreignColumns: [accountingOpenings.companyId, accountingOpenings.id] }).onDelete("cascade"),
  check("accounting_opening_documents_label_check", sql`${table.label} = btrim(${table.label}) AND length(${table.label}) BETWEEN 1 AND 120`),
  check("accounting_opening_documents_reference_check", sql`${table.reference} = btrim(${table.reference}) AND length(${table.reference}) BETWEEN 1 AND 200`),
  check("accounting_opening_documents_amount_check", sql`${table.amountCents} IS NULL OR (${table.amountCents} >= 0 AND ${table.amountCents} <= 9007199254740991)`),
  pgPolicy("accounting_opening_documents_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Durable outbox: identity only; sensitive operational data stays at its source. */
export const accountingEvents = pgTable("accounting_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  branchId: uuid("branch_id"),
  sourceType: text("source_type").notNull(),
  sourceId: uuid("source_id").notNull(),
  eventType: text("event_type").notNull(),
  sourceVersion: integer("source_version").default(1).notNull(),
  actorId: text("actor_id").notNull().references(() => users.id),
  accountingDate: date("accounting_date"),
  status: text("status", { enum: ["PENDING", "POSTED"] }).default("PENDING").notNull(),
  journalId: uuid("journal_id"),
  attempts: integer("attempts").default(0).notNull(),
  lastError: text("last_error"),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex("accounting_events_source_unique").on(table.companyId, table.sourceType, table.sourceId, table.eventType, table.sourceVersion),
  index("accounting_events_pending_idx").on(table.companyId, table.status, table.nextAttemptAt, table.id),
  foreignKey({ name: "accounting_events_branch_fk", columns: [table.branchId],
    foreignColumns: [branches.id] }),
  foreignKey({ name: "accounting_events_journal_fk", columns: [table.companyId, table.journalId],
    foreignColumns: [accountingJournals.companyId, accountingJournals.id] }),
  check("accounting_events_source_check", sql`(${table.sourceType} = 'OPERATING_EXPENSE' AND ${table.eventType} = 'EXPENSE_RECOGNIZED')
    OR (${table.sourceType} = 'EXPENSE_PAYMENT' AND ${table.eventType} = 'EXPENSE_PAYMENT')
    OR (${table.sourceType} = 'DAILY_SALES_CUT' AND ${table.eventType} = 'SALE_RECOGNIZED')
    OR (${table.sourceType} = 'SALES_REFUND' AND ${table.eventType} = 'SALE_REFUNDED')
    OR (${table.sourceType} = 'GATEWAY_SETTLEMENT' AND ${table.eventType} = 'SETTLEMENT_RECOGNIZED')
    OR (${table.sourceType} = 'RECEIVING_REPORT' AND ${table.eventType} = 'PURCHASE_RECEIVED')
    OR (${table.sourceType} = 'PURCHASE_INVOICE' AND ${table.eventType} = 'PURCHASE_INVOICED')
    OR (${table.sourceType} = 'PURCHASE_CREDIT' AND ${table.eventType} = 'PURCHASE_CREDITED')
    OR (${table.sourceType} = 'INVOICE_PAYMENT' AND ${table.eventType} = 'INVOICE_PAID')
    OR (${table.sourceType} = 'PAYROLL_PAYSLIP' AND ${table.eventType} = 'PAYROLL_RECOGNIZED')
    OR (${table.sourceType} = 'PAYROLL_PAYMENT' AND ${table.eventType} = 'PAYROLL_PAID')
    OR (${table.sourceType} = 'EMPLOYER_TAX_PROVISION' AND ${table.eventType} = 'PAYROLL_EMPLOYER_PROVISION')
    OR (${table.sourceType} = 'EMPLOYER_TAX_PAYMENT' AND ${table.eventType} = 'EMPLOYER_TAX_PAID')
    OR (${table.sourceType} = 'PETTY_CASH_OUT' AND ${table.eventType} = 'PETTY_CASH_EXPENSE')
    OR (${table.sourceType} = 'PETTY_CASH_REPLENISHMENT' AND ${table.eventType} = 'PETTY_CASH_REPLENISHED')
    OR (${table.sourceType} = 'SERVICE_ORDER' AND ${table.eventType} = 'SERVICE_ORDER_RECOGNIZED')
    OR (${table.sourceType} = 'SERVICE_ORDER_PAYMENT' AND ${table.eventType} = 'SERVICE_ORDER_PAID')
    OR (${table.sourceType} = 'INVENTORY_MOVEMENT' AND ${table.eventType} IN
      ('INVENTORY_USED','INVENTORY_USAGE_RETURNED','INVENTORY_WASTED','INVENTORY_SHIPPED','INVENTORY_RECEIVED','INVENTORY_TRANSIT_WASTED'))`),
  check("accounting_events_branch_required_check", sql`${table.branchId} IS NOT NULL OR ${table.sourceType} IN ('PAYROLL_PAYSLIP','PAYROLL_PAYMENT')`),
  check("accounting_events_version_check", sql`${table.sourceVersion} >= 1
    AND (${table.sourceType} = 'DAILY_SALES_CUT' OR ${table.sourceVersion} = 1)`),
  check("accounting_events_attempts_check", sql`${table.attempts} >= 0`),
  check("accounting_events_status_check", sql`(${table.status} = 'PENDING' AND ${table.journalId} IS NULL)
    OR (${table.status} = 'POSTED' AND ${table.journalId} IS NOT NULL AND ${table.lastError} IS NULL)`),
  check("accounting_events_error_check", sql`${table.lastError} IS NULL OR length(${table.lastError}) BETWEEN 1 AND 500`),
  pgPolicy("accounting_events_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Reviewed purchase valuation, immutable independently of mutable operational catalogs. */
export const accountingPurchaseFacts = pgTable("accounting_purchase_facts", {
  eventId: uuid("event_id").primaryKey().references(() => accountingEvents.id),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  receivingReportId: uuid("receiving_report_id").notNull(),
  invoiceId: uuid("invoice_id"),
  kind: text("kind", { enum: ["RECEIPT", "INVOICE", "CREDIT", "PAYMENT"] }).notNull(),
  documentReference: text("document_reference").notNull(),
  declaredBy: text("declared_by").notNull().references(() => users.id),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  index("accounting_purchase_facts_receipt_idx").on(table.companyId, table.receivingReportId),
  index("accounting_purchase_facts_invoice_idx").on(table.companyId, table.invoiceId),
  uniqueIndex("accounting_purchase_facts_one_invoice_idx").on(table.companyId, table.receivingReportId)
    .where(sql`${table.kind} = 'INVOICE'`),
  check("accounting_purchase_facts_kind_check", sql`${table.kind} IN ('RECEIPT','INVOICE','CREDIT','PAYMENT')`),
  check("accounting_purchase_facts_reference_check", sql`length(btrim(${table.documentReference})) BETWEEN 1 AND 200`),
  check("accounting_purchase_facts_snapshot_check", sql`jsonb_typeof(${table.snapshot}) = 'object'`),
  pgPolicy("accounting_purchase_facts_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Confirmed payroll receipt and cash application, frozen independently of live payroll calculations. */
export const accountingPayrollFacts = pgTable("accounting_payroll_facts", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id").notNull().references(() => accountingEvents.id),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  payrollRunId: uuid("payroll_run_id").notNull().references(() => payrollRuns.id),
  payslipId: uuid("payslip_id").notNull().references(() => payrollPayslips.id),
  paymentRunItemId: uuid("payment_run_item_id").references(() => paymentRunItems.id),
  kind: text("kind", { enum: ["RECOGNITION", "PAYMENT"] }).notNull(),
  declaredBy: text("declared_by").notNull().references(() => users.id),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex("accounting_payroll_event_unique").on(table.eventId),
  uniqueIndex("accounting_payroll_recognition_unique").on(table.companyId, table.payslipId).where(sql`${table.kind} = 'RECOGNITION'`),
  uniqueIndex("accounting_payroll_payment_unique").on(table.companyId, table.paymentRunItemId, table.payslipId).where(sql`${table.kind} = 'PAYMENT'`),
  index("accounting_payroll_run_idx").on(table.companyId, table.payrollRunId),
  check("accounting_payroll_kind_check", sql`(${table.kind} = 'RECOGNITION' AND ${table.paymentRunItemId} IS NULL)
    OR (${table.kind} = 'PAYMENT' AND ${table.paymentRunItemId} IS NOT NULL)`),
  check("accounting_payroll_snapshot_check", sql`jsonb_typeof(${table.snapshot}) = 'object'`),
  pgPolicy("accounting_payroll_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Confirmed petty cash expense or replenishment linked to own bank disbursement. */
export const accountingPettyCashFacts = pgTable("accounting_petty_cash_facts", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id").notNull().references(() => accountingEvents.id),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  branchId: uuid("branch_id").notNull().references(() => branches.id),
  fundId: uuid("fund_id").notNull().references(() => pettyCashFunds.id),
  transactionId: uuid("transaction_id").notNull().references(() => pettyCashTransactions.id),
  paymentRunItemId: uuid("payment_run_item_id").references(() => paymentRunItems.id),
  kind: text("kind", { enum: ["OUT", "REPLENISHMENT"] }).notNull(),
  voucherKey: text("voucher_key"),
  declaredBy: text("declared_by").notNull().references(() => users.id),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex("accounting_petty_cash_event_unique").on(table.eventId),
  uniqueIndex("accounting_petty_cash_tx_unique").on(table.companyId, table.transactionId),
  uniqueIndex("accounting_petty_cash_item_unique").on(table.companyId, table.paymentRunItemId).where(sql`${table.paymentRunItemId} IS NOT NULL`),
  index("accounting_petty_cash_voucher_idx").on(table.companyId, table.voucherKey),
  check("accounting_petty_cash_kind_check", sql`(${table.kind} = 'OUT' AND ${table.paymentRunItemId} IS NULL AND ${table.voucherKey} IS NOT NULL)
    OR (${table.kind} = 'REPLENISHMENT' AND ${table.paymentRunItemId} IS NOT NULL AND ${table.voucherKey} IS NULL)`),
  check("accounting_petty_cash_voucher_check", sql`${table.voucherKey} IS NULL OR (${table.voucherKey} = upper(btrim(${table.voucherKey}))
    AND length(${table.voucherKey}) BETWEEN 3 AND 160
    AND ${table.voucherKey} !~* '^(https?|s3|file|blob|data)://'
    AND left(${table.voucherKey}, 1) <> '/'
    AND ${table.voucherKey} !~* '\\.(png|jpe?g|webp|gif|pdf)(\\?.*)?$')`),
  check("accounting_petty_cash_snapshot_check", sql`jsonb_typeof(${table.snapshot}) = 'object'`),
  pgPolicy("accounting_petty_cash_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Captured by the physical movement trigger, including pending costs. Never revalues legacy rows. */
export const accountingInventoryValuations = pgTable("accounting_inventory_valuations", {
  movementId: uuid("movement_id").primaryKey().references(() => inventoryMovements.id),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  branchId: uuid("branch_id").notNull().references(() => branches.id),
  itemId: uuid("item_id").notNull(),
  batchId: uuid("batch_id"),
  referenceId: text("reference_id"),
  kind: text("kind", { enum: ["USAGE", "USAGE_RETURN", "WASTE", "TRANSFER_OUT", "TRANSFER_IN", "TRANSFER_WASTE"] }).notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
  unitCostCents: bigint("unit_cost_cents", { mode: "number" }),
  amountCents: bigint("amount_cents", { mode: "number" }),
  costingMethod: text("costing_method").notNull(),
  originalMovementId: uuid("original_movement_id"),
  accountingDate: date("accounting_date").notNull(),
  actorId: text("actor_id").references(() => users.id),
  pendingReason: text("pending_reason"),
  capturedAt: timestamp("captured_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  index("accounting_inventory_company_idx").on(table.companyId, table.branchId, table.accountingDate, table.movementId),
  index("accounting_inventory_original_idx").on(table.companyId, table.originalMovementId),
  index("accounting_inventory_reference_idx").on(table.companyId, table.referenceId, table.itemId),
  check("accounting_inventory_kind_check", sql`${table.kind} IN ('USAGE','USAGE_RETURN','WASTE','TRANSFER_OUT','TRANSFER_IN','TRANSFER_WASTE')`),
  check("accounting_inventory_quantity_check", sql`${table.quantity} <> 0`),
  check("accounting_inventory_amount_check", sql`${table.amountCents} IS NULL OR ${table.amountCents} BETWEEN 0 AND 9007199254740991`),
  check("accounting_inventory_cost_check", sql`${table.unitCostCents} IS NULL OR ${table.unitCostCents} BETWEEN 0 AND 9007199254740991`),
  check("accounting_inventory_pending_check", sql`${table.amountCents} IS NOT NULL OR ${table.pendingReason} IS NOT NULL`),
  pgPolicy("accounting_inventory_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** FC-16: versioned immutable close snapshots so reopenings preserve prior closes and exports. */
export const accountingPeriodCloses = pgTable("accounting_period_closes", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  /** Fase 4.1 — cierre mensual independiente por razón social (RFC). */
  legalEntityId: uuid("legal_entity_id"),
  periodId: uuid("period_id").notNull().references(() => financialPeriods.id),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  version: integer("version").notNull(),
  status: text("status", { enum: ["ACTIVE", "SUPERSEDED"] }).notNull().default("ACTIVE"),
  journalCount: integer("journal_count").notNull().default(0),
  maxJournalNumber: integer("max_journal_number").notNull().default(0),
  totalDebitCents: bigint("total_debit_cents", { mode: "number" }).notNull().default(0),
  totalCreditCents: bigint("total_credit_cents", { mode: "number" }).notNull().default(0),
  trialBalance: jsonb("trial_balance").$type<Record<string, unknown>[]>().notNull(),
  pnlSnapshot: jsonb("pnl_snapshot").$type<Record<string, unknown>[]>(),
  closedBy: text("closed_by").notNull().references(() => users.id),
  closedAt: timestamp("closed_at", { withTimezone: true }).defaultNow().notNull(),
  reopenedBy: text("reopened_by").references(() => users.id),
  reopenedAt: timestamp("reopened_at", { withTimezone: true }),
  reopenReason: text("reopen_reason"),
}, table => [
  uniqueIndex("accounting_period_closes_version_unique").on(table.companyId, table.legalEntityId, table.year, table.month, table.version)
    .where(sql`${table.legalEntityId} IS NOT NULL`),
  uniqueIndex("accounting_period_closes_version_null_entity_unique").on(table.companyId, table.year, table.month, table.version)
    .where(sql`${table.legalEntityId} IS NULL`),
  uniqueIndex("accounting_period_closes_active_unique").on(table.companyId, table.legalEntityId, table.year, table.month)
    .where(sql`${table.status} = 'ACTIVE' AND ${table.legalEntityId} IS NOT NULL`),
  uniqueIndex("accounting_period_closes_active_null_entity_unique").on(table.companyId, table.year, table.month)
    .where(sql`${table.status} = 'ACTIVE' AND ${table.legalEntityId} IS NULL`),
  index("accounting_period_closes_period_idx").on(table.companyId, table.periodId),
  foreignKey({ name: "accounting_period_closes_legal_entity_fk", columns: [table.companyId, table.legalEntityId],
    foreignColumns: [legalEntities.companyId, legalEntities.id] }),
  check("accounting_period_closes_period_check", sql`${table.year} BETWEEN 2000 AND 2100 AND ${table.month} BETWEEN 1 AND 12 AND ${table.version} >= 1`),
  check("accounting_period_closes_status_check", sql`(${table.status} = 'ACTIVE' AND ${table.reopenedBy} IS NULL AND ${table.reopenedAt} IS NULL AND ${table.reopenReason} IS NULL)
    OR (${table.status} = 'SUPERSEDED' AND ${table.reopenedBy} IS NOT NULL AND ${table.reopenedAt} IS NOT NULL AND ${table.reopenReason} = btrim(${table.reopenReason}) AND length(${table.reopenReason}) BETWEEN 5 AND 500)`),
  check("accounting_period_closes_balance_check", sql`${table.journalCount} >= 0 AND ${table.maxJournalNumber} >= 0 AND ${table.totalDebitCents} >= 0 AND ${table.totalDebitCents} = ${table.totalCreditCents}`),
  check("accounting_period_closes_snapshot_check", sql`jsonb_typeof(${table.trialBalance}) = 'array' AND (${table.pnlSnapshot} IS NULL OR jsonb_typeof(${table.pnlSnapshot}) = 'array')`),
  pgPolicy("accounting_period_closes_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** FC-20: gradual per-company pilot activation and reversible disablement. */
export const accountingCompanySettings = pgTable("accounting_company_settings", {
  companyId: uuid("company_id").primaryKey().references(() => companies.id),
  mode: text("mode", { enum: ["DISABLED", "COMPARISON", "ACTIVE"] }).notNull().default("DISABLED"),
  postingEnabled: boolean("posting_enabled").notNull().default(false),
  reviewEnabled: boolean("review_enabled").notNull().default(false),
  openingDate: date("opening_date"),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  activatedBy: text("activated_by").references(() => users.id),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  disabledBy: text("disabled_by").references(() => users.id),
  disableReason: text("disable_reason"),
  updatedBy: text("updated_by").notNull().references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  check("accounting_company_settings_mode_check", sql`${table.mode} IN ('DISABLED','COMPARISON','ACTIVE')`),
  check("accounting_company_settings_disabled_check", sql`(${table.mode} <> 'DISABLED' OR ${table.postingEnabled} = false)`),
  pgPolicy("accounting_company_settings_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Fase 3.1 — provisión y pago documentado de carga patronal (SUA / IDSE / ISN estatal). */
export const accountingEmployerTaxFacts = pgTable("accounting_employer_tax_facts", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  branchId: uuid("branch_id").notNull().references(() => branches.id),
  imssRegistroPatronal: text("imss_registro_patronal"),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  accountingDate: date("accounting_date").notNull(),
  sourceDocumentRef: text("source_document_ref").notNull(),
  imssEmployerCents: bigint("imss_employer_cents", { mode: "number" }).notNull().default(0),
  rcvCents: bigint("rcv_cents", { mode: "number" }).notNull().default(0),
  infonavitEmployerCents: bigint("infonavit_employer_cents", { mode: "number" }).notNull().default(0),
  isnCents: bigint("isn_cents", { mode: "number" }).notNull().default(0),
  totalCents: bigint("total_cents", { mode: "number" }).notNull(),
  status: text("status", { enum: ["PROVISIONED", "PAID"] }).notNull().default("PROVISIONED"),
  provisionEventId: uuid("provision_event_id").references(() => accountingEvents.id),
  provisionJournalId: uuid("provision_journal_id"),
  paymentEventId: uuid("payment_event_id").references(() => accountingEvents.id),
  paymentJournalId: uuid("payment_journal_id"),
  paidAt: date("paid_at"),
  paymentBankAccountId: uuid("payment_bank_account_id").references(() => companyBankAccounts.id),
  paymentReference: text("payment_reference"),
  declaredBy: text("declared_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex("accounting_employer_tax_unique").on(table.companyId, table.branchId, table.year, table.month, table.sourceDocumentRef),
  index("accounting_employer_tax_period_idx").on(table.companyId, table.year, table.month),
  check("accounting_employer_tax_period_check", sql`${table.year} BETWEEN 2000 AND 2100 AND ${table.month} BETWEEN 1 AND 12`),
  check("accounting_employer_tax_amounts_check", sql`${table.imssEmployerCents} >= 0 AND ${table.rcvCents} >= 0
    AND ${table.infonavitEmployerCents} >= 0 AND ${table.isnCents} >= 0 AND ${table.totalCents} > 0
    AND ${table.totalCents} = ${table.imssEmployerCents} + ${table.rcvCents} + ${table.infonavitEmployerCents} + ${table.isnCents}`),
  check("accounting_employer_tax_status_check", sql`${table.status} IN ('PROVISIONED','PAID')`),
  check("accounting_employer_tax_doc_ref_check", sql`${table.sourceDocumentRef} = btrim(${table.sourceDocumentRef}) AND length(${table.sourceDocumentRef}) BETWEEN 3 AND 160`),
  pgPolicy("accounting_employer_tax_facts_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Fase 3.2 — catálogo de activos fijos para depreciación mensual recurrente. */
export const accountingFixedAssets = pgTable("accounting_fixed_assets", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  branchId: uuid("branch_id").notNull().references(() => branches.id),
  name: text("name").notNull(),
  category: text("category", {
    enum: ["KITCHEN_EQUIPMENT", "FURNITURE", "LEASEHOLD_IMPROVEMENTS", "POS_IT"],
  }).notNull(),
  acquisitionDate: date("acquisition_date").notNull(),
  acquisitionCostCents: bigint("acquisition_cost_cents", { mode: "number" }).notNull(),
  usefulLifeMonths: integer("useful_life_months").notNull(),
  monthlyDepreciationCents: bigint("monthly_depreciation_cents", { mode: "number" }).notNull(),
  assetAccountId: uuid("asset_account_id").notNull(),
  accumulatedDepAccountId: uuid("accumulated_dep_account_id").notNull(),
  expenseAccountId: uuid("expense_account_id").notNull(),
  active: boolean("active").default(true).notNull(),
  createdBy: text("created_by").notNull().references(() => users.id),
  updatedBy: text("updated_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  unique("accounting_fixed_assets_company_id_unique").on(table.companyId, table.id),
  index("accounting_fixed_assets_branch_idx").on(table.companyId, table.branchId, table.active),
  foreignKey({ name: "accounting_fixed_assets_asset_acc_fk", columns: [table.companyId, table.assetAccountId],
    foreignColumns: [accountingAccounts.companyId, accountingAccounts.id] }),
  foreignKey({ name: "accounting_fixed_assets_accum_acc_fk", columns: [table.companyId, table.accumulatedDepAccountId],
    foreignColumns: [accountingAccounts.companyId, accountingAccounts.id] }),
  foreignKey({ name: "accounting_fixed_assets_exp_acc_fk", columns: [table.companyId, table.expenseAccountId],
    foreignColumns: [accountingAccounts.companyId, accountingAccounts.id] }),
  check("accounting_fixed_assets_category_check", sql`${table.category} IN ('KITCHEN_EQUIPMENT','FURNITURE','LEASEHOLD_IMPROVEMENTS','POS_IT')`),
  check("accounting_fixed_assets_name_check", sql`${table.name} = btrim(${table.name}) AND length(${table.name}) BETWEEN 2 AND 160`),
  check("accounting_fixed_assets_amounts_check", sql`${table.acquisitionCostCents} > 0 AND ${table.usefulLifeMonths} BETWEEN 1 AND 600
    AND ${table.monthlyDepreciationCents} > 0 AND ${table.monthlyDepreciationCents} <= ${table.acquisitionCostCents}`),
  pgPolicy("accounting_fixed_assets_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/** Fase 3.2 — bitácora idempotente por (companyId, assetId, year, month) de depreciaciones generadas. */
export const accountingDepreciationRuns = pgTable("accounting_depreciation_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  assetId: uuid("asset_id").notNull(),
  year: integer("year").notNull(),
  month: integer("month").notNull(),
  amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
  journalId: uuid("journal_id").notNull(),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  uniqueIndex("accounting_depreciation_runs_asset_period_unique").on(table.companyId, table.assetId, table.year, table.month),
  index("accounting_depreciation_runs_period_idx").on(table.companyId, table.year, table.month),
  foreignKey({ name: "accounting_depreciation_runs_asset_fk", columns: [table.companyId, table.assetId],
    foreignColumns: [accountingFixedAssets.companyId, accountingFixedAssets.id] }).onDelete("cascade"),
  foreignKey({ name: "accounting_depreciation_runs_journal_fk", columns: [table.companyId, table.journalId],
    foreignColumns: [accountingJournals.companyId, accountingJournals.id] }).onDelete("cascade"),
  check("accounting_depreciation_runs_period_check", sql`${table.year} BETWEEN 2000 AND 2100 AND ${table.month} BETWEEN 1 AND 12 AND ${table.amountCents} > 0`),
  pgPolicy("accounting_depreciation_runs_tenant", { for: "all", to: "public",
    using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
    withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();
