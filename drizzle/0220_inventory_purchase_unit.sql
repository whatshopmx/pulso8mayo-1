-- INV-CTL-02: unidad de compra/consumo opcional con factor por insumo.
-- Migración ampliable: columnas nullables; las filas existentes quedan con
-- purchase_unit y purchase_unit_factor en NULL (factor efectivo = 1).
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS purchase_unit text,
  ADD COLUMN IF NOT EXISTS purchase_unit_factor numeric(12,6);
--> statement-breakpoint
ALTER TABLE public.inventory_items
  DROP CONSTRAINT IF EXISTS inventory_items_purchase_unit_check;
--> statement-breakpoint
ALTER TABLE public.inventory_items
  ADD CONSTRAINT inventory_items_purchase_unit_check CHECK (
    (purchase_unit IS NULL AND purchase_unit_factor IS NULL)
    OR (
      purchase_unit IS NOT NULL
      AND btrim(purchase_unit) <> ''
      AND purchase_unit_factor IS NOT NULL
      AND purchase_unit_factor > 0
    )
  );
