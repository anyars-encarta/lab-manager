import "dotenv/config";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";
import { sql } from "drizzle-orm";

const MIGRATIONS_SCHEMA = "drizzle";
const MIGRATIONS_TABLE = "__drizzle_migrations";
const BASELINE_0017_MILLIS = 1796142217037;
const BASELINE_0018_MILLIS = 1796639415000;

async function ensureMigrationsTable(db: ReturnType<typeof drizzle>) {
  await db.execute(sql`CREATE SCHEMA IF NOT EXISTS ${sql.identifier(MIGRATIONS_SCHEMA)}`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)} (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);
}

async function bootstrapLegacyDatabaseIfNeeded(db: ReturnType<typeof drizzle>) {
  await ensureMigrationsTable(db);

  const migrationQuery = await db.execute(
    sql`select id from ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)} limit 1`,
  );
  const migrationRows = migrationQuery.rows as Array<{ id: number }>;
  if (migrationRows.length > 0) return;

  const legacyQuery = await db.execute(sql`
    select exists(
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'lab_orders'
    ) as exists
  `);
  const legacyRows = legacyQuery.rows as Array<{ exists: boolean }>;
  const hasLegacySchema = Boolean(legacyRows[0] && legacyRows[0].exists);
  if (!hasLegacySchema) return;

  const commentColumnQuery = await db.execute(sql`
    select exists(
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'order_items' and column_name = 'result_comment'
    ) as exists
  `);
  const commentColumnRows = commentColumnQuery.rows as Array<{ exists: boolean }>;
  const hasInvestigationCommentColumn = Boolean(commentColumnRows[0] && commentColumnRows[0].exists);
  const baselineMillis = hasInvestigationCommentColumn
    ? BASELINE_0018_MILLIS
    : BASELINE_0017_MILLIS;

  await db.execute(sql`
    insert into ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)} ("hash", "created_at")
    values ('legacy-bootstrap', ${baselineMillis})
  `);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const db = drizzle(neon(process.env.DATABASE_URL));
  await bootstrapLegacyDatabaseIfNeeded(db);
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("Migrations completed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
