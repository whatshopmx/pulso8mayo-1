-- INV-CTL-09: política FEFO/FIFO por insumo para la asignación de lotes.
-- Aditiva: las filas existentes quedan en FEFO (comportamiento actual).
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS batch_allocation_policy text NOT NULL DEFAULT 'FEFO';
--> statement-breakpoint
ALTER TABLE public.inventory_items
  DROP CONSTRAINT IF EXISTS inventory_items_batch_allocation_policy_check;
--> statement-breakpoint
ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_items_batch_allocation_policy_check
  CHECK (batch_allocation_policy IN ('FEFO', 'FIFO'));
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT (batch_allocation_policy) ON public.inventory_items TO pulso_app;
  END IF;
END $$;
