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

  const schemaStateQuery = await db.execute(sql`
    select
      exists(
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'patients' and column_name = 'is_insured'
      ) as has_patients_is_insured,
      exists(
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'lab_orders' and column_name = 'is_insured'
      ) as has_lab_orders_is_insured,
      exists(
        select 1 from information_schema.tables
        where table_schema = 'public' and table_name = 'clinicians'
      ) as has_clinicians_table,
      exists(
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'lab_orders' and column_name = 'clinician_id'
      ) as has_lab_orders_clinician_id,
      exists(
        select 1 from information_schema.table_constraints
        where table_schema = 'public'
          and table_name = 'lab_orders'
          and constraint_name = 'lab_orders_clinician_id_clinicians_id_fk'
          and constraint_type = 'FOREIGN KEY'
      ) as has_lab_orders_clinician_fk,
      exists(
        select 1 from information_schema.tables
        where table_schema = 'public' and table_name = 'hosting_renewal'
      ) as has_hosting_renewal_table,
      exists(
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'hosting_renewal' and column_name = 'payment_reference'
      ) as has_hosting_renewal_payment_reference,
      exists(
        select 1 from pg_indexes
        where schemaname = 'public' and indexname = 'hosting_renewal_payment_ref_uidx'
      ) as has_hosting_renewal_payment_ref_uidx,
      exists(
        select 1 from information_schema.tables
        where table_schema = 'public' and table_name = 'hosting_renewal_checkout'
      ) as has_hosting_renewal_checkout_table,
      exists(
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'laboratory_profiles' and column_name = 'hosted'
      ) as has_laboratory_profiles_hosted,
      exists(
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'laboratory_profiles' and column_name = 'hosting_expiry_date'
      ) as has_laboratory_profiles_hosting_expiry_date,
      exists(
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'laboratory_profiles' and column_name = 'monthly_renewal_fee'
      ) as has_laboratory_profiles_monthly_renewal_fee,
      exists(
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'order_items' and column_name = 'result_comment'
      ) as has_order_items_result_comment
  `);
  const schemaStateRows = schemaStateQuery.rows as Array<Record<string, unknown>>;
  const schemaState = schemaStateRows[0] || {};
  const hasInvestigationCommentColumn = Boolean(schemaState.has_order_items_result_comment);
  const baselineMillis = hasInvestigationCommentColumn
    ? BASELINE_0018_MILLIS
    : BASELINE_0017_MILLIS;
  const requiredChecks = [
    "has_patients_is_insured",
    "has_lab_orders_is_insured",
    "has_clinicians_table",
    "has_lab_orders_clinician_id",
    "has_lab_orders_clinician_fk",
    "has_hosting_renewal_table",
    "has_hosting_renewal_payment_reference",
    "has_hosting_renewal_payment_ref_uidx",
    "has_hosting_renewal_checkout_table",
    "has_laboratory_profiles_hosted",
    "has_laboratory_profiles_hosting_expiry_date",
    "has_laboratory_profiles_monthly_renewal_fee",
    ...(baselineMillis === BASELINE_0018_MILLIS ? ["has_order_items_result_comment"] : []),
  ];
  const hasAllSkippedChanges = requiredChecks.every((key) => Boolean(schemaState[key]));
  if (!hasAllSkippedChanges) {
    const checkLabels: Record<string, string> = {
      has_patients_is_insured: "patients.is_insured column",
      has_lab_orders_is_insured: "lab_orders.is_insured column",
      has_clinicians_table: "clinicians table",
      has_lab_orders_clinician_id: "lab_orders.clinician_id column",
      has_lab_orders_clinician_fk: "lab_orders.clinician_id foreign key",
      has_hosting_renewal_table: "hosting_renewal table",
      has_hosting_renewal_payment_reference: "hosting_renewal.payment_reference column",
      has_hosting_renewal_payment_ref_uidx: "hosting_renewal_payment_ref_uidx index",
      has_hosting_renewal_checkout_table: "hosting_renewal_checkout table",
      has_laboratory_profiles_hosted: "laboratory_profiles.hosted column",
      has_laboratory_profiles_hosting_expiry_date: "laboratory_profiles.hosting_expiry_date column",
      has_laboratory_profiles_monthly_renewal_fee: "laboratory_profiles.monthly_renewal_fee column",
      has_order_items_result_comment: "order_items.result_comment column",
    };
    const missing = requiredChecks
      .filter((key) => !Boolean(schemaState[key]))
      .map((key) => checkLabels[key] || key);
    throw new Error(
      `Legacy schema detected without migration history. Missing required objects for baseline: ${missing.join(", ")}. ` +
      "Resolve by applying missing schema changes (or restoring the expected legacy schema), then rerun migrations.",
    );
  }

  await db.execute(sql`
    insert into ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)} ("hash", "created_at")
    values ('legacy-bootstrap', ${baselineMillis})
  `);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const db = drizzle(neon(process.env.DATABASE_URL));
  // Recovery path for legacy databases without journal entries:
  // 1) If required legacy objects exist, write baseline legacy-bootstrap and continue migrations.
  // 2) If required objects are missing, stop with an explicit error and do not run baseline 0000 DDL.
  await bootstrapLegacyDatabaseIfNeeded(db);
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("Migrations completed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
