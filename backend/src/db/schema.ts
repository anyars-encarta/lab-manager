import { sql } from "drizzle-orm";
import { date } from "drizzle-orm/pg-core";
import { serial } from "drizzle-orm/pg-core";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", [
  "admin",
  "frontdesk",
  "account",
  "technician",
  "doctor",
]);

export const orderStatus = pgEnum("order_status", [
  "draft",
  "awaiting_payment",
  "paid",
  "processing",
  "completed",
  "cancelled",
]);

export const paymentStatus = pgEnum("payment_status", [
  "pending",
  "partial",
  "paid",
  "refunded",
]);

export const sampleStatus = pgEnum("sample_status", [
  "not_collected",
  "collected",
  "rejected",
  "received",
]);

export const claimStatus = pgEnum("claim_status", [
  "draft",
  "submitted",
  "accepted",
  "rejected",
  "paid",
]);

export const users = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").notNull().default(false),
  image: text("image"),
  role: userRole("role").notNull().default("frontdesk"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  updatedAt: timestamp("updatedAt").notNull().defaultNow(),
});

export const sessions = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expiresAt").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("createdAt").notNull(),
  updatedAt: timestamp("updatedAt").notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
});

export const accounts = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
  refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("createdAt").notNull(),
  updatedAt: timestamp("updatedAt").notNull(),
});

export const verifications = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt"),
  updatedAt: timestamp("updatedAt"),
});

export const facilities = pgTable("facilities", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 200 }).notNull(),
  code: varchar("code", { length: 50 }).unique(),
  address: text("address"),
  phone: varchar("phone", { length: 30 }),
  email: varchar("email", { length: 200 }),
  nhiaFacilityCode: varchar("nhia_facility_code", { length: 100 }),
  settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const branches = pgTable("branches", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 200 }).notNull(),
  code: varchar("code", { length: 50 }).notNull(),
  address: text("address"),
  phone: varchar("phone", { length: 30 }),
  email: varchar("email", { length: 200 }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("branches_code_uidx").on(table.code),
  index("branches_name_idx").on(table.name),
  index("branches_active_idx").on(table.active),
]);

export const userBranches = pgTable("user_branches", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  branchId: uuid("branch_id").notNull().references(() => branches.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("user_branches_user_branch_uidx").on(table.userId, table.branchId),
  index("user_branches_user_idx").on(table.userId),
  index("user_branches_branch_idx").on(table.branchId),
]);

export const laboratoryProfiles = pgTable("laboratory_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 200 }).notNull().default("Laboratory"),
  logoUrl: text("logo_url"),
  address: text("address"),
  phone: varchar("phone", { length: 30 }),
  email: varchar("email", { length: 200 }),
  slogan: text("slogan"),
  currency: varchar("currency", { length: 10 }).notNull().default("GHS"),
  preAuthorizationCodes: text("pre_authorization_codes"),
  hosted: boolean("hosted").notNull().default(false),
  hostingExpiryDate: date("hosting_expiry_date"),
  monthlyRenewalFee: numeric("monthly_renewal_fee", {
      precision: 10,
      scale: 2,
    }),
  sendDailyAndWeeklyReports: boolean("send_daily_and_weekly_reports")
      .notNull()
      .default(false),
  sendUserLoginReport: boolean("send_user_login_report")
      .notNull()
      .default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const clinicians = pgTable("clinicians", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 200 }).notNull(),
  phone: varchar("phone", { length: 30 }),
  email: varchar("email", { length: 200 }),
  facilityId: uuid("facility_id").references(() => facilities.id, { onDelete: "set null" }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("clinicians_name_facility_uidx").on(table.name, table.facilityId),
  index("clinicians_active_idx").on(table.active),
  index("clinicians_facility_idx").on(table.facilityId),
]);

export const patients = pgTable("patients", {
  id: uuid("id").primaryKey().defaultRandom(),
  patientNumber: varchar("patient_number", { length: 50 }).notNull().unique(),
  firstName: varchar("first_name", { length: 100 }).notNull(),
  lastName: varchar("last_name", { length: 100 }).notNull(),
  dateOfBirth: timestamp("date_of_birth"),
  gender: varchar("gender", { length: 30 }),
  phone: varchar("phone", { length: 30 }),
  email: varchar("email", { length: 200 }),
  address: text("address"),
  nhisNumber: varchar("nhis_number", { length: 50 }),
  nhisStatus: varchar("nhis_status", { length: 30 }),
  isInsured: boolean("is_insured").notNull().default(false),
  branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
  facilityId: uuid("facility_id").notNull().references(() => facilities.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  index("patients_branch_idx").on(table.branchId),
  index("patients_facility_idx").on(table.facilityId),
  index("patients_nhis_idx").on(table.nhisNumber),
]);

export const investigations = pgTable("investigations", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: varchar("code", { length: 50 }).notNull(),
  gdrgCode: varchar("gdrg_code", { length: 50 }),
  name: varchar("name", { length: 200 }).notNull(),
  category: varchar("category", { length: 100 }),
  specimenType: varchar("specimen_type", { length: 100 }),
  price: numeric("price", { precision: 12, scale: 2 }).notNull().default("0"),
  coveredTariff: numeric("covered_tariff", { precision: 12, scale: 2 }).notNull().default("0"),
  uncoveredTariff: numeric("uncovered_tariff", { precision: 12, scale: 2 }).notNull().default("0"),
  topUp: numeric("top_up", { precision: 12, scale: 2 }).notNull().default("0"),
  nhiaCode: varchar("nhia_code", { length: 100 }),
  active: boolean("active").notNull().default(true),
  covered: boolean("covered").notNull().default(true),
  facilityId: uuid("facility_id").notNull().references(() => facilities.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  index("investigations_facility_idx").on(table.facilityId),
]);

export const parameters = pgTable("parameters", {
  id: uuid("id").primaryKey().defaultRandom(),
  investigationId: uuid("investigation_id").notNull().references(() => investigations.id, { onDelete: "cascade" }),
  code: varchar("code", { length: 50 }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  unit: varchar("unit", { length: 50 }),
  referenceRange: text("reference_range"),
  referenceLow: numeric("reference_low", { precision: 12, scale: 4 }),
  referenceHigh: numeric("reference_high", { precision: 12, scale: 4 }),
  dataType: varchar("data_type", { length: 30 }).notNull().default("text"),
  decimalPlaces: integer("decimal_places").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
}, (table) => [
  check("parameters_reference_bounds_check", sql`(${table.referenceLow} is null or ${table.referenceHigh} is null or ${table.referenceLow} <= ${table.referenceHigh})`),
]);

export const parameterReferenceRanges = pgTable("parameter_reference_ranges", {
  id: uuid("id").primaryKey().defaultRandom(),
  parameterId: uuid("parameter_id").notNull().references(() => parameters.id, { onDelete: "cascade" }),
  gender: varchar("gender", { length: 30 }).notNull().default("all"),
  ageMin: integer("age_min").notNull().default(0),
  ageMax: integer("age_max"),
  referenceLow: numeric("reference_low", { precision: 12, scale: 4 }),
  referenceHigh: numeric("reference_high", { precision: 12, scale: 4 }),
  referenceRange: text("reference_range"),
  sortOrder: integer("sort_order").notNull().default(0),
}, (table) => [
  check("reference_ranges_age_check", sql`${table.ageMin} >= 0 and (${table.ageMax} is null or ${table.ageMax} >= ${table.ageMin})`),
  check("reference_ranges_bounds_check", sql`(${table.referenceLow} is null or ${table.referenceHigh} is null or ${table.referenceLow} <= ${table.referenceHigh})`),
]);

export const labOrders = pgTable("lab_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderNumber: varchar("order_number", { length: 50 }).notNull().unique(),
  claimId: varchar("claim_id", { length: 50 }).notNull().unique(),
  claimCheckCode: varchar("claim_check_code", { length: 100 }),
  isInsured: boolean("is_insured").notNull().default(false),
  branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
  patientId: uuid("patient_id").notNull().references(() => patients.id),
  facilityId: uuid("facility_id").notNull().references(() => facilities.id),
  createdBy: text("created_by").notNull().references(() => users.id),
  status: orderStatus("status").notNull().default("draft"),
  paymentStatus: paymentStatus("payment_status").notNull().default("pending"),
  totalAmount: numeric("total_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  paidAmount: numeric("paid_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  clinicianId: uuid("clinician_id").references(() => clinicians.id, { onDelete: "restrict" }),
  clinicianName: varchar("clinician_name", { length: 200 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  index("lab_orders_branch_idx").on(table.branchId),
  index("lab_orders_patient_idx").on(table.patientId),
  index("lab_orders_facility_idx").on(table.facilityId),
  uniqueIndex("lab_orders_claim_id_uidx").on(table.claimId),
]);

export const orderItems = pgTable("order_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull().references(() => labOrders.id, { onDelete: "cascade" }),
  investigationId: uuid("investigation_id").notNull().references(() => investigations.id),
  quantity: integer("quantity").notNull().default(1),
  unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull(),
  lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull(),
  sampleStatus: sampleStatus("sample_status").notNull().default("not_collected"),
  resultComment: text("result_comment"),
  collectedAt: timestamp("collected_at"),
  receivedAt: timestamp("received_at"),
});

export const resultEntries = pgTable("result_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderItemId: uuid("order_item_id").notNull().references(() => orderItems.id, { onDelete: "cascade" }),
  parameterId: uuid("parameter_id").notNull().references(() => parameters.id),
  value: text("value").notNull(),
  abnormalFlag: varchar("abnormal_flag", { length: 30 }),
  referenceLow: numeric("reference_low", { precision: 12, scale: 4 }),
  referenceHigh: numeric("reference_high", { precision: 12, scale: 4 }),
  remarks: text("remarks"),
  enteredBy: text("entered_by").notNull().references(() => users.id),
  verifiedBy: text("verified_by").references(() => users.id),
  enteredAt: timestamp("entered_at").notNull().defaultNow(),
  verifiedAt: timestamp("verified_at"),
});

export const payments = pgTable("payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  receiptNumber: varchar("receipt_number", { length: 50 }).notNull().unique(),
  orderId: uuid("order_id").notNull().references(() => labOrders.id),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  discountAmount: numeric("discount_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  method: varchar("method", { length: 30 }).notNull(),
  reference: varchar("reference", { length: 100 }),
  receivedBy: text("received_by").notNull().references(() => users.id),
  receivedAt: timestamp("received_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payments_reference_uidx").on(table.reference),
]);

export const nhiaClaims = pgTable("nhia_claims", {
  id: uuid("id").primaryKey().defaultRandom(),
  claimNumber: varchar("claim_number", { length: 50 }).notNull().unique(),
  facilityId: uuid("facility_id").notNull().references(() => facilities.id),
  claimPeriodStart: timestamp("claim_period_start").notNull(),
  claimPeriodEnd: timestamp("claim_period_end").notNull(),
  status: claimStatus("status").notNull().default("draft"),
  payload: jsonb("payload").notNull(),
  totalAmount: numeric("total_amount", { precision: 12, scale: 2 }).notNull(),
  submittedAt: timestamp("submitted_at"),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const hostingRenewal = pgTable(
  "hosting_renewal",
  {
    id: serial("id").primaryKey(),
    monthlyDollarRate: numeric("monthly_dollar_rate", {
      precision: 10,
      scale: 2,
    }).notNull(),
    quantityInMonths: integer("quantity_in_months").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    totalDollarAmount: numeric("total_dollar_amount", {
      precision: 10,
      scale: 2,
    }).notNull(),
    totalCediEquivalent: numeric("total_cedi_equivalent", {
      precision: 10,
      scale: 2,
    }).notNull(),
    paymentReference: varchar("payment_reference", { length: 100 }),
  },
  (table) => [
    check(
      "chk_hosting_renewal_monthly_nonnegative",
      sql`${table.monthlyDollarRate} >= 0`,
    ),
    check(
      "chk_hosting_renewal_quantity_positive",
      sql`${table.quantityInMonths} >= 1`,
    ),
    check(
      "chk_hosting_renewal_totals_nonnegative",
      sql`${table.totalDollarAmount} >= 0 and ${table.totalCediEquivalent} >= 0`,
    ),
    check(
      "chk_hosting_renewal_dates_order",
      sql`${table.startDate} <= ${table.endDate}`,
    ),
    uniqueIndex("hosting_renewal_payment_ref_uidx").on(table.paymentReference),
  ],
);

export const hostingRenewalCheckout = pgTable("hosting_renewal_checkout", {
  id: uuid("id").primaryKey().defaultRandom(),
  reference: varchar("reference", { length: 100 }).notNull().unique(),
  quantityInMonths: integer("quantity_in_months").notNull(),
  monthlyDollarRate: numeric("monthly_dollar_rate", {
    precision: 10,
    scale: 2,
  }).notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: varchar("currency", { length: 10 }).notNull().default("GHS"),
  purpose: varchar("purpose", { length: 30 }).notNull().default("hosting_renewal"),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
