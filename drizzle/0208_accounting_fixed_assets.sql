-- Additive migration (Fase 3.2): fixed assets catalog and idempotent monthly depreciation runs with RLS.
CREATE TABLE IF NOT EXISTS public.accounting_fixed_assets (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  name text NOT NULL,
  category text NOT NULL,
  acquisition_date date NOT NULL,
  acquisition_cost_cents bigint NOT NULL,
  useful_life_months integer NOT NULL,
  monthly_depreciation_cents bigint NOT NULL,
  asset_account_id uuid NOT NULL,
  accumulated_dep_account_id uuid NOT NULL,
  expense_account_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL REFERENCES public.users(id),
  updated_by text NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounting_fixed_assets_company_id_unique UNIQUE (company_id, id),
  CONSTRAINT accounting_fixed_assets_asset_acc_fk
    FOREIGN KEY (company_id, asset_account_id)
    REFERENCES public.accounting_accounts (company_id, id),
  CONSTRAINT accounting_fixed_assets_accum_acc_fk
    FOREIGN KEY (company_id, accumulated_dep_account_id)
    REFERENCES public.accounting_accounts (company_id, id),
  CONSTRAINT accounting_fixed_assets_exp_acc_fk
    FOREIGN KEY (company_id, expense_account_id)
    REFERENCES public.accounting_accounts (company_id, id),
  CONSTRAINT accounting_fixed_assets_category_check
    CHECK (category IN ('KITCHEN_EQUIPMENT', 'FURNITURE', 'LEASEHOLD_IMPROVEMENTS', 'POS_IT')),
  CONSTRAINT accounting_fixed_assets_name_check
    CHECK (name = btrim(name) AND length(name) BETWEEN 2 AND 160),
  CONSTRAINT accounting_fixed_assets_amounts_check
    CHECK (acquisition_cost_cents > 0 AND useful_life_months BETWEEN 1 AND 600
      AND monthly_depreciation_cents > 0 AND monthly_depreciation_cents <= acquisition_cost_cents)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS accounting_fixed_assets_branch_idx
  ON public.accounting_fixed_assets (company_id, branch_id, active);
--> statement-breakpoint
ALTER TABLE public.accounting_fixed_assets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'accounting_fixed_assets'
      AND policyname = 'accounting_fixed_assets_tenant') THEN
    CREATE POLICY accounting_fixed_assets_tenant
      ON public.accounting_fixed_assets
      FOR ALL TO public
      USING (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.accounting_depreciation_runs (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  asset_id uuid NOT NULL,
  year integer NOT NULL,
  month integer NOT NULL,
  amount_cents bigint NOT NULL,
  journal_id uuid NOT NULL,
  created_by text NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounting_depreciation_runs_asset_fk
    FOREIGN KEY (company_id, asset_id)
    REFERENCES public.accounting_fixed_assets (company_id, id)
    ON DELETE CASCADE,
  CONSTRAINT accounting_depreciation_runs_journal_fk
    FOREIGN KEY (company_id, journal_id)
    REFERENCES public.accounting_journals (company_id, id)
    ON DELETE CASCADE,
  CONSTRAINT accounting_depreciation_runs_period_check
    CHECK (year BETWEEN 2000 AND 2100 AND month BETWEEN 1 AND 12 AND amount_cents > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS accounting_depreciation_runs_asset_period_unique
  ON public.accounting_depreciation_runs (company_id, asset_id, year, month);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS accounting_depreciation_runs_period_idx
  ON public.accounting_depreciation_runs (company_id, year, month);
--> statement-breakpoint
ALTER TABLE public.accounting_depreciation_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'accounting_depreciation_runs'
      AND policyname = 'accounting_depreciation_runs_tenant') THEN
    CREATE POLICY accounting_depreciation_runs_tenant
      ON public.accounting_depreciation_runs
      FOR ALL TO public
      USING (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
