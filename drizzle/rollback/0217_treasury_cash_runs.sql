BEGIN;
LOCK TABLE public.payment_runs IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.payment_runs WHERE cash_source_id IS NOT NULL) THEN RAISE EXCEPTION 'Conservar corridas de caja'; END IF;
END $$;
DROP TRIGGER tec_run_item_guard ON public.payment_run_items;
DROP FUNCTION public.tec_run_item_guard();
DROP TRIGGER tec_run_guard ON public.payment_runs;
DROP FUNCTION public.tec_run_guard();
ALTER TABLE public.payment_runs DROP COLUMN cash_source_id;
COMMIT;
