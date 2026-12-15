-- Additive migration (Fase 1.3): N:M CFDI (UUID) traceability table for accounting journals with RLS.
CREATE TABLE IF NOT EXISTS public.accounting_journal_cfdis (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  journal_id uuid NOT NULL,
  cfdi_uuid text NOT NULL,
  rfc_emisor text,
  rfc_receptor text,
  total_cents bigint NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'MXN',
  source_table text NOT NULL,
  source_record_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounting_journal_cfdis_journal_fk
    FOREIGN KEY (company_id, journal_id)
    REFERENCES public.accounting_journals (company_id, id)
    ON DELETE CASCADE,
  CONSTRAINT accounting_journal_cfdis_uuid_check
    CHECK (cfdi_uuid = lower(btrim(cfdi_uuid))
      AND cfdi_uuid ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  CONSTRAINT accounting_journal_cfdis_total_check
    CHECK (total_cents >= 0 AND total_cents <= 9007199254740991),
  CONSTRAINT accounting_journal_cfdis_currency_check
    CHECK (currency = upper(btrim(currency)) AND length(currency) = 3),
  CONSTRAINT accounting_journal_cfdis_source_check
    CHECK (source_table = btrim(source_table) AND length(source_table) BETWEEN 1 AND 80
      AND source_record_id = btrim(source_record_id) AND length(source_record_id) BETWEEN 1 AND 120)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS accounting_journal_cfdis_unique
  ON public.accounting_journal_cfdis (company_id, journal_id, cfdi_uuid);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS accounting_journal_cfdis_journal_idx
  ON public.accounting_journal_cfdis (company_id, journal_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS accounting_journal_cfdis_uuid_idx
  ON public.accounting_journal_cfdis (company_id, cfdi_uuid);
--> statement-breakpoint
ALTER TABLE public.accounting_journal_cfdis ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'accounting_journal_cfdis'
      AND policyname = 'accounting_journal_cfdis_tenant') THEN
    CREATE POLICY accounting_journal_cfdis_tenant
      ON public.accounting_journal_cfdis
      FOR ALL TO public
      USING (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
