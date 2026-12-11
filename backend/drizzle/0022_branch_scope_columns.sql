ALTER TABLE "patients" ADD COLUMN IF NOT EXISTS "branch_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "patients" ADD CONSTRAINT "patients_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patients_branch_idx" ON "patients" USING btree ("branch_id");
--> statement-breakpoint
ALTER TABLE "lab_orders" ADD COLUMN IF NOT EXISTS "branch_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_orders_branch_idx" ON "lab_orders" USING btree ("branch_id");
