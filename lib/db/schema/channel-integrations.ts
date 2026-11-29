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
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies, inventoryItems, recipes } from "./core";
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
    recipeId: uuid("recipe_id").references(() => recipes.id),
    inventoryItemId: uuid("inventory_item_id").references(() => inventoryItems.id),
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
