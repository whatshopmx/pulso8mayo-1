ALTER TABLE public.tenant_operating_config
  DROP CONSTRAINT IF EXISTS tenant_operating_config_expiration_alert_days_check;
--> statement-breakpoint
ALTER TABLE public.tenant_operating_config
  DROP COLUMN IF EXISTS expiration_alert_days;
