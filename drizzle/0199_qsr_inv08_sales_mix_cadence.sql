-- QSR-INV-08 (Task 14a): Cadencia de cortes y mix de ventas POS configurable
-- por empresa (`DAILY` | `WEEKLY` | `BIWEEKLY` | `MONTHLY`).

ALTER TABLE "tenant_operating_config"
  ADD COLUMN IF NOT EXISTS "sales_mix_cadence" text DEFAULT 'DAILY';
