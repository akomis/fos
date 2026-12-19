-- Adds the payment columns the orders collection expects.
-- Run before deploying: production does not push schema changes, and every
-- orders query fails while these columns are missing.
BEGIN;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "amount_charged" numeric;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "amount_refunded" numeric DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "net_total" numeric;
COMMIT;
