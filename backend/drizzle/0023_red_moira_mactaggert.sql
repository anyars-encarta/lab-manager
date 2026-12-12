ALTER TABLE "laboratory_profiles"
ADD COLUMN IF NOT EXISTS "send_daily_and_weekly_reports" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "laboratory_profiles"
ADD COLUMN IF NOT EXISTS "send_user_login_report" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "laboratory_profiles"
SET "send_daily_and_weekly_reports" = true
WHERE "send_daily_and_weekly_reports" = false;