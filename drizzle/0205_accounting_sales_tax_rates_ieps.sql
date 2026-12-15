-- Additive migration (Fase 2.1): 0% rate, exempt revenue, and IEPS columns on accounting_sales_documents.
ALTER TABLE public.accounting_sales_documents
  ADD COLUMN IF NOT EXISTS revenue_zero_rate_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS revenue_exempt_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ieps_cents integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE public.accounting_sales_documents
  DROP CONSTRAINT IF EXISTS accounting_sales_amounts_check;
--> statement-breakpoint
ALTER TABLE public.accounting_sales_documents
  ADD CONSTRAINT accounting_sales_amounts_check CHECK (
    total_cents > 0
    AND cash_cents >= 0
    AND card_cents >= 0
    AND platform_cents >= 0
    AND other_cents >= 0
    AND revenue_cents >= 0
    AND revenue_zero_rate_cents >= 0
    AND revenue_exempt_cents >= 0
    AND discount_cents >= 0
    AND (revenue_cents::bigint + revenue_zero_rate_cents + revenue_exempt_cents) >= discount_cents
    AND tax_cents >= 0
    AND ieps_cents >= 0
    AND tips_cents >= 0
    AND total_cents::bigint = cash_cents::bigint + card_cents + platform_cents + other_cents
    AND total_cents::bigint = revenue_cents::bigint + revenue_zero_rate_cents + revenue_exempt_cents - discount_cents + tax_cents + ieps_cents + tips_cents
  );
