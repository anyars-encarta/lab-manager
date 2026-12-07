ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "result_comment" text;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'order_items'
      AND column_name = 'result_comment'
      AND data_type <> 'text'
  ) THEN
    RAISE EXCEPTION 'order_items.result_comment has an unexpected definition';
  END IF;
END $$;
