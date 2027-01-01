CREATE TABLE public.treasury_cash_openings (
  source_id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  counted_cents bigint NOT NULL CHECK(counted_cents BETWEEN 0 AND 9007199254740991),
  evidence text NOT NULL CHECK(length(trim(evidence)) BETWEEN 4 AND 160),
  counted_by text NOT NULL REFERENCES public.users(id),
  counted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cutoff_date date NOT NULL DEFAULT CURRENT_DATE,
  entry_count bigint NOT NULL DEFAULT 0,
  FOREIGN KEY(company_id,source_id) REFERENCES public.treasury_cash_sources(company_id,id)
);
ALTER TABLE public.treasury_cash_openings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tec_opening_scope ON public.treasury_cash_openings USING (
 company_id=nullif(current_setting('app.current_company_id',true),'')::uuid
 AND branch_id=nullif(current_setting('app.current_branch_id',true),'')::uuid
);
--> statement-breakpoint
-- Read the posted ledger once. Never add sales or the physical count to the balance.
CREATE FUNCTION public.tec_cash_ledger(source uuid)
RETURNS TABLE(balance bigint, ambiguous boolean, entries bigint, retroactive boolean)
LANGUAGE sql STABLE AS $$
 WITH movements AS (
   SELECT j.branch_id,j.legal_entity_id,s.branch_id AS branch,s.legal_entity_id AS entity,
     j.accounting_date,j.posted_at,o.counted_at,o.cutoff_date,l.debit_cents-l.credit_cents AS cents
   FROM public.treasury_cash_sources s
   JOIN public.accounting_journal_lines l ON l.company_id=s.company_id AND l.account_id=s.account_id
   JOIN public.accounting_journals j ON j.company_id=s.company_id AND j.id=l.journal_id
   LEFT JOIN public.treasury_cash_openings o ON o.source_id=s.id
   WHERE s.id=source AND j.status='POSTED' AND (j.branch_id=s.branch_id OR j.branch_id IS NULL)
 )
 SELECT coalesce(sum(cents) FILTER(WHERE branch_id=branch AND legal_entity_id=entity
   AND accounting_date<=CURRENT_DATE),0)::bigint,
   coalesce(bool_or(branch_id IS NULL OR legal_entity_id IS DISTINCT FROM entity OR posted_at IS NULL
     OR accounting_date>CURRENT_DATE),false),
   count(*) FILTER(WHERE counted_at IS NULL OR posted_at<=counted_at AT TIME ZONE 'UTC'),
   coalesce(bool_or(posted_at>counted_at AT TIME ZONE 'UTC' AND accounting_date<cutoff_date),false)
 FROM movements
$$;
--> statement-breakpoint
CREATE FUNCTION public.tec_check_opening() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ledger record;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'El conteo inicial es inmutable'; END IF;
 PERFORM 1 FROM public.treasury_cash_sources s WHERE s.id=NEW.source_id AND s.company_id=NEW.company_id
  AND s.branch_id=NEW.branch_id AND s.disabled_at IS NULL
  AND public.tec_cash_eligible(s.company_id,s.branch_id,s.legal_entity_id,s.account_id) FOR UPDATE;
 IF NOT FOUND OR NEW.counted_by IS DISTINCT FROM current_setting('app.current_actor_id',true)
   OR NEW.company_id IS DISTINCT FROM nullif(current_setting('app.current_company_id',true),'')::uuid
   OR NEW.branch_id IS DISTINCT FROM nullif(current_setting('app.current_branch_id',true),'')::uuid THEN
   RAISE EXCEPTION 'Caja no autorizada' USING ERRCODE='42501';
 END IF;
 SELECT * INTO ledger FROM public.tec_cash_ledger(NEW.source_id);
 IF ledger.ambiguous OR ledger.balance<>NEW.counted_cents THEN
   RAISE EXCEPTION 'El conteo de apertura no concilia con el mayor' USING ERRCODE='23514';
 END IF;
 NEW.entry_count:=ledger.entries;
 NEW.counted_at:=clock_timestamp();
 NEW.cutoff_date:=CURRENT_DATE;
 RETURN NEW;
END $$;
CREATE TRIGGER tec_opening_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treasury_cash_openings
 FOR EACH ROW EXECUTE FUNCTION public.tec_check_opening();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='pulso_app') THEN
   GRANT SELECT,INSERT ON public.treasury_cash_openings TO pulso_app;
 END IF;
END $$;
