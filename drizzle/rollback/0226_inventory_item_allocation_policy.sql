ALTER TABLE public.inventory_items
  DROP CONSTRAINT IF EXISTS inventory_items_batch_allocation_policy_check;
--> statement-breakpoint
ALTER TABLE public.inventory_items
  DROP COLUMN IF EXISTS batch_allocation_policy;
