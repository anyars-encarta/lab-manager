CREATE TABLE IF NOT EXISTS "user_branches" (
	"user_id" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "user_branches" ADD CONSTRAINT "user_branches_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "user_branches" ADD CONSTRAINT "user_branches_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_branches_user_branch_uidx" ON "user_branches" USING btree ("user_id","branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_branches_user_idx" ON "user_branches" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_branches_branch_idx" ON "user_branches" USING btree ("branch_id");
