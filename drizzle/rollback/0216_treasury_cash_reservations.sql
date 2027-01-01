BEGIN;
LOCK TABLE public.treasury_cash_reservations IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.treasury_cash_reservations) THEN RAISE EXCEPTION 'Preservar reservas'; END IF;
END $$;
DROP TRIGGER tec_keep_source ON public.treasury_cash_sources;
DROP FUNCTION public.tec_keep_source();
DROP FUNCTION public.tec_available(uuid);
DROP TABLE public.treasury_cash_reservations;
DROP FUNCTION public.tec_hold_guard();
COMMIT;
