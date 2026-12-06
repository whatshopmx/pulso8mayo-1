-- QSR-INV-06 (Task 10): Orden físico de recorrido (shelf-to-sheet) para
-- ubicaciones de almacenamiento y productos en conteos físicos.

ALTER TABLE "storage_locations"
  ADD COLUMN IF NOT EXISTS "sort_order" integer;

ALTER TABLE "inventory_items"
  ADD COLUMN IF NOT EXISTS "shelf_sort_order" integer;

CREATE INDEX IF NOT EXISTS "storage_locations_branch_sort_idx"
  ON "storage_locations" ("branch_id", "sort_order");
