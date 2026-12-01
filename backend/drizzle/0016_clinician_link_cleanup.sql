UPDATE "lab_orders"
SET "clinician_id" = NULL;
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
  ) = 1
  AND (
    SELECT count(DISTINCT "matching_order"."facility_id")
    FROM "lab_orders" AS "matching_order"
    WHERE trim("matching_order"."clinician_name") = trim("order"."clinician_name")
  ) = 1;
