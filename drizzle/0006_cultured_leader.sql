ALTER TABLE "pending_actions" ALTER COLUMN "type" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."pending_action_type";--> statement-breakpoint
CREATE TYPE "public"."pending_action_type" AS ENUM('create_order', 'generate_invoice', 'create_customer');--> statement-breakpoint
ALTER TABLE "pending_actions" ALTER COLUMN "type" SET DATA TYPE "public"."pending_action_type" USING "type"::"public"."pending_action_type";--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "discount_bps";