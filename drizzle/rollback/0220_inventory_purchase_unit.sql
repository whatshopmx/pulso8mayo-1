ALTER TABLE public.inventory_items
  DROP CONSTRAINT IF EXISTS inventory_items_purchase_unit_check;
ALTER TABLE public.inventory_items
  DROP COLUMN IF EXISTS purchase_unit_factor,
  DROP COLUMN IF EXISTS purchase_unit;
