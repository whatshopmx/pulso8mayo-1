-- INV-CTL-10: ventana configurable de alerta temprana de caducidad (días).
-- Aditiva con default 7: las filas existentes conservan la ventana actual.
ALTER TABLE public.tenant_operating_config
  ADD COLUMN IF NOT EXISTS expiration_alert_days integer NOT NULL DEFAULT 7;
--> statement-breakpoint
ALTER TABLE public.tenant_operating_config
  DROP CONSTRAINT IF EXISTS tenant_operating_config_expiration_alert_days_check;
--> statement-breakpoint
ALTER TABLE public.tenant_operating_config
  ADD CONSTRAINT tenant_operating_config_expiration_alert_days_check
  CHECK (expiration_alert_days >= 1 AND expiration_alert_days <= 30);
