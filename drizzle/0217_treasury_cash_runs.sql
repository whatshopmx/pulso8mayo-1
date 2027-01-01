ALTER TABLE public.payment_runs ADD COLUMN cash_source_id uuid,
 ADD CONSTRAINT tec_run_company FOREIGN KEY(company_id,cash_source_id) REFERENCES public.treasury_cash_sources(company_id,id),
 ADD CONSTRAINT tec_run_single_source CHECK(cash_source_id IS NULL OR
    (source_bank_account_id IS NULL AND source_account IS NULL AND branch_id IS NOT NULL AND currency='MXN'));
--> statement-breakpoint
CREATE FUNCTION public.tec_run_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (OLD.cash_source_id IS DISTINCT FROM NEW.cash_source_id OR
    (OLD.cash_source_id IS NOT NULL AND (OLD.branch_id,OLD.company_id) IS DISTINCT FROM (NEW.branch_id,NEW.company_id))) THEN
    RAISE EXCEPTION 'El origen de efectivo es inmutable' USING ERRCODE='23514';
 END IF;
 IF NEW.cash_source_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' AND NEW.status<>'DRAFT' THEN RAISE EXCEPTION 'Se requiere borrador' USING ERRCODE='23514'; END IF;
 IF NEW.status<>'CANCELLED' AND NOT EXISTS(
   SELECT FROM public.treasury_cash_sources s CROSS JOIN LATERAL public.tec_available(s.id) f
   WHERE s.company_id=NEW.company_id AND s.branch_id=NEW.branch_id AND s.id=NEW.cash_source_id
    AND f.available>=0 AND s.company_id=nullif(current_setting('app.current_company_id',true),'')::uuid
    AND s.branch_id=nullif(current_setting('app.current_branch_id',true),'')::uuid
 ) THEN RAISE EXCEPTION 'Caja sin disponibilidad conciliada' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tec_run_guard BEFORE INSERT OR UPDATE OF status,company_id,branch_id,cash_source_id ON public.payment_runs
 FOR EACH ROW EXECUTE FUNCTION public.tec_run_guard();
--> statement-breakpoint
CREATE FUNCTION public.tec_run_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE run public.payment_runs%ROWTYPE;
BEGIN
 SELECT * INTO run FROM public.payment_runs WHERE id=NEW.payment_run_id;
 IF TG_OP='UPDATE' AND NEW.payment_run_id<>OLD.payment_run_id AND
   (run.cash_source_id IS NOT NULL OR EXISTS(SELECT FROM public.payment_runs WHERE id=OLD.payment_run_id AND cash_source_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'Partida de caja intransferible' USING ERRCODE='23514';
 END IF;
 IF run.cash_source_id IS NULL THEN RETURN NEW; END IF;
 IF NEW.item_type<>'OPERATING_EXPENSE' OR NEW.amount_cents<=0 OR NEW.bank_account_id IS NOT NULL
    OR NEW.payee_bank_account_id IS NOT NULL OR NEW.clabe_last4_snapshot IS NOT NULL
    OR (TG_OP='INSERT' AND (run.status<>'DRAFT' OR NEW.settlement_status<>'PENDING'))
    OR (TG_OP='UPDATE' AND (NEW.item_type,NEW.amount_cents,NEW.reference_id) IS DISTINCT FROM (OLD.item_type,OLD.amount_cents,OLD.reference_id))
    OR NOT EXISTS(SELECT FROM public.operating_expenses x WHERE x.id=NEW.reference_id::uuid
      AND x.company_id=run.company_id AND x.branch_id=run.branch_id AND x.status='APPROVED')
 THEN RAISE EXCEPTION 'Documento incompatible con la caja' USING ERRCODE='23514'; END IF;
 IF NEW.settlement_status='CONFIRMED' AND NOT EXISTS(
   SELECT FROM public.treasury_cash_reservations h WHERE h.id=NEW.id AND h.source_id=run.cash_source_id
     AND h.document_id=NEW.reference_id::uuid AND h.amount_cents=NEW.amount_cents AND h.state='DELIVERING'
 ) THEN RAISE EXCEPTION 'Se requiere una entrega de efectivo' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tec_run_item_guard BEFORE INSERT OR UPDATE ON public.payment_run_items FOR EACH ROW EXECUTE FUNCTION public.tec_run_item_guard();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='pulso_app') THEN
   GRANT SELECT(cash_source_id) ON public.payment_runs TO pulso_app;
 END IF;
END $$;
