-- An explicit, immutable assignment. A new assignment supersedes a disabled one.
CREATE TABLE public.treasury_cash_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  legal_entity_id uuid NOT NULL,
  account_id uuid NOT NULL,
  currency text NOT NULL DEFAULT 'MXN' CHECK (currency='MXN'),
  created_by text NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_by text REFERENCES public.users(id),
  disabled_at timestamptz,
  CHECK ((disabled_by IS NULL) = (disabled_at IS NULL)),
  UNIQUE(company_id,id),
  FOREIGN KEY(company_id,legal_entity_id) REFERENCES public.legal_entities(company_id,id),
  FOREIGN KEY(company_id,account_id) REFERENCES public.accounting_accounts(company_id,id)
);
CREATE UNIQUE INDEX treasury_cash_one_branch ON public.treasury_cash_sources(company_id,branch_id) WHERE disabled_at IS NULL;
ALTER TABLE public.treasury_cash_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY treasury_cash_scope ON public.treasury_cash_sources FOR ALL USING (
 company_id=nullif(current_setting('app.current_company_id',true),'')::uuid
 AND branch_id=nullif(current_setting('app.current_branch_id',true),'')::uuid
);
--> statement-breakpoint
CREATE FUNCTION public.tec_cash_eligible(c uuid,b uuid,e uuid,a uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
   SELECT 1 FROM public.branches br
   JOIN public.legal_entities le ON le.company_id=br.company_id AND le.active
    AND (le.id=br.legal_entity_id OR (br.legal_entity_id IS NULL AND le.is_default))
   JOIN public.accounting_accounts ac ON ac.company_id=br.company_id
   WHERE br.id=b AND br.company_id=c AND br.active AND le.id=e AND ac.id=a
     AND ac.kind='ASSET' AND ac.normal_balance='DEBIT' AND ac.active AND ac.postable
     AND ac.valid_from<=CURRENT_DATE AND (ac.valid_to IS NULL OR ac.valid_to>=CURRENT_DATE)
     AND NOT EXISTS (SELECT 1 FROM public.accounting_source_links s
       WHERE s.company_id=c AND s.account_id=a AND s.bank_account_id IS NOT NULL)
     AND EXISTS (SELECT 1 FROM public.accounting_rule_entries x JOIN public.accounting_rules r
       ON r.id=x.rule_id AND r.company_id=x.company_id WHERE x.company_id=c AND r.active
       AND r.effective_from<=CURRENT_DATE AND r.event_type='SALE_RECOGNIZED' AND x.role='CASH' AND x.account_id=a)
     AND NOT EXISTS (SELECT 1 FROM public.accounting_rule_entries x JOIN public.accounting_rules r
       ON r.id=x.rule_id AND r.company_id=x.company_id WHERE x.company_id=c AND r.active
       AND x.role IN ('PETTY_CASH','BANK') AND x.account_id=a)
 )
$$;
--> statement-breakpoint
CREATE FUNCTION public.tec_validate_cash_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR NEW.company_id IS DISTINCT FROM nullif(current_setting('app.current_company_id',true),'')::uuid
 OR NEW.branch_id IS DISTINCT FROM nullif(current_setting('app.current_branch_id',true),'')::uuid THEN
   RAISE EXCEPTION 'Caja fuera del ámbito autorizado' USING ERRCODE='42501';
 END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.disabled_at IS NOT NULL OR NEW.disabled_by IS NULL
      OR NEW.disabled_by IS DISTINCT FROM current_setting('app.current_actor_id',true)
      OR (to_jsonb(NEW)-'disabled_by'-'disabled_at') IS DISTINCT FROM (to_jsonb(OLD)-'disabled_by'-'disabled_at') THEN
     RAISE EXCEPTION 'El vínculo de caja es inmutable' USING ERRCODE='23514';
   END IF;
   NEW.disabled_at:=now();
 ELSIF NEW.disabled_by IS NOT NULL OR NEW.created_by IS DISTINCT FROM current_setting('app.current_actor_id',true)
    OR NOT public.tec_cash_eligible(NEW.company_id,NEW.branch_id,NEW.legal_entity_id,NEW.account_id) THEN
   RAISE EXCEPTION 'Caja no elegible para esta sucursal' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tec_source_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treasury_cash_sources
 FOR EACH ROW EXECUTE FUNCTION public.tec_validate_cash_source();
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='pulso_app') THEN
   GRANT SELECT,INSERT,UPDATE(disabled_by) ON public.treasury_cash_sources TO pulso_app;
 END IF;
END $$;
