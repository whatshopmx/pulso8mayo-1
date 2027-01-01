BEGIN;
LOCK TABLE public.treasury_cash_sources IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM public.treasury_cash_sources) THEN
   RAISE EXCEPTION 'Conservar el historial. Desactivar la función en lugar de retirar la tabla.';
 END IF;
END $$;
DROP TABLE public.treasury_cash_sources;
DROP FUNCTION public.tec_validate_cash_source();
DROP FUNCTION public.tec_cash_eligible(uuid,uuid,uuid,uuid);
COMMIT;
