CREATE TABLE IF NOT EXISTS "hosting_renewal" (
	"id" serial PRIMARY KEY NOT NULL,
	"monthly_dollar_rate" numeric(10, 2) NOT NULL,
	"quantity_in_months" integer NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"total_dollar_amount" numeric(10, 2) NOT NULL,
	"total_cedi_equivalent" numeric(10, 2) NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "hosting_renewal"
    ADD CONSTRAINT "chk_hosting_renewal_monthly_nonnegative"
    CHECK ("monthly_dollar_rate" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "hosting_renewal"
    ADD CONSTRAINT "chk_hosting_renewal_quantity_positive"
    CHECK ("quantity_in_months" >= 1);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "hosting_renewal"
    ADD CONSTRAINT "chk_hosting_renewal_totals_nonnegative"
    CHECK ("total_dollar_amount" >= 0 and "total_cedi_equivalent" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "hosting_renewal"
    ADD CONSTRAINT "chk_hosting_renewal_dates_order"
    CHECK ("start_date" <= "end_date");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
ALTER TABLE "laboratory_profiles" ADD COLUMN IF NOT EXISTS "hosted" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "laboratory_profiles" ADD COLUMN IF NOT EXISTS "hosting_expiry_date" date;