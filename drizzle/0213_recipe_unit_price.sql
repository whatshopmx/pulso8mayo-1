-- Existing price_selling is the batch revenue. NULL preserves that convention.
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS unit_price_cents integer;
--> statement-breakpoint
ALTER TABLE recipe_versions ADD COLUMN IF NOT EXISTS unit_price_cents integer;
