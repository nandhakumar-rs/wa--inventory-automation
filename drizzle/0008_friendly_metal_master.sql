ALTER TABLE "invoices" ADD COLUMN "discount_paise" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Backfill from the order each invoice belongs to. Orders are immutable
-- (there is no order-update tool), so the order remains the correct source
-- for a historical invoice's discount. Existing rows default to 0, which is
-- only correct for undiscounted orders; this makes discounted ones accurate.
UPDATE "invoices" SET "discount_paise" = "orders"."discount_paise" FROM "orders" WHERE "invoices"."order_id" = "orders"."id";
