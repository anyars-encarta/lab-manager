CREATE TABLE IF NOT EXISTS "clinicians" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"phone" varchar(30),
	"email" varchar(200),
	"facility_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clinicians_name_facility_uidx" ON "clinicians" ("name", "facility_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinicians_active_idx" ON "clinicians" ("active");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinicians_facility_idx" ON "clinicians" ("facility_id");
--> statement-breakpoint
ALTER TABLE "clinicians"
ADD CONSTRAINT "clinicians_facility_id_facilities_id_fk"
FOREIGN KEY ("facility_id") REFERENCES "facilities"("id")
ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "lab_orders" ADD COLUMN IF NOT EXISTS "clinician_id" uuid;
--> statement-breakpoint
WITH "unambiguous_clinicians" AS (
  SELECT
    trim("clinician_name") AS "name",
    "facility_id"
  FROM "lab_orders"
  WHERE "clinician_name" IS NOT NULL
    AND trim("clinician_name") <> ''
  GROUP BY trim("clinician_name"), "facility_id"
),
"unambiguous_names" AS (
  SELECT "name"
  FROM "unambiguous_clinicians"
  GROUP BY "name"
  HAVING count(*) = 1
)
INSERT INTO "clinicians" ("name", "facility_id")
SELECT "clinician"."name", "clinician"."facility_id"
FROM "unambiguous_clinicians" AS "clinician"
INNER JOIN "unambiguous_names" AS "name"
  ON "name"."name" = "clinician"."name"
ON CONFLICT ("name", "facility_id") DO NOTHING;
--> statement-breakpoint
UPDATE "lab_orders" AS "order"
SET "clinician_id" = "clinician"."id"
FROM "clinicians" AS "clinician"
WHERE trim("order"."clinician_name") = "clinician"."name"
  AND "order"."facility_id" = "clinician"."facility_id"
  AND (
    SELECT count(*)
    FROM "clinicians" AS "matching"
    WHERE "matching"."name" = trim("order"."clinician_name")
      AND "matching"."facility_id" = "order"."facility_id"
  ) = 1;
--> statement-breakpoint
ALTER TABLE "lab_orders"
ADD CONSTRAINT "lab_orders_clinician_id_clinicians_id_fk"
FOREIGN KEY ("clinician_id") REFERENCES "clinicians"("id")
ON DELETE RESTRICT;
