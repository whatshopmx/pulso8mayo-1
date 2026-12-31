-- Additive migration: per-day-of-week PAR levels on branch_inventory_par_configs (mon..sun).
ALTER TABLE public.branch_inventory_par_configs
  ADD COLUMN IF NOT EXISTS par_by_day jsonb;
