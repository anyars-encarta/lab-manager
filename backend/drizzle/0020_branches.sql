CREATE TABLE IF NOT EXISTS "branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"code" varchar(50) NOT NULL,
	"address" text,
	"phone" varchar(30),
	"email" varchar(200),
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "branches_code_uidx" ON "branches" USING btree ("code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branches_name_idx" ON "branches" USING btree ("name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branches_active_idx" ON "branches" USING btree ("active");
