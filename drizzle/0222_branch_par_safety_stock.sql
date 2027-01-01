-- INV-CTL-04: stock de seguridad configurable por sucursal e insumo.
-- Aditiva y nullable: no altera configuraciones PAR existentes.
ALTER TABLE public.branch_inventory_par_configs
  ADD COLUMN IF NOT EXISTS safety_stock_qty numeric(12,4);
