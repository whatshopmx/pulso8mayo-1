-- INV-CTL-05: días objetivo de cobertura para recálculo sugerido de PAR.
-- Aditiva y nullable con check 1..365: no rompe configuraciones existentes.
ALTER TABLE public.branch_inventory_par_configs
  ADD COLUMN IF NOT EXISTS target_cover_days integer;
--> statement-breakpoint
ALTER TABLE public.branch_inventory_par_configs
  DROP CONSTRAINT IF EXISTS branch_inventory_par_configs_target_cover_days_check;
--> statement-breakpoint
ALTER TABLE public.branch_inventory_par_configs
  ADD CONSTRAINT branch_inventory_par_configs_target_cover_days_check
  CHECK (target_cover_days IS NULL OR (target_cover_days >= 1 AND target_cover_days <= 365));
