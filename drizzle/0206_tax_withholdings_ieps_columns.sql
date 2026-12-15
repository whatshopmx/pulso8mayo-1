-- Additive migration (Fase 2.3): ISR/IVA withholdings and IEPS columns on operating_expenses, service_orders, and invoices.
ALTER TABLE public.operating_expenses
  ADD COLUMN IF NOT EXISTS isr_withheld_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS iva_withheld_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ieps_cents integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS isr_withheld_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS iva_withheld_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ieps_cents integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS isr_withheld_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS iva_withheld_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ieps_cents integer NOT NULL DEFAULT 0;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.operating_expenses'::regclass AND conname = 'operating_expenses_withholdings_nonneg_check') THEN
    ALTER TABLE public.operating_expenses ADD CONSTRAINT operating_expenses_withholdings_nonneg_check
      CHECK (isr_withheld_cents >= 0 AND iva_withheld_cents >= 0 AND ieps_cents >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.service_orders'::regclass AND conname = 'service_orders_withholdings_nonneg_check') THEN
    ALTER TABLE public.service_orders ADD CONSTRAINT service_orders_withholdings_nonneg_check
      CHECK (isr_withheld_cents >= 0 AND iva_withheld_cents >= 0 AND ieps_cents >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.invoices'::regclass AND conname = 'invoices_withholdings_nonneg_check') THEN
    ALTER TABLE public.invoices ADD CONSTRAINT invoices_withholdings_nonneg_check
      CHECK (isr_withheld_cents >= 0 AND iva_withheld_cents >= 0 AND ieps_cents >= 0);
  END IF;
END $$;
