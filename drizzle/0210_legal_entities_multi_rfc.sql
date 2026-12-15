-- Additive migration (Fase 4.1): Multi-RFC (legal_entities) & Group Consolidation
-- 100% additive: creates legal_entities, backfills 1 default entity per existing company,
-- adds nullable legal_entity_id + composite tenant FKs across branches, company_bank_accounts,
-- accounting_journals, accounting_openings, accounting_period_closes, and financial_periods,
-- adds is_intercompany_elimination to accounting_journals, and scopes unique indexes & triggers by legal_entity_id.

CREATE TABLE IF NOT EXISTS "public"."legal_entities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "public"."companies"("id"),
  "rfc" text,
  "razon_social" text NOT NULL,
  "regimen_fiscal" text,
  "postal_code" text,
  "is_default" boolean NOT NULL DEFAULT false,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "legal_entities_company_id_unique" UNIQUE ("company_id", "id"),
  CONSTRAINT "legal_entities_rfc_check" CHECK (
    "rfc" IS NULL OR (
      "rfc" = upper(btrim("rfc"))
      AND "rfc" ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'
    )
  ),
  CONSTRAINT "legal_entities_razon_social_check" CHECK (
    "razon_social" = btrim("razon_social")
    AND length("razon_social") BETWEEN 1 AND 200
  ),
  CONSTRAINT "legal_entities_regimen_fiscal_check" CHECK (
    "regimen_fiscal" IS NULL OR "regimen_fiscal" ~ '^[0-9]{3}$'
  ),
  CONSTRAINT "legal_entities_postal_code_check" CHECK (
    "postal_code" IS NULL OR "postal_code" ~ '^[0-9]{5}$'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "legal_entities_company_rfc_unique"
  ON "public"."legal_entities" ("company_id", "rfc")
  WHERE "rfc" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "legal_entities_company_default_unique"
  ON "public"."legal_entities" ("company_id")
  WHERE "is_default" = true;

CREATE INDEX IF NOT EXISTS "legal_entities_company_idx"
  ON "public"."legal_entities" ("company_id", "active");

ALTER TABLE "public"."legal_entities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."legal_entities" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "legal_entities_tenant" ON "public"."legal_entities";
CREATE POLICY "legal_entities_tenant" ON "public"."legal_entities"
  AS PERMISSIVE FOR ALL TO public
  USING ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid);

-- 1. Backfill 1 default legal entity per existing company
INSERT INTO "public"."legal_entities" ("company_id", "rfc", "razon_social", "is_default", "active")
SELECT
  c."id",
  CASE
    WHEN c."tax_id" IS NOT NULL AND upper(btrim(c."tax_id")) ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'
      THEN upper(btrim(c."tax_id"))
    ELSE NULL
  END,
  left(COALESCE(NULLIF(btrim(c."name"), ''), 'Razón social principal'), 200),
  true,
  true
FROM "public"."companies" c
WHERE NOT EXISTS (
  SELECT 1 FROM "public"."legal_entities" le
  WHERE le."company_id" = c."id" AND le."is_default" = true
);

-- 2. Add legal_entity_id (and is_intercompany_elimination) columns additively
ALTER TABLE "public"."branches"
  ADD COLUMN IF NOT EXISTS "legal_entity_id" uuid;

ALTER TABLE "public"."company_bank_accounts"
  ADD COLUMN IF NOT EXISTS "legal_entity_id" uuid;

ALTER TABLE "public"."accounting_journals"
  ADD COLUMN IF NOT EXISTS "legal_entity_id" uuid,
  ADD COLUMN IF NOT EXISTS "is_intercompany_elimination" boolean NOT NULL DEFAULT false;

ALTER TABLE "public"."accounting_openings"
  ADD COLUMN IF NOT EXISTS "legal_entity_id" uuid;

ALTER TABLE "public"."accounting_period_closes"
  ADD COLUMN IF NOT EXISTS "legal_entity_id" uuid;

ALTER TABLE "public"."financial_periods"
  ADD COLUMN IF NOT EXISTS "legal_entity_id" uuid;

-- 3. Composite FKs to legal_entities (tenant-safe)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_legal_entity_company_fk') THEN
    ALTER TABLE "public"."branches"
      ADD CONSTRAINT "branches_legal_entity_company_fk"
      FOREIGN KEY ("company_id", "legal_entity_id")
      REFERENCES "public"."legal_entities" ("company_id", "id");
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_bank_accounts_legal_entity_fk') THEN
    ALTER TABLE "public"."company_bank_accounts"
      ADD CONSTRAINT "company_bank_accounts_legal_entity_fk"
      FOREIGN KEY ("company_id", "legal_entity_id")
      REFERENCES "public"."legal_entities" ("company_id", "id");
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounting_journals_legal_entity_fk') THEN
    ALTER TABLE "public"."accounting_journals"
      ADD CONSTRAINT "accounting_journals_legal_entity_fk"
      FOREIGN KEY ("company_id", "legal_entity_id")
      REFERENCES "public"."legal_entities" ("company_id", "id");
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounting_openings_legal_entity_fk') THEN
    ALTER TABLE "public"."accounting_openings"
      ADD CONSTRAINT "accounting_openings_legal_entity_fk"
      FOREIGN KEY ("company_id", "legal_entity_id")
      REFERENCES "public"."legal_entities" ("company_id", "id");
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounting_period_closes_legal_entity_fk') THEN
    ALTER TABLE "public"."accounting_period_closes"
      ADD CONSTRAINT "accounting_period_closes_legal_entity_fk"
      FOREIGN KEY ("company_id", "legal_entity_id")
      REFERENCES "public"."legal_entities" ("company_id", "id");
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_periods_legal_entity_fk') THEN
    ALTER TABLE "public"."financial_periods"
      ADD CONSTRAINT "financial_periods_legal_entity_fk"
      FOREIGN KEY ("company_id", "legal_entity_id")
      REFERENCES "public"."legal_entities" ("company_id", "id");
  END IF;
END $$;

-- 4. Backfill legal_entity_id to company default entity (safely bypassing immutability triggers during one-time backfill)
UPDATE "public"."branches" b
SET "legal_entity_id" = le."id"
FROM "public"."legal_entities" le
WHERE le."company_id" = b."company_id"
  AND le."is_default" = true
  AND b."legal_entity_id" IS NULL;

UPDATE "public"."company_bank_accounts" ba
SET "legal_entity_id" = le."id"
FROM "public"."legal_entities" le
WHERE le."company_id" = ba."company_id"
  AND le."is_default" = true
  AND ba."legal_entity_id" IS NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_journals_validate') THEN
    ALTER TABLE "public"."accounting_journals" DISABLE TRIGGER "accounting_journals_validate";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_journals_opening_validate') THEN
    ALTER TABLE "public"."accounting_journals" DISABLE TRIGGER "accounting_journals_opening_validate";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_journals_rule_validate') THEN
    ALTER TABLE "public"."accounting_journals" DISABLE TRIGGER "accounting_journals_rule_validate";
  END IF;
END $$;

UPDATE "public"."accounting_journals" j
SET "legal_entity_id" = le."id"
FROM "public"."legal_entities" le
WHERE le."company_id" = j."company_id"
  AND le."is_default" = true
  AND j."legal_entity_id" IS NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_journals_validate') THEN
    ALTER TABLE "public"."accounting_journals" ENABLE TRIGGER "accounting_journals_validate";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_journals_opening_validate') THEN
    ALTER TABLE "public"."accounting_journals" ENABLE TRIGGER "accounting_journals_opening_validate";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_journals_rule_validate') THEN
    ALTER TABLE "public"."accounting_journals" ENABLE TRIGGER "accounting_journals_rule_validate";
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_openings_validate') THEN
    ALTER TABLE "public"."accounting_openings" DISABLE TRIGGER "accounting_openings_validate";
  END IF;
END $$;

UPDATE "public"."accounting_openings" o
SET "legal_entity_id" = le."id"
FROM "public"."legal_entities" le
WHERE le."company_id" = o."company_id"
  AND le."is_default" = true
  AND o."legal_entity_id" IS NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_openings_validate') THEN
    ALTER TABLE "public"."accounting_openings" ENABLE TRIGGER "accounting_openings_validate";
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'financial_periods_close_validate') THEN
    ALTER TABLE "public"."financial_periods" DISABLE TRIGGER "financial_periods_close_validate";
  END IF;
END $$;

UPDATE "public"."financial_periods" fp
SET "legal_entity_id" = le."id"
FROM "public"."legal_entities" le
WHERE le."company_id" = fp."company_id"
  AND le."is_default" = true
  AND fp."legal_entity_id" IS NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'financial_periods_close_validate') THEN
    ALTER TABLE "public"."financial_periods" ENABLE TRIGGER "financial_periods_close_validate";
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_period_closes_validate') THEN
    ALTER TABLE "public"."accounting_period_closes" DISABLE TRIGGER "accounting_period_closes_validate";
  END IF;
END $$;

UPDATE "public"."accounting_period_closes" pc
SET "legal_entity_id" = le."id"
FROM "public"."legal_entities" le
WHERE le."company_id" = pc."company_id"
  AND le."is_default" = true
  AND pc."legal_entity_id" IS NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'accounting_period_closes_validate') THEN
    ALTER TABLE "public"."accounting_period_closes" ENABLE TRIGGER "accounting_period_closes_validate";
  END IF;
END $$;

-- 5. Indexes & Multi-RFC unique constraints
CREATE INDEX IF NOT EXISTS "branches_legal_entity_idx"
  ON "public"."branches" ("company_id", "legal_entity_id");

CREATE INDEX IF NOT EXISTS "company_bank_accounts_legal_entity_idx"
  ON "public"."company_bank_accounts" ("company_id", "legal_entity_id");

CREATE INDEX IF NOT EXISTS "accounting_journals_legal_entity_idx"
  ON "public"."accounting_journals" ("company_id", "legal_entity_id", "status", "accounting_date");

DROP INDEX IF EXISTS "public"."accounting_openings_company_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_openings_company_entity_unique"
  ON "public"."accounting_openings" ("company_id", "legal_entity_id")
  WHERE "legal_entity_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_openings_company_null_entity_unique"
  ON "public"."accounting_openings" ("company_id")
  WHERE "legal_entity_id" IS NULL;

DROP INDEX IF EXISTS "public"."accounting_period_closes_version_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_period_closes_version_unique"
  ON "public"."accounting_period_closes" ("company_id", "legal_entity_id", "year", "month", "version")
  WHERE "legal_entity_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_period_closes_version_null_entity_unique"
  ON "public"."accounting_period_closes" ("company_id", "year", "month", "version")
  WHERE "legal_entity_id" IS NULL;

DROP INDEX IF EXISTS "public"."accounting_period_closes_active_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_period_closes_active_unique"
  ON "public"."accounting_period_closes" ("company_id", "legal_entity_id", "year", "month")
  WHERE "status" = 'ACTIVE' AND "legal_entity_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_period_closes_active_null_entity_unique"
  ON "public"."accounting_period_closes" ("company_id", "year", "month")
  WHERE "status" = 'ACTIVE' AND "legal_entity_id" IS NULL;

DROP INDEX IF EXISTS "public"."financial_periods_company_year_month_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "financial_periods_company_entity_year_month_unique"
  ON "public"."financial_periods" ("company_id", "legal_entity_id", "year", "month")
  WHERE "legal_entity_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "financial_periods_company_null_entity_year_month_unique"
  ON "public"."financial_periods" ("company_id", "year", "month")
  WHERE "legal_entity_id" IS NULL;

DROP INDEX IF EXISTS "public"."accounting_journals_annual_close_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "accounting_journals_annual_close_unique"
  ON "public"."accounting_journals" ("company_id", "legal_entity_id", "source_id")
  WHERE "source_type" = 'ANNUAL_CLOSE' AND "status" = 'POSTED';

-- Allow ANNUAL_CLOSE journals without event_type/recognition rule (same pattern as OPENING)
ALTER TABLE "public"."accounting_journals"
  DROP CONSTRAINT IF EXISTS "accounting_journals_source_check";
ALTER TABLE "public"."accounting_journals"
  ADD CONSTRAINT "accounting_journals_source_check" CHECK (
    num_nonnulls("source_type", "source_id", "source_version", "event_type") IN (0, 4)
    OR ("source_type" IN ('OPENING', 'ANNUAL_CLOSE') AND "source_id" IS NOT NULL
      AND "source_version" IS NOT NULL AND "event_type" IS NULL)
  );

-- 6. Update guard trigger functions to scope by legal_entity_id
CREATE OR REPLACE FUNCTION "public"."accounting_journals_guard"() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  debit_total numeric;
  credit_total numeric;
  line_count integer;
  invalid_account text;
  branch_entity_id uuid;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Journal changes require READ COMMITTED' USING ERRCODE = '0A000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(OLD.company_id::text, 505));
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text, 505));
    IF NEW.branch_id IS NOT NULL THEN
      SELECT b.legal_entity_id INTO branch_entity_id
      FROM "public"."branches" b
      WHERE b.id = NEW.branch_id AND b.company_id = NEW.company_id AND coalesce(b.active, true);
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Journal branch must be active in this company' USING ERRCODE = '23514';
      END IF;
      IF NEW.legal_entity_id IS NOT NULL AND branch_entity_id IS NOT NULL AND NEW.legal_entity_id <> branch_entity_id THEN
        RAISE EXCEPTION 'Journal branch does not belong to the selected legal entity' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM "public"."financial_periods" p
      WHERE p.company_id = NEW.company_id
        AND p.year = extract(year FROM NEW.accounting_date)
        AND p.month = extract(month FROM NEW.accounting_date)
        AND p.status = 'CLOSED'
        AND (NEW.legal_entity_id IS NULL OR p.legal_entity_id IS NOT DISTINCT FROM NEW.legal_entity_id)) THEN
      RAISE EXCEPTION 'Financial period is closed' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' AND EXISTS (SELECT 1 FROM "public"."financial_periods" p
    WHERE p.company_id = OLD.company_id
      AND p.year = extract(year FROM OLD.accounting_date)
      AND p.month = extract(month FROM OLD.accounting_date)
      AND p.status = 'CLOSED'
      AND (OLD.legal_entity_id IS NULL OR p.legal_entity_id IS NOT DISTINCT FROM OLD.legal_entity_id)) THEN
    RAISE EXCEPTION 'Financial period is closed' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Journals must be created as drafts' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Posted journals cannot be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF (OLD.id, OLD.company_id) IS DISTINCT FROM (NEW.id, NEW.company_id) THEN
    RAISE EXCEPTION 'Journal identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF (OLD.source_type, OLD.source_id, OLD.source_version, OLD.event_type)
    IS DISTINCT FROM (NEW.source_type, NEW.source_id, NEW.source_version, NEW.event_type) THEN
    RAISE EXCEPTION 'Journal source is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.reversal_of_id IS DISTINCT FROM NEW.reversal_of_id THEN
    RAISE EXCEPTION 'Journal reversal link is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <= OLD.version THEN
    RAISE EXCEPTION 'Journal version must grow on every edit' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'POSTED' THEN
    RAISE EXCEPTION 'Posted journals are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'POSTED' THEN
    IF NEW.number IS NULL OR NEW.posted_at IS NULL OR NEW.posted_by IS NULL THEN
      RAISE EXCEPTION 'Posted journal requires number, actor and timestamp' USING ERRCODE = '23514';
    END IF;
    SELECT count(*), coalesce(sum(l.debit_cents), 0), coalesce(sum(l.credit_cents), 0)
      INTO line_count, debit_total, credit_total
      FROM "public"."accounting_journal_lines" l
      WHERE l.company_id = NEW.company_id AND l.journal_id = NEW.id;
    IF line_count < 2 THEN
      RAISE EXCEPTION 'Journal needs at least two lines to post' USING ERRCODE = '23514';
    END IF;
    IF debit_total <> credit_total THEN
      RAISE EXCEPTION 'Journal debits and credits differ' USING ERRCODE = '23514';
    END IF;
    IF debit_total > 9007199254740991 THEN
      RAISE EXCEPTION 'Journal total exceeds the safe integer range' USING ERRCODE = '23514';
    END IF;
    SELECT a.code INTO invalid_account
      FROM "public"."accounting_accounts" a
      WHERE a.company_id = NEW.company_id
        AND a.id IN (SELECT l.account_id FROM "public"."accounting_journal_lines" l
          WHERE l.company_id = NEW.company_id AND l.journal_id = NEW.id)
        AND (NOT a.active OR NOT a.postable
          OR a.valid_from > NEW.accounting_date
          OR (a.valid_to IS NOT NULL AND a.valid_to < NEW.accounting_date))
      LIMIT 1;
    IF invalid_account IS NOT NULL THEN
      RAISE EXCEPTION 'Journal account % is not active, postable or valid at the accounting date', invalid_account
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "public"."accounting_journal_lines_guard"() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  parent_status text;
  parent_date date;
  parent_legal_entity_id uuid;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Journal changes require READ COMMITTED' USING ERRCODE = '0A000';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.id, OLD.company_id, OLD.journal_id)
    IS DISTINCT FROM (NEW.id, NEW.company_id, NEW.journal_id) THEN
    RAISE EXCEPTION 'Journal line identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(OLD.company_id::text, 505));
    SELECT j.status, j.accounting_date, j.legal_entity_id INTO parent_status, parent_date, parent_legal_entity_id
      FROM "public"."accounting_journals" j
      WHERE j.company_id = OLD.company_id AND j.id = OLD.journal_id FOR UPDATE;
    IF FOUND AND parent_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Posted journal lines are immutable' USING ERRCODE = '23514';
    END IF;
    IF FOUND AND EXISTS (SELECT 1 FROM "public"."financial_periods" p
      WHERE p.company_id = OLD.company_id AND p.year = extract(year FROM parent_date)
        AND p.month = extract(month FROM parent_date) AND p.status = 'CLOSED'
        AND (parent_legal_entity_id IS NULL OR p.legal_entity_id IS NOT DISTINCT FROM parent_legal_entity_id)) THEN
      RAISE EXCEPTION 'Financial period is closed' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text, 505));
  SELECT j.status, j.accounting_date, j.legal_entity_id INTO parent_status, parent_date, parent_legal_entity_id
    FROM "public"."accounting_journals" j
    WHERE j.company_id = NEW.company_id AND j.id = NEW.journal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Journal line requires its journal in the same company' USING ERRCODE = '23503';
  END IF;
  IF parent_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Posted journal lines are immutable' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "public"."financial_periods" p
    WHERE p.company_id = NEW.company_id AND p.year = extract(year FROM parent_date)
      AND p.month = extract(month FROM parent_date) AND p.status = 'CLOSED'
      AND (parent_legal_entity_id IS NULL OR p.legal_entity_id IS NOT DISTINCT FROM parent_legal_entity_id)) THEN
    RAISE EXCEPTION 'Financial period is closed' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "public"."accounting_accounts" a
    WHERE a.company_id = NEW.company_id AND a.id = NEW.account_id AND a.active AND a.postable) THEN
    RAISE EXCEPTION 'Journal line account must be active and postable' USING ERRCODE = '23514';
  END IF;
  IF NEW.cost_center_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "public"."cost_centers" c
      WHERE c.company_id = NEW.company_id AND c.id = NEW.cost_center_id AND c.active
  ) THEN
    RAISE EXCEPTION 'Journal line cost center must be active in this company' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "public"."accounting_openings_guard"() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  linked "public"."accounting_journals"%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Opening changes require READ COMMITTED' USING ERRCODE = '0A000';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'The opening is immutable; correct it with a journal reversal' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text, 508));
  SELECT * INTO linked FROM "public"."accounting_journals" j
    WHERE j.company_id = NEW.company_id AND j.id = NEW.journal_id;
  IF linked.id IS NULL THEN
    RAISE EXCEPTION 'Opening journal not found in this company' USING ERRCODE = '23503';
  END IF;
  IF linked.source_type IS DISTINCT FROM 'OPENING' OR linked.accounting_date <> NEW.opening_date THEN
    RAISE EXCEPTION 'The opening needs a journal sourced as OPENING and dated as the opening'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.legal_entity_id IS NOT NULL AND linked.legal_entity_id IS DISTINCT FROM NEW.legal_entity_id THEN
    RAISE EXCEPTION 'Opening journal legal entity must match opening legal entity' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "public"."accounting_journals" j
    WHERE j.company_id = NEW.company_id AND j.id <> NEW.journal_id AND j.status = 'POSTED'
      AND j.accounting_date <= NEW.opening_date
      AND (NEW.legal_entity_id IS NULL OR j.legal_entity_id IS NOT DISTINCT FROM NEW.legal_entity_id)) THEN
    RAISE EXCEPTION 'The opening cannot overlap posted journals on or before its date'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "public"."accounting_journals_opening_guard"() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  opening "public"."accounting_openings"%ROWTYPE;
BEGIN
  SELECT * INTO opening FROM "public"."accounting_openings" o
    WHERE o.company_id = NEW.company_id AND o.journal_id = NEW.id;
  IF opening.id IS NULL THEN
    IF EXISTS (SELECT 1 FROM "public"."accounting_openings" o
      WHERE o.company_id = NEW.company_id AND o.opening_date >= NEW.accounting_date
        AND (NEW.legal_entity_id IS NULL OR o.legal_entity_id IS NOT DISTINCT FROM NEW.legal_entity_id)) THEN
      RAISE EXCEPTION 'Journals cannot be dated on or before the opening' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status <> 'POSTED' THEN
    RETURN NEW;
  END IF;
  IF opening.opening_date <> NEW.accounting_date THEN
    RAISE EXCEPTION 'The opening journal date must match the opening date' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "public"."accounting_journals" j
    WHERE j.company_id = NEW.company_id AND j.id <> NEW.id AND j.status = 'POSTED'
      AND j.accounting_date <= opening.opening_date
      AND (opening.legal_entity_id IS NULL OR j.legal_entity_id IS NOT DISTINCT FROM opening.legal_entity_id)) THEN
    RAISE EXCEPTION 'The opening cannot overlap posted journals on or before its date'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "public"."accounting_period_closes_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  month_start date;
  month_end date;
  next_version integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'El cierre contable requiere READ COMMITTED' USING ERRCODE = '0A000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las versiones de cierre contable son inmutables y no pueden eliminarse' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text, 505));
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'Una nueva versión de cierre debe crearse como ACTIVE' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "public"."financial_periods" p
      WHERE p.id = NEW.period_id AND p.company_id = NEW.company_id AND p.year = NEW.year AND p.month = NEW.month
        AND p.legal_entity_id IS NOT DISTINCT FROM NEW.legal_entity_id
    ) THEN
      RAISE EXCEPTION 'El cierre contable no corresponde al periodo financiero indicado' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "public"."users" u
      WHERE u.id = NEW.closed_by AND u.company_id = NEW.company_id AND u.active AND u.deleted_at IS NULL
        AND u.role IN ('OWNER', 'ADMIN', 'SUPER_ADMIN')
    ) THEN
      RAISE EXCEPTION 'Actor no autorizado para cerrar el periodo contable' USING ERRCODE = '23514';
    END IF;
    SELECT coalesce(max(c.version), 0) + 1 INTO next_version
      FROM "public"."accounting_period_closes" c
      WHERE c.company_id = NEW.company_id
        AND c.legal_entity_id IS NOT DISTINCT FROM NEW.legal_entity_id
        AND c.year = NEW.year AND c.month = NEW.month;
    IF NEW.version <> next_version THEN
      RAISE EXCEPTION 'La versión de cierre debe ser consecutiva (esperada %, recibida %)', next_version, NEW.version USING ERRCODE = '23514';
    END IF;
    month_start := make_date(NEW.year, NEW.month, 1);
    month_end := (month_start + interval '1 month - 1 day')::date;
    IF EXISTS (
      SELECT 1 FROM "public"."accounting_journals" j
      WHERE j.company_id = NEW.company_id AND j.status = 'DRAFT'
        AND j.accounting_date BETWEEN month_start AND month_end
        AND (NEW.legal_entity_id IS NULL OR j.legal_entity_id IS NOT DISTINCT FROM NEW.legal_entity_id)
    ) THEN
      RAISE EXCEPTION 'Existen pólizas en borrador dentro del periodo que impiden el cierre' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "public"."accounting_events" e
      LEFT JOIN "public"."branches" b ON b.id = e.branch_id AND b.company_id = e.company_id
      WHERE e.company_id = NEW.company_id AND e.status = 'PENDING'
        AND (
          (e.accounting_date IS NOT NULL AND e.accounting_date BETWEEN month_start AND month_end)
          OR (e.accounting_date IS NULL AND e.created_at < (month_end + interval '1 day'))
        )
        AND (
          NEW.legal_entity_id IS NULL
          OR (e.branch_id IS NOT NULL AND b.legal_entity_id IS NOT DISTINCT FROM NEW.legal_entity_id)
          OR (e.branch_id IS NULL AND EXISTS (
            SELECT 1 FROM "public"."legal_entities" le
            WHERE le.id = NEW.legal_entity_id AND le.company_id = NEW.company_id AND le.is_default = true
          ))
        )
    ) THEN
      RAISE EXCEPTION 'Existen eventos contables pendientes en el periodo que impiden el cierre' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status <> 'ACTIVE' OR NEW.status <> 'SUPERSEDED' THEN
    RAISE EXCEPTION 'Las versiones de cierre contable solo pueden pasar de ACTIVE a SUPERSEDED al reabrir' USING ERRCODE = '23514';
  END IF;
  IF (OLD.id, OLD.company_id, OLD.legal_entity_id, OLD.period_id, OLD.year, OLD.month, OLD.version,
      OLD.journal_count, OLD.max_journal_number, OLD.total_debit_cents, OLD.total_credit_cents,
      OLD.trial_balance, OLD.pnl_snapshot, OLD.closed_by, OLD.closed_at)
    IS DISTINCT FROM
     (NEW.id, NEW.company_id, NEW.legal_entity_id, NEW.period_id, NEW.year, NEW.month, NEW.version,
      NEW.journal_count, NEW.max_journal_number, NEW.total_debit_cents, NEW.total_credit_cents,
      NEW.trial_balance, NEW.pnl_snapshot, NEW.closed_by, NEW.closed_at) THEN
    RAISE EXCEPTION 'El contenido congelado de una versión de cierre es inmutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "public"."users" u
    WHERE u.id = NEW.reopened_by AND u.company_id = NEW.company_id AND u.active AND u.deleted_at IS NULL
      AND u.role IN ('OWNER', 'SUPER_ADMIN')
  ) THEN
    RAISE EXCEPTION 'Se requiere permiso de reapertura contable (OWNER o SUPER_ADMIN activo)' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "public"."financial_periods_close_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Los cambios de periodo financiero requieren READ COMMITTED' USING ERRCODE = '0A000';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text, 505));
  IF TG_OP = 'UPDATE' AND OLD.status = 'CLOSED' AND NEW.status = 'OPEN' THEN
    IF EXISTS (
      SELECT 1 FROM "public"."accounting_period_closes" c
      WHERE c.company_id = NEW.company_id
        AND c.legal_entity_id IS NOT DISTINCT FROM NEW.legal_entity_id
        AND c.year = NEW.year AND c.month = NEW.month AND c.status = 'ACTIVE'
    ) THEN
      IF NEW.reopened_by IS NULL OR length(btrim(coalesce(NEW.reopen_reason, ''))) < 5 THEN
        RAISE EXCEPTION 'La reapertura de un periodo cerrado requiere actor y motivo explícito' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON "public"."legal_entities" TO pulso_app;
    GRANT SELECT (id, company_id, active, legal_entity_id) ON "public"."branches" TO pulso_app;
    GRANT SELECT (company_id, legal_entity_id, year, month, status) ON "public"."financial_periods" TO pulso_app;
  END IF;
END $$;
