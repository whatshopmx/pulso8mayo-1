-- Additive migration (Fase 3.1): infonavit_obrero_cents on payroll_payslips, accounting_employer_tax_facts table (RLS), and employer tax event types.
ALTER TABLE public.payroll_payslips
  ADD COLUMN IF NOT EXISTS infonavit_obrero_cents integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.accounting_employer_tax_facts (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  imss_registro_patronal text,
  year integer NOT NULL,
  month integer NOT NULL,
  accounting_date date NOT NULL,
  source_document_ref text NOT NULL,
  imss_employer_cents bigint NOT NULL DEFAULT 0,
  rcv_cents bigint NOT NULL DEFAULT 0,
  infonavit_employer_cents bigint NOT NULL DEFAULT 0,
  isn_cents bigint NOT NULL DEFAULT 0,
  total_cents bigint NOT NULL,
  status text NOT NULL DEFAULT 'PROVISIONED',
  provision_event_id uuid REFERENCES public.accounting_events(id),
  provision_journal_id uuid,
  payment_event_id uuid REFERENCES public.accounting_events(id),
  payment_journal_id uuid,
  paid_at date,
  payment_bank_account_id uuid REFERENCES public.company_bank_accounts(id),
  payment_reference text,
  declared_by text NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounting_employer_tax_period_check
    CHECK (year BETWEEN 2000 AND 2100 AND month BETWEEN 1 AND 12),
  CONSTRAINT accounting_employer_tax_amounts_check
    CHECK (
      imss_employer_cents >= 0
      AND rcv_cents >= 0
      AND infonavit_employer_cents >= 0
      AND isn_cents >= 0
      AND total_cents > 0
      AND total_cents = imss_employer_cents + rcv_cents + infonavit_employer_cents + isn_cents
    ),
  CONSTRAINT accounting_employer_tax_status_check
    CHECK (status IN ('PROVISIONED', 'PAID')),
  CONSTRAINT accounting_employer_tax_doc_ref_check
    CHECK (source_document_ref = btrim(source_document_ref) AND length(source_document_ref) BETWEEN 3 AND 160)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS accounting_employer_tax_unique
  ON public.accounting_employer_tax_facts (company_id, branch_id, year, month, source_document_ref);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS accounting_employer_tax_period_idx
  ON public.accounting_employer_tax_facts (company_id, year, month);
--> statement-breakpoint
ALTER TABLE public.accounting_employer_tax_facts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'accounting_employer_tax_facts'
      AND policyname = 'accounting_employer_tax_facts_tenant') THEN
    CREATE POLICY accounting_employer_tax_facts_tenant
      ON public.accounting_employer_tax_facts
      FOR ALL TO public
      USING (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE public.accounting_events
  DROP CONSTRAINT IF EXISTS accounting_events_source_check;
--> statement-breakpoint
ALTER TABLE public.accounting_events
  ADD CONSTRAINT accounting_events_source_check CHECK (
    (source_type = 'OPERATING_EXPENSE' AND event_type = 'EXPENSE_RECOGNIZED')
    OR (source_type = 'EXPENSE_PAYMENT' AND event_type = 'EXPENSE_PAYMENT')
    OR (source_type = 'DAILY_SALES_CUT' AND event_type = 'SALE_RECOGNIZED')
    OR (source_type = 'SALES_REFUND' AND event_type = 'SALE_REFUNDED')
    OR (source_type = 'GATEWAY_SETTLEMENT' AND event_type = 'SETTLEMENT_RECOGNIZED')
    OR (source_type = 'RECEIVING_REPORT' AND event_type = 'PURCHASE_RECEIVED')
    OR (source_type = 'PURCHASE_INVOICE' AND event_type = 'PURCHASE_INVOICED')
    OR (source_type = 'PURCHASE_CREDIT' AND event_type = 'PURCHASE_CREDITED')
    OR (source_type = 'INVOICE_PAYMENT' AND event_type = 'INVOICE_PAID')
    OR (source_type = 'PAYROLL_PAYSLIP' AND event_type = 'PAYROLL_RECOGNIZED')
    OR (source_type = 'PAYROLL_PAYMENT' AND event_type = 'PAYROLL_PAID')
    OR (source_type = 'EMPLOYER_TAX_PROVISION' AND event_type = 'PAYROLL_EMPLOYER_PROVISION')
    OR (source_type = 'EMPLOYER_TAX_PAYMENT' AND event_type = 'EMPLOYER_TAX_PAID')
    OR (source_type = 'PETTY_CASH_OUT' AND event_type = 'PETTY_CASH_EXPENSE')
    OR (source_type = 'PETTY_CASH_REPLENISHMENT' AND event_type = 'PETTY_CASH_REPLENISHED')
    OR (source_type = 'SERVICE_ORDER' AND event_type = 'SERVICE_ORDER_RECOGNIZED')
    OR (source_type = 'SERVICE_ORDER_PAYMENT' AND event_type = 'SERVICE_ORDER_PAID')
    OR (source_type = 'INVENTORY_MOVEMENT' AND event_type IN (
      'INVENTORY_USED',
      'INVENTORY_USAGE_RETURNED',
      'INVENTORY_WASTED',
      'INVENTORY_SHIPPED',
      'INVENTORY_RECEIVED',
      'INVENTORY_TRANSIT_WASTED'
    ))
  );
