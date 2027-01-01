CREATE TABLE public.treasury_cash_reservations (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  source_id uuid NOT NULL REFERENCES public.treasury_cash_openings(source_id),
  kind text NOT NULL CHECK (kind IN ('INVOICE','OPERATING_EXPENSE','DEPOSIT')),
  document_id uuid NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 2147483647),
  state text NOT NULL DEFAULT 'HELD' CHECK(state IN ('HELD','DELIVERING','RELEASED','CONSUMED')),
  created_by text NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_by text REFERENCES public.users(id),
  resolved_at timestamptz,
  journal_id uuid,
  FOREIGN KEY(company_id,source_id) REFERENCES public.treasury_cash_sources(company_id,id),
  FOREIGN KEY(company_id,journal_id) REFERENCES public.accounting_journals(company_id,id),
  CHECK ((state='CONSUMED')=(journal_id IS NOT NULL)),
  UNIQUE(company_id,journal_id)
);
CREATE UNIQUE INDEX tec_one_hold_per_document ON public.treasury_cash_reservations(company_id,kind,document_id)
 WHERE state IN ('HELD','DELIVERING');
CREATE INDEX tec_hold_source ON public.treasury_cash_reservations(source_id) WHERE state IN ('HELD','DELIVERING');
ALTER TABLE public.treasury_cash_reservations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tec_hold_scope ON public.treasury_cash_reservations USING (
 company_id=nullif(current_setting('app.current_company_id',true),'')::uuid
 AND branch_id=nullif(current_setting('app.current_branch_id',true),'')::uuid
);
--> statement-breakpoint
CREATE FUNCTION public.tec_available(source uuid)
RETURNS TABLE(reserved bigint,available bigint) LANGUAGE sql STABLE AS $$
 WITH held AS (
   SELECT coalesce(sum(amount_cents),0)::bigint AS total FROM public.treasury_cash_reservations
   WHERE source_id=source AND state IN ('HELD','DELIVERING')
 )
 SELECT held.total,CASE WHEN NOT l.ambiguous AND NOT l.retroactive AND l.entries=o.entry_count
   AND s.disabled_at IS NULL AND public.tec_cash_eligible(s.company_id,s.branch_id,s.legal_entity_id,s.account_id)
   THEN l.balance-held.total END
 FROM public.treasury_cash_sources s JOIN public.treasury_cash_openings o ON o.source_id=s.id
 CROSS JOIN held CROSS JOIN public.tec_cash_ledger(source) l WHERE s.id=source
$$;
--> statement-breakpoint
CREATE FUNCTION public.tec_hold_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE src public.treasury_cash_sources%ROWTYPE; free bigint; actor text:=current_setting('app.current_actor_id',true);
BEGIN
 IF TG_OP='DELETE' OR nullif(actor,'') IS NULL OR current_setting('transaction_isolation')<>'read committed' THEN
   RAISE EXCEPTION 'Operación de caja no permitida' USING ERRCODE='42501';
 END IF;
 SELECT * INTO src FROM public.treasury_cash_sources WHERE id=NEW.source_id AND company_id=NEW.company_id
   AND branch_id=NEW.branch_id AND disabled_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NEW.company_id IS DISTINCT FROM nullif(current_setting('app.current_company_id',true),'')::uuid
    OR NEW.branch_id IS DISTINCT FROM nullif(current_setting('app.current_branch_id',true),'')::uuid THEN
   RAISE EXCEPTION 'Caja fuera de alcance' USING ERRCODE='42501';
 END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.state<>'HELD' OR NEW.created_by<>actor OR NEW.resolved_at IS NOT NULL OR NEW.resolved_by IS NOT NULL THEN
     RAISE EXCEPTION 'Reserva inicial inválida' USING ERRCODE='23514';
   END IF;
   IF EXISTS(SELECT FROM public.treasury_cash_reservations h WHERE h.id=NEW.id AND h.source_id=NEW.source_id
      AND h.kind=NEW.kind AND h.document_id=NEW.document_id AND h.amount_cents=NEW.amount_cents AND h.created_by=actor
      AND h.state='HELD') THEN RETURN NULL; END IF;
   SELECT available INTO free FROM public.tec_available(NEW.source_id);
   IF free IS NULL OR NEW.amount_cents>free THEN RAISE EXCEPTION 'Saldo insuficiente o sin conciliar' USING ERRCODE='23514'; END IF;
 ELSE
   IF (to_jsonb(NEW)-'state'-'journal_id') IS DISTINCT FROM (to_jsonb(OLD)-'state'-'journal_id')
     OR NOT ((OLD.state='HELD' AND NEW.state IN ('RELEASED','DELIVERING'))
       OR (OLD.state='DELIVERING' AND NEW.state='CONSUMED')) THEN
     RAISE EXCEPTION 'Transición de reserva inválida' USING ERRCODE='23514';
   END IF;
   IF NEW.state='DELIVERING' AND coalesce((SELECT available FROM public.tec_available(NEW.source_id)),-1)<0 THEN
     RAISE EXCEPTION 'Revisar saldo antes de entregar' USING ERRCODE='23514';
   END IF;
   IF NEW.state='CONSUMED' AND NOT EXISTS (
     SELECT FROM public.accounting_journals j JOIN public.accounting_journal_lines l ON l.journal_id=j.id AND l.company_id=j.company_id
     WHERE j.company_id=NEW.company_id AND j.id=NEW.journal_id AND j.status='POSTED' AND j.branch_id=NEW.branch_id
       AND j.legal_entity_id=src.legal_entity_id AND l.account_id=src.account_id AND l.credit_cents=NEW.amount_cents
       AND j.posted_at>=OLD.created_at AT TIME ZONE 'UTC'
   ) THEN RAISE EXCEPTION 'Falta la póliza de salida de caja' USING ERRCODE='23514'; END IF;
   IF NEW.state IN ('RELEASED','CONSUMED') THEN NEW.resolved_by:=actor; NEW.resolved_at:=now(); END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tec_hold_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treasury_cash_reservations
 FOR EACH ROW EXECUTE FUNCTION public.tec_hold_guard();
--> statement-breakpoint
CREATE FUNCTION public.tec_keep_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT FROM public.treasury_cash_reservations WHERE source_id=OLD.id AND state IN ('HELD','DELIVERING')) THEN
   RAISE EXCEPTION 'Hay compromisos de efectivo pendientes' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tec_keep_source BEFORE UPDATE ON public.treasury_cash_sources FOR EACH ROW EXECUTE FUNCTION public.tec_keep_source();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='pulso_app') THEN
   GRANT SELECT,INSERT,UPDATE(state,journal_id) ON public.treasury_cash_reservations TO pulso_app;
 END IF;
END $$;
