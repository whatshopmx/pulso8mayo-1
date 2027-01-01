-- INV-CTL-01: SKU único por empresa (índice único parcial) y normalización.
-- 1) Normalizar SKU vacío/sólo espacios a NULL; no se alteran otros valores.
UPDATE public.inventory_items
   SET sku = NULL
 WHERE sku IS NOT NULL AND btrim(sku) = '';
--> statement-breakpoint
-- 2) Abortar con mensaje claro si hay duplicados normalizados. No se borran ni fusionan filas.
DO $$
DECLARE
  conflictos text;
BEGIN
  SELECT string_agg(DISTINCT d.company_id::text || ': ' || d.sku_norm, '; ')
    INTO conflictos
  FROM (
    SELECT company_id, lower(btrim(sku)) AS sku_norm
    FROM public.inventory_items
    WHERE sku IS NOT NULL AND btrim(sku) <> ''
    GROUP BY company_id, lower(btrim(sku))
    HAVING count(*) > 1
  ) d;

  IF conflictos IS NOT NULL THEN
    RAISE EXCEPTION 'SKU duplicado por empresa tras normalizar: %. Resuelve manualmente los duplicados antes de aplicar esta migración (no se borran ni fusionan filas).', conflictos;
  END IF;
END $$;
--> statement-breakpoint
-- 3) Unicidad por empresa sin distinguir mayúsculas ni espacios en los extremos.
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_items_company_sku_unique"
  ON "inventory_items" USING btree ("company_id", lower(btrim("sku")))
  WHERE "inventory_items"."sku" IS NOT NULL AND btrim("inventory_items"."sku") <> '';
