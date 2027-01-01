-- INV-CTL-10: 0202 was never registered in the migration journal. Preserve existing history: NULL means no recorded reason.
ALTER TABLE public.config_change_logs ADD COLUMN IF NOT EXISTS reason text;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.config_change_logs'::regclass
      AND conname = 'config_change_logs_reason_check') THEN
    ALTER TABLE public.config_change_logs ADD CONSTRAINT config_change_logs_reason_check
      CHECK (reason IS NULL OR (char_length(reason) BETWEEN 4 AND 1000
        AND reason !~ '^[[:space:]]|[[:space:]]$'));
  END IF;
END $$;
