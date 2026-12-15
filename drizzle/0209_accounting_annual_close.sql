-- Additive migration (Fase 3.3): idempotent annual closing journal guard.
CREATE UNIQUE INDEX IF NOT EXISTS accounting_journals_annual_close_unique
  ON public.accounting_journals (company_id, source_id)
  WHERE source_type = 'ANNUAL_CLOSE' AND status = 'POSTED';
