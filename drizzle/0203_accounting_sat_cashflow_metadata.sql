-- Additive migration (Fase 1.1): SAT Anexo 24 grouping code and explicit cash flow role on accounting_accounts.
ALTER TABLE public.accounting_accounts
  ADD COLUMN IF NOT EXISTS sat_group_code text,
  ADD COLUMN IF NOT EXISTS cash_flow_role text;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.accounting_accounts'::regclass
      AND conname = 'accounting_accounts_sat_group_code_check') THEN
    ALTER TABLE public.accounting_accounts ADD CONSTRAINT accounting_accounts_sat_group_code_check
      CHECK (sat_group_code IS NULL OR sat_group_code ~ '^\d{3}(\.\d{2})?$');
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.accounting_accounts'::regclass
      AND conname = 'accounting_accounts_cash_flow_role_check') THEN
    ALTER TABLE public.accounting_accounts ADD CONSTRAINT accounting_accounts_cash_flow_role_check
      CHECK (cash_flow_role IS NULL OR cash_flow_role IN ('CASH','OPERATING','INVESTING','FINANCING','NONE'));
  END IF;
END $$;
