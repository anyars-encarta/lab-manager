CREATE TABLE "hosting_renewal_checkout" (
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
ALTER TABLE "lab_orders" DROP CONSTRAINT "lab_orders_clinician_id_clinicians_id_fk";
--> statement-breakpoint
DROP INDEX "clinicians_name_uidx";--> statement-breakpoint
ALTER TABLE "hosting_renewal" ADD COLUMN "payment_reference" varchar(100);--> statement-breakpoint
ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_clinician_id_clinicians_id_fk" FOREIGN KEY ("clinician_id") REFERENCES "public"."clinicians"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clinicians_name_facility_uidx" ON "clinicians" USING btree ("name","facility_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hosting_renewal_payment_ref_uidx" ON "hosting_renewal" USING btree ("payment_reference");