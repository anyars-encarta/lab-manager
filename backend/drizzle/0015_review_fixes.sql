ALTER TABLE "hosting_renewal"
ADD COLUMN IF NOT EXISTS "payment_reference" varchar(100);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hosting_renewal_payment_ref_uidx"
ON "hosting_renewal" ("payment_reference");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hosting_renewal_checkout" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" varchar(100) NOT NULL,
	"quantity_in_months" integer NOT NULL,
	"monthly_dollar_rate" numeric(10, 2) NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" varchar(10) DEFAULT 'GHS' NOT NULL,
	"purpose" varchar(30) DEFAULT 'hosting_renewal' NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "hosting_renewal_checkout_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
DROP INDEX IF EXISTS "clinicians_name_uidx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clinicians_name_facility_uidx"
ON "clinicians" ("name", "facility_id");
--> statement-breakpoint
ALTER TABLE "lab_orders"
DROP CONSTRAINT IF EXISTS "lab_orders_clinician_id_clinicians_id_fk";
--> statement-breakpoint
ALTER TABLE "lab_orders"
ADD CONSTRAINT "lab_orders_clinician_id_clinicians_id_fk"
FOREIGN KEY ("clinician_id") REFERENCES "clinicians"("id")
ON DELETE RESTRICT;
--> statement-breakpoint
UPDATE "lab_orders" AS "order"
SET "clinician_id" = "clinician"."id"
FROM "clinicians" AS "clinician"
WHERE "order"."clinician_id" IS NULL
  AND trim("order"."clinician_name") = "clinician"."name"
  AND "order"."facility_id" = "clinician"."facility_id"
  AND (
    SELECT count(*)
    FROM "clinicians" AS "matching"
    WHERE "matching"."name" = trim("order"."clinician_name")
      AND "matching"."facility_id" = "order"."facility_id"
  ) = 1
  AND (
    SELECT count(DISTINCT "matching_order"."facility_id")
    FROM "lab_orders" AS "matching_order"
    WHERE trim("matching_order"."clinician_name") = trim("order"."clinician_name")
  ) = 1;
