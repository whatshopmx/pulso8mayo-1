ALTER TABLE public.branch_inventory_par_configs
  DROP CONSTRAINT IF EXISTS branch_inventory_par_configs_target_cover_days_check;
--> statement-breakpoint
ALTER TABLE public.branch_inventory_par_configs
  DROP COLUMN IF EXISTS target_cover_days;
