BEGIN;
LOCK TABLE public.treasury_cash_openings IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM public.treasury_cash_openings) THEN RAISE EXCEPTION 'Preservar aperturas existentes'; END IF;
END $$;
DROP FUNCTION public.tec_cash_ledger(uuid);
DROP TABLE public.treasury_cash_openings;
DROP FUNCTION public.tec_check_opening();
COMMIT;
