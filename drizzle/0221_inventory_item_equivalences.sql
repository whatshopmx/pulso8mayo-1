-- INV-CTL-03: equivalencias de unidad específicas por insumo.
-- Aditiva y ampliable: tabla nueva sin tocar datos existentes.
CREATE TABLE IF NOT EXISTS public.inventory_item_equivalences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  item_id uuid NOT NULL REFERENCES public.inventory_items(id),
  from_unit text NOT NULL,
  to_unit text NOT NULL,
  factor numeric(12,6) NOT NULL,
  description text,
  created_at timestamp DEFAULT now(),
  updated_at timestamp DEFAULT now(),
  CONSTRAINT inventory_item_equivalences_identity_unique
    UNIQUE (company_id, item_id, from_unit, to_unit),
  CONSTRAINT inventory_item_equivalences_factor_check CHECK (factor > 0)
);
--> statement-breakpoint
ALTER TABLE public.inventory_item_equivalences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "sale_inventory_equivalences_tenant" ON public.inventory_item_equivalences;
CREATE POLICY "sale_inventory_equivalences_tenant" ON public.inventory_item_equivalences
  FOR ALL
  TO public
  USING (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = nullif(current_setting('app.current_company_id', true), '')::uuid);
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_item_equivalences TO pulso_app;
  END IF;
END $$;
