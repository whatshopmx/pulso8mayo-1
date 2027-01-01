-- Only revert on installations where 0228 introduced the column.
-- Keep recorded audit evidence intact even if the application rolls back.
DO $$
BEGIN
  LOCK TABLE public.config_change_logs IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.config_change_logs WHERE reason IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot remove recorded configuration audit reasons';
  END IF;
  ALTER TABLE public.config_change_logs DROP COLUMN reason;
END $$;
