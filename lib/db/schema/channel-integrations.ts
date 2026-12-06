/**
 * INT-01 & INT-02 — Mapeo versionado de canal a receta/SKU e importación
 * idempotente por fuente (`pos`, `uber`, `rappi`, `didi`, `otros`).
 */
import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  numeric,
  boolean,
  jsonb,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import type { SalesColumnMapping } from "@/lib/services/sales-ingest-pure";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";
import { users } from "./auth";

export type ChannelImportSource = "pos" | "uber" | "rappi" | "didi" | "otros";
export type ChannelMappingStatus = "ACTIVE" | "PENDING_AMBIGUOUS" | "SUPERSEDED";
export type ChannelImportBatchStatus = "IMPORTED" | "PARTIAL_ERROR" | "VOIDED";
export type ChannelImportRowStatus = "VALID" | "ERROR" | "PENDING_SKU";

export const channelSkuMappings = pgTable(
  "channel_sku_mappings",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    source: text("source").$type<ChannelImportSource>().notNull(),
    channel: text("channel").notNull(),
    externalProductCode: text("external_product_code").notNull(),
    externalProductName: text("external_product_name"),
    version: integer("version").notNull(),
    recipeId: uuid("recipe_id"),
    inventoryItemId: uuid("inventory_item_id"),
    status: text("status").$type<ChannelMappingStatus>().notNull().default("ACTIVE"),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
    effectiveUntil: timestamp("effective_until", { withTimezone: true }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    versionUnique: uniqueIndex("channel_sku_mappings_version_unique").on(
      table.companyId,
      table.source,
      table.channel,
      table.externalProductCode,
      table.version,
    ),
    activeUnique: uniqueIndex("channel_sku_mappings_active_unique")
      .on(table.companyId, table.source, table.channel, table.externalProductCode)
      .where(sql`${table.status} = 'ACTIVE'`),
  }),
);

export const channelImportBatches = pgTable(
  "channel_import_batches",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    source: text("source").$type<ChannelImportSource>().notNull(),
    importKey: text("import_key").notNull(),
    revision: integer("revision").notNull().default(1),
    status: text("status").$type<ChannelImportBatchStatus>().notNull().default("IMPORTED"),
    fileName: text("file_name").notNull(),
    fileHash: text("file_hash").notNull(),
    rowCount: integer("row_count").notNull().default(0),
    validRowCount: integer("valid_row_count").notNull().default(0),
    errorRowCount: integer("error_row_count").notNull().default(0),
    voidReason: text("void_reason"),
    voidedBy: text("voided_by").references(() => users.id),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    importedBy: text("imported_by")
      .notNull()
      .references(() => users.id),
    importedAt: timestamp("imported_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    revUnique: uniqueIndex("channel_import_batches_rev_unique").on(
      table.companyId,
      table.source,
      table.importKey,
      table.revision,
    ),
    activeKeyUnique: uniqueIndex("channel_import_batches_active_key_unique")
      .on(table.companyId, table.source, table.importKey)
      .where(sql`${table.status} <> 'VOIDED'`),
  }),
);

export const channelImportRows = pgTable(
  "channel_import_rows",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => channelImportBatches.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    rowNumber: integer("row_number").notNull(),
    externalOrderId: text("external_order_id").notNull(),
    businessDate: text("business_date").notNull(),
    externalProductCode: text("external_product_code").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
    grossCents: bigint("gross_cents", { mode: "number" }).notNull().default(0),
    commissionCents: bigint("commission_cents", { mode: "number" }).notNull().default(0),
    netCents: bigint("net_cents", { mode: "number" }).notNull().default(0),
    resolvedMappingVersion: integer("resolved_mapping_version"),
    rowStatus: text("row_status").$type<ChannelImportRowStatus>().notNull().default("VALID"),
    errorMessage: text("error_message"),
  },
  (table) => ({
    batchRowIdx: index("channel_import_rows_batch_idx").on(table.batchId, table.rowNumber),
  }),
);

/**
 * QSR-INV-04 (Task 6) — Plantillas corporativas de mapeo de columnas POS/canal
 * persistidas en BD por empresa (`pos_csv_mapping_profiles`).
 *
 * Reemplaza el almacenamiento en `localStorage` para que las 3–15 sucursales
 * hereden automáticamente la plantilla configurada una sola vez por corporativo
 * en web, workflows (`upload-pos`) y correo entrante.
 */
export const posCsvMappingProfiles = pgTable(
  "pos_csv_mapping_profiles",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    source: text("source").$type<ChannelImportSource>().notNull().default("pos"),
    name: text("name").notNull().default("Plantilla Principal"),
    mapping: jsonb("mapping").$type<SalesColumnMapping>().notNull(),
    delimiter: text("delimiter"),
    isDefault: boolean("is_default").notNull().default(true),
    updatedBy: text("updated_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companySourceDefaultUnique: uniqueIndex("pos_csv_mapping_profiles_default_unique")
      .on(table.companyId, table.source)
      .where(sql`${table.isDefault} = true`),
    companyIdx: index("pos_csv_mapping_profiles_company_idx").on(table.companyId),
  }),
);

export type RecipeModifierAction = "ADD" | "REMOVE" | "REPLACE";
export type PackagingChannel = "DINE_IN" | "TAKEOUT" | "UBER" | "RAPPI" | "DIDI" | "OTHER";
export type PackagingRuleScope = "PER_ORDER" | "PER_RECIPE" | "PER_CATEGORY";

/**
 * QSR-INV-07 (Task 12) — Modificadores POS (`ADD` / `REMOVE` / `REPLACE`)
 * vinculados a códigos externos del POS para ajustar demanda teórica de recetas.
 */
export const recipeModifiers = pgTable(
  "recipe_modifiers",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    name: text("name").notNull(),
    externalCode: text("external_code").notNull(),
    action: text("action").$type<RecipeModifierAction>().notNull(),
    itemId: uuid("item_id").notNull(),
    /** Solo para `REPLACE`: insumo original de la receta que se sustituye por `itemId`. */
    replaceItemId: uuid("replace_item_id"),
    quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
    unit: text("unit").notNull(),
    priceDeltaCents: integer("price_delta_cents").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyCodeUnique: uniqueIndex("recipe_modifiers_company_code_unique").on(
      table.companyId,
      table.externalCode,
    ),
    companyIdx: index("recipe_modifiers_company_idx").on(table.companyId),
  }),
);

/**
 * QSR-INV-07 (Task 13) — Reglas de empaques/desechables por canal de venta
 * (`DINE_IN`, `TAKEOUT`, `UBER`, `RAPPI`, `DIDI`, `OTHER`).
 */
export const channelPackagingRules = pgTable(
  "channel_packaging_rules",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    channel: text("channel").$type<PackagingChannel>().notNull(),
    scope: text("scope").$type<PackagingRuleScope>().notNull().default("PER_RECIPE"),
    recipeId: uuid("recipe_id"),
    category: text("category"),
    itemId: uuid("item_id").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
    unit: text("unit").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyChannelIdx: index("channel_packaging_rules_company_channel_idx").on(
      table.companyId,
      table.channel,
      table.active,
    ),
  }),
);
