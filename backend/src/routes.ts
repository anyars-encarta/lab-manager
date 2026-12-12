import { Router, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { auth } from "./auth.js";
import { db } from "./db/index.js";
import {
  branches,
  clinicians,
  facilities,
  hostingRenewal,
  hostingRenewalCheckout,
  investigations,
  labOrders,
  laboratoryProfiles,
  nhiaClaims,
  orderItems,
  parameters,
  patients,
  payments,
  parameterReferenceRanges,
  resultEntries,
  userBranches,
  users,
} from "./db/schema.js";
import { requireAuth, requireRole } from "./middleware.js";
import { getSmsBalance, sendEmail } from "./lib/sms.js";

export const api = Router();
export const publicApi = Router();

const asyncRoute = (handler: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: (error?: unknown) => void) => {
    Promise.resolve(handler(req, res)).catch((error: unknown) => {
      if (error && typeof error === "object" && "statusCode" in error) {
        const statusError = error as { statusCode: number; message: string };
        res.status(statusError.statusCode).json({ error: statusError.message });
        return;
      }
      next(error);
    });
  };

const getPostgresErrorMeta = (error: unknown) => {
  if (!error || typeof error !== "object") return null;
  const top = error as { code?: string; constraint?: string; cause?: unknown };
  const cause = top.cause && typeof top.cause === "object"
    ? top.cause as { code?: string; constraint?: string }
    : null;
  return {
    code: top.code ?? cause?.code ?? null,
    constraint: top.constraint ?? cause?.constraint ?? null,
  };
};

type UserBranchSummary = {
  id: string;
  name: string;
  code: string;
};

const listUserBranches = async (userIds: string[]) => {
  if (userIds.length === 0) return new Map<string, UserBranchSummary[]>();
  const rows = await db.select({
    userId: userBranches.userId,
    branchId: branches.id,
    branchName: branches.name,
    branchCode: branches.code,
  })
    .from(userBranches)
    .innerJoin(branches, eq(userBranches.branchId, branches.id))
    .where(inArray(userBranches.userId, userIds))
    .orderBy(asc(branches.name), asc(branches.code));
  const branchesByUserId = new Map<string, UserBranchSummary[]>();
  for (const row of rows) {
    const list = branchesByUserId.get(row.userId) || [];
    list.push({
      id: row.branchId,
      name: row.branchName,
      code: row.branchCode,
    });
    branchesByUserId.set(row.userId, list);
  }
  return branchesByUserId;
};

const getUserBranchIds = async (userId: string) => {
  const rows = await db.select({ branchId: userBranches.branchId })
    .from(userBranches)
    .where(eq(userBranches.userId, userId));
  return rows.map((row) => row.branchId);
};

const getScopedBranchIds = async (req: Request) => {
  if (!req.appUser) throw Object.assign(new Error("Authentication required"), { statusCode: 401 });
  if (req.appUser.role === "admin") return null;
  const branchIds = await getUserBranchIds(req.appUser.id);
  if (branchIds.length === 0) {
    throw Object.assign(new Error("No branch assigned to this account"), { statusCode: 403 });
  }
  return branchIds;
};

const ensureBranchAccess = (branchIds: string[] | null, branchId: string) => {
  if (!branchIds) return;
  if (!branchIds.includes(branchId)) {
    throw Object.assign(new Error("You do not have access to this branch"), { statusCode: 403 });
  }
};

api.use(requireAuth);

publicApi.get("/public/hosting-renewal/info", asyncRoute(async (_req, res) => {
  const [profile] = await db.select({
    name: laboratoryProfiles.name,
    logoUrl: laboratoryProfiles.logoUrl,
    email: laboratoryProfiles.email,
    hosted: laboratoryProfiles.hosted,
    hostingExpiryDate: laboratoryProfiles.hostingExpiryDate,
    monthlyRenewalFee: laboratoryProfiles.monthlyRenewalFee,
  }).from(laboratoryProfiles).limit(1);
  const monthlyRenewalFee = profile?.monthlyRenewalFee || null;

  res.json({
    success: true,
    data: {
      businessName: profile?.name || "Laboratory",
      businessLogo: profile?.logoUrl || null,
      businessEmail: profile?.email || null,
      monthlyRenewalFee,
      hosted: profile?.hosted ?? false,
      hostingExpiryDate: profile?.hostingExpiryDate || null,
    },
  });
}));

publicApi.post("/public/hosting-renewal/checkout", asyncRoute(async (req, res) => {
  const body = z.object({
    reference: z.string().trim().min(1).max(100),
    quantityInMonths: z.coerce.number().int().min(1).max(36),
  }).parse(req.body);
  const [profile] = await db.select({
    monthlyRenewalFee: laboratoryProfiles.monthlyRenewalFee,
  }).from(laboratoryProfiles).limit(1);
  const monthlyRenewalFee = Number(profile?.monthlyRenewalFee || 0);
  if (!(monthlyRenewalFee > 0)) {
    return res.status(400).json({ success: false, error: "Monthly hosting renewal fee is not configured" });
  }

  const exchangeResponse = await fetch("https://api.frankfurter.dev/v2/rate/USD/GHS");
  if (!exchangeResponse.ok) {
    return res.status(502).json({ success: false, error: "Unable to load exchange rate" });
  }
  const exchangeBody = await exchangeResponse.json().catch(() => null) as { rate?: number } | null;
  const exchangeRate = Number(exchangeBody?.rate);
  if (!(exchangeRate > 0)) {
    return res.status(502).json({ success: false, error: "Invalid exchange rate" });
  }

  const amountGhs = Number((monthlyRenewalFee * body.quantityInMonths * exchangeRate).toFixed(2));
  const amountMinor = Math.round(amountGhs * 100);
  const [existingCheckout] = await db.select({
    reference: hostingRenewalCheckout.reference,
    quantityInMonths: hostingRenewalCheckout.quantityInMonths,
    monthlyDollarRate: hostingRenewalCheckout.monthlyDollarRate,
    amountMinor: hostingRenewalCheckout.amountMinor,
    status: hostingRenewalCheckout.status,
  }).from(hostingRenewalCheckout)
    .where(eq(hostingRenewalCheckout.reference, body.reference))
    .limit(1);
  if (existingCheckout) {
    const existingAmount = Number(existingCheckout.monthlyDollarRate);
    if (
      existingCheckout.quantityInMonths !== body.quantityInMonths ||
      Math.abs(existingAmount - monthlyRenewalFee) > 0.001 ||
      existingCheckout.amountMinor !== amountMinor
    ) {
      return res.status(409).json({ success: false, error: "Checkout terms conflict with an existing reference" });
    }
    return res.status(201).json({
      success: true,
      data: {
        reference: existingCheckout.reference,
        quantityInMonths: existingCheckout.quantityInMonths,
        amountMinor: existingCheckout.amountMinor,
        amountGhs: existingCheckout.amountMinor / 100,
        currency: "GHS",
      },
    });
  }
  const [createdCheckout] = await db.insert(hostingRenewalCheckout)
    .values({
      reference: body.reference,
      quantityInMonths: body.quantityInMonths,
      monthlyDollarRate: monthlyRenewalFee.toFixed(2),
      amountMinor,
      currency: "GHS",
      purpose: "hosting_renewal",
      status: "pending",
    })
    .onConflictDoNothing({
      target: hostingRenewalCheckout.reference,
    })
    .returning();
  const checkout = createdCheckout || (await db.select({
    reference: hostingRenewalCheckout.reference,
    quantityInMonths: hostingRenewalCheckout.quantityInMonths,
    monthlyDollarRate: hostingRenewalCheckout.monthlyDollarRate,
    amountMinor: hostingRenewalCheckout.amountMinor,
    currency: hostingRenewalCheckout.currency,
  }).from(hostingRenewalCheckout)
    .where(eq(hostingRenewalCheckout.reference, body.reference))
    .limit(1))[0];
  if (!checkout) {
    return res.status(409).json({ success: false, error: "Unable to create renewal checkout" });
  }
  const checkoutMonthlyRate = Number(checkout.monthlyDollarRate);
  if (
    checkout.quantityInMonths !== body.quantityInMonths ||
    Math.abs(checkoutMonthlyRate - monthlyRenewalFee) > 0.001 ||
    checkout.amountMinor !== amountMinor
  ) {
    return res.status(409).json({ success: false, error: "Checkout terms conflict with an existing reference" });
  }

  res.status(201).json({
    success: true,
    data: {
      reference: checkout.reference,
      quantityInMonths: checkout.quantityInMonths,
      amountMinor: checkout.amountMinor,
      amountGhs: checkout.amountMinor / 100,
      currency: checkout.currency,
    },
  });
}));

publicApi.post("/public/hosting-renewal/confirm", asyncRoute(async (req, res) => {
  const body = z.object({
    checkoutReference: z.string().trim().min(1).optional(),
    quantityInMonths: z.coerce.number().int().min(1).max(36),
    payment: z.object({
      reference: z.unknown().optional(),
      transactionId: z.unknown().optional(),
      status: z.unknown().optional(),
      amount: z.coerce.number().nonnegative().optional(),
      currency: z.string().optional(),
    }),
  }).parse(req.body);

  const reference = String(body.payment.reference ?? body.payment.transactionId ?? "").trim();
  if (!reference) return res.status(400).json({ success: false, error: "Payment reference is required" });
  const checkoutReference = body.checkoutReference || reference;
  if (reference !== checkoutReference) {
    return res.status(400).json({ success: false, error: "Payment reference does not match checkout" });
  }
  const [checkout] = await db.select().from(hostingRenewalCheckout)
    .where(eq(hostingRenewalCheckout.reference, checkoutReference))
    .limit(1);
  if (!checkout) {
    return res.status(400).json({ success: false, error: "Renewal checkout not found" });
  }
  if (checkout.quantityInMonths !== body.quantityInMonths) {
    return res.status(400).json({ success: false, error: "Renewal quantity does not match checkout" });
  }
  if (checkout.purpose !== "hosting_renewal" || checkout.currency !== "GHS") {
    return res.status(400).json({ success: false, error: "Invalid renewal checkout" });
  }
  if (!PAYSTACK_MAIN_SECRET_KEY) return res.status(503).json({ success: false, error: "Paystack is not configured" });

  const verifyResponse = await fetchWithTimeout(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    { headers: { Authorization: `Bearer ${PAYSTACK_MAIN_SECRET_KEY}` } },
    PAYSTACK_MAIN_VERIFY_TIMEOUT_MS,
  );
  const verifyBody = await verifyResponse.json().catch(() => null) as {
    status?: boolean;
    data?: {
      status?: string;
      amount?: number;
      currency?: string;
    };
  } | null;
  if (!verifyResponse.ok || !verifyBody?.status || verifyBody.data?.status !== "success") {
    return res.status(400).json({ success: false, error: "Paystack payment could not be verified" });
  }

  const paidCedi = Number(verifyBody.data?.amount || 0) / 100;
  if (!Number.isFinite(paidCedi) || Number(verifyBody.data?.amount || 0) !== checkout.amountMinor) {
    return res.status(400).json({ success: false, error: "Verified payment amount does not match checkout" });
  }

  const [profile] = await db.select().from(laboratoryProfiles).limit(1);
  const monthlyDollarRate = Number(checkout.monthlyDollarRate);
  if (!(monthlyDollarRate > 0)) {
    return res.status(400).json({ success: false, error: "Checkout monthly fee is invalid" });
  }
  const totalDollarAmount = monthlyDollarRate * body.quantityInMonths;

  const result = await db.transaction(async (tx) => {
    const [existingRenewal] = await tx.select({
      id: hostingRenewal.id,
      endDate: hostingRenewal.endDate,
      paymentReference: hostingRenewal.paymentReference,
    }).from(hostingRenewal)
      .where(eq(hostingRenewal.paymentReference, reference))
      .limit(1);
    if (existingRenewal) {
      return { endDate: existingRenewal.endDate, duplicate: true };
    }

    const [lockedProfile] = await tx.select()
      .from(laboratoryProfiles)
      .where(profile ? eq(laboratoryProfiles.id, profile.id) : sql`true`)
      .for("update")
      .limit(1);

    const today = new Date();
    const startDate = today.toISOString().slice(0, 10);
    const currentExpiry = lockedProfile?.hostingExpiryDate
      ? new Date(`${lockedProfile.hostingExpiryDate}T00:00:00Z`)
      : null;
    const start = currentExpiry && currentExpiry > today ? currentExpiry : today;
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + body.quantityInMonths);
    const endDate = end.toISOString().slice(0, 10);

    await tx.insert(hostingRenewal).values({
      monthlyDollarRate: monthlyDollarRate.toFixed(2),
      quantityInMonths: body.quantityInMonths,
      startDate,
      endDate,
      totalDollarAmount: totalDollarAmount.toFixed(2),
      totalCediEquivalent: (checkout.amountMinor / 100).toFixed(2),
      paymentReference: reference,
    });
    if (lockedProfile) {
      await tx.update(laboratoryProfiles).set({
        hosted: true,
        hostingExpiryDate: endDate,
      }).where(eq(laboratoryProfiles.id, lockedProfile.id));
    } else {
      await tx.insert(laboratoryProfiles).values({
        name: "Laboratory",
        hosted: true,
        hostingExpiryDate: endDate,
      });
    }
    const [appliedCheckout] = await tx.update(hostingRenewalCheckout)
      .set({ status: "applied" })
      .where(and(
        eq(hostingRenewalCheckout.reference, checkoutReference),
        eq(hostingRenewalCheckout.status, "pending"),
        eq(hostingRenewalCheckout.quantityInMonths, body.quantityInMonths),
        eq(hostingRenewalCheckout.amountMinor, checkout.amountMinor),
        eq(hostingRenewalCheckout.monthlyDollarRate, checkout.monthlyDollarRate),
      ))
      .returning({ reference: hostingRenewalCheckout.reference });
    if (!appliedCheckout) {
      throw Object.assign(new Error("Renewal checkout is no longer pending or has changed"), { statusCode: 409 });
    }
    return { endDate, duplicate: false };
  });

  res.json({
    success: true,
    data: {
      paymentReference: reference,
      renewal: { endDate: result.endDate },
    },
  });
}));

const numberValue = (value: unknown) => Number(value ?? 0);
const toMinorUnits = (value: unknown) => Math.round(numberValue(value) * 100);
const coveredInvestigationCost = (item: typeof investigations.$inferSelect) =>
  numberValue(item.coveredTariff);
const xmlEscape = (value: unknown) => String(value ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");
const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
const exclusiveEndDate = (dateValue: string) => {
  const date = new Date(`${dateValue}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
};
const normalizeExclusiveClaimEnd = (value: Date) => {
  if (
    value.getUTCHours() === 23 &&
    value.getUTCMinutes() === 59 &&
    value.getUTCSeconds() === 59
  ) {
    value.setUTCDate(value.getUTCDate() + 1);
    value.setUTCHours(0, 0, 0, 0);
  }
  return value;
};
const isUnderThreeMonths = (birthDate: Date | null, at: Date = new Date()) => {
  if (!birthDate) return false;
  const cutoff = new Date(at);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 3);
  return birthDate > cutoff;
};
const investigationCharge = (item: typeof investigations.$inferSelect) =>
  item.covered
    ? numberValue(item.topUp)
    : numberValue(item.uncoveredTariff);
const calendarAge = (birthDate: Date, at: Date = new Date()) => {
  const today = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  const birth = new Date(Date.UTC(birthDate.getUTCFullYear(), birthDate.getUTCMonth(), birthDate.getUTCDate()));
  if (today < birth) return 0;
  let age = today.getUTCFullYear() - birth.getUTCFullYear();
  if (
    today.getUTCMonth() < birth.getUTCMonth() ||
    (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate())
  ) age -= 1;
  return Math.max(0, age);
};
const prefixNumber = (prefix: string) => {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `${prefix}-${date}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
};

const parseVerifyTimeoutMs = (value: string | undefined, fallbackMs = 10_000) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallbackMs;
  return Math.round(parsed);
};

const PAYSTACK_MAIN_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || "";
const PAYSTACK_BUSINESS_SECRET_KEY = process.env.PAYSTACK_BUSINESS_SECRET_KEY || "";
const PAYSTACK_BUSINESS_PUBLIC_KEY = process.env.PAYSTACK_BUSINESS_PUBLIC_KEY || "";
const PAYSTACK_MAIN_VERIFY_TIMEOUT_MS = parseVerifyTimeoutMs(process.env.PAYSTACK_VERIFY_TIMEOUT_MS);
const PAYSTACK_BUSINESS_VERIFY_TIMEOUT_MS = parseVerifyTimeoutMs(process.env.PAYSTACK_BUSINESS_VERIFY_TIMEOUT_MS);

const fetchWithTimeout = async (
  url: string,
  options: RequestInit,
  timeoutMs = 10_000,
) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
};

const readLimitedImage = async (url: string, maxBytes = 5 * 1024 * 1024) => {
  const response = await fetchWithTimeout(url, { redirect: "manual" });
  if (!response.ok || response.status >= 300 && response.status < 400) {
    throw new Error("Logo URL returned an invalid response");
  }
  const contentLength = response.headers.get("content-length");
  if (contentLength && Number.isFinite(Number(contentLength)) && Number(contentLength) > maxBytes) {
    throw new Error("Logo exceeds the size limit");
  }
  if (!response.body) throw new Error("Logo response has no body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("Logo exceeds the size limit");
    }
    chunks.push(value);
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const image = Buffer.from(result);
  const isPng =
    image.length >= 8 &&
    image[0] === 0x89 &&
    image[1] === 0x50 &&
    image[2] === 0x4e &&
    image[3] === 0x47 &&
    image[4] === 0x0d &&
    image[5] === 0x0a &&
    image[6] === 0x1a &&
    image[7] === 0x0a;
  const isJpeg = image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
  if (!isPng && !isJpeg) {
    throw new Error("Unsupported logo image format");
  }
  return image;
};

api.get("/me", asyncRoute(async (req, res) => {
  const user = req.appUser;
  if (!user) return res.status(401).json({ error: "Authentication required" });
  const branchesByUserId = await listUserBranches([user.id]);
  res.json({
    user: {
      ...user,
      branches: branchesByUserId.get(user.id) || [],
    },
  });
}));

api.get("/sms/balance", asyncRoute(async (_req, res) => {
  const result = await getSmsBalance();
  if (!result.success) {
    return res.status(502).json({
      success: false,
      balance: null,
      message: result.message || "Unable to fetch SMS balance",
    });
  }
  res.json({
    success: true,
    balance: result.balance ?? null,
  });
}));

api.get("/users", requireRole("admin"), asyncRoute(async (_req, res) => {
  const rows = await db.select()
    .from(users)
    .where(sql`lower(${users.email}) != 'admin@encarta.local'`)
    .orderBy(asc(users.name));
  const branchesByUserId = await listUserBranches(rows.map((user) => user.id));
  res.json(rows.map((user) => ({
    ...user,
    branches: branchesByUserId.get(user.id) || [],
  })));
}));

api.get("/users/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const id = String(req.params.id);
  const user = await db.query.users.findFirst({ where: eq(users.id, id) });
  if (!user) return res.status(404).json({ error: "User not found" });
  const branchesByUserId = await listUserBranches([user.id]);
  res.json({
    ...user,
    branches: branchesByUserId.get(user.id) || [],
  });
}));

api.post("/users", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().min(2),
    email: z.email(),
    password: z.string().min(8),
    role: z.enum(["admin", "frontdesk", "account", "technician", "doctor"]),
    image: z.string().nullable().optional(),
    branchIds: z.array(z.uuid()).optional(),
  }).parse(req.body);
  const branchIds = Array.from(new Set(body.branchIds || []));
  if (body.role !== "admin" && branchIds.length === 0) {
    return res.status(400).json({ error: "Non-admin users must be assigned to at least one branch" });
  }
  if (branchIds.length > 0) {
    const existingBranches = await db.select({ id: branches.id })
      .from(branches)
      .where(inArray(branches.id, branchIds));
    if (existingBranches.length !== branchIds.length) {
      return res.status(400).json({ error: "One or more selected branches are invalid" });
    }
  }

  const created = await auth.api.signUpEmail({
    headers: new Headers({ "user-agent": "provisioning-signup" }),
    body: { name: body.name, email: body.email, password: body.password },
  });
  try {
    await db.update(users).set({ role: body.role, image: body.image || null }).where(eq(users.id, created.user.id));
    if (branchIds.length > 0) {
      await db.insert(userBranches).values(
        branchIds.map((branchId) => ({
          userId: created.user.id,
          branchId,
        })),
      );
    }
  } catch (error) {
    await db.delete(users).where(eq(users.id, created.user.id));
    throw error;
  }
  const user = await db.query.users.findFirst({ where: eq(users.id, created.user.id) });
  if (!user) return res.status(500).json({ error: "Unable to load created user" });
  const branchesByUserId = await listUserBranches([user.id]);
  res.status(201).json({
    ...user,
    branches: branchesByUserId.get(user.id) || [],
  });
}));

api.patch("/users/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().min(2).optional(),
    email: z.email().optional(),
    image: z.string().nullable().optional(),
    role: z.enum(["admin", "frontdesk", "account", "technician", "doctor"]).optional(),
    active: z.boolean().optional(),
    branchIds: z.array(z.uuid()).optional(),
  }).parse(req.body);
  const id = String(req.params.id);
  const branchIds = body.branchIds ? Array.from(new Set(body.branchIds)) : undefined;
  const { branchIds: _branchIds, ...profileValues } = body;
  const values = {
    ...profileValues,
    updatedAt: new Date(),
  };
  const [updated] = await db.transaction(async (tx) => {
    const [lockedUser] = await tx.select().from(users)
      .where(eq(users.id, id))
      .for("update");
    if (!lockedUser) throw Object.assign(new Error("User not found"), { statusCode: 404 });

    const nextRole = body.role || lockedUser.role;
    if (nextRole !== "admin") {
      if (branchIds && branchIds.length === 0) {
        throw Object.assign(new Error("Non-admin users must be assigned to at least one branch"), { statusCode: 400 });
      }
      if (!branchIds) {
        const countRows = await tx.select({ count: sql<number>`count(*)::int` })
          .from(userBranches)
          .where(eq(userBranches.userId, id));
        if (Number(countRows[0]?.count || 0) === 0) {
          throw Object.assign(new Error("Non-admin users must have at least one assigned branch"), { statusCode: 400 });
        }
      }
    }

    if (branchIds && branchIds.length > 0) {
      const existingBranches = await tx.select({ id: branches.id })
        .from(branches)
        .where(inArray(branches.id, branchIds));
      if (existingBranches.length !== branchIds.length) {
        throw Object.assign(new Error("One or more selected branches are invalid"), { statusCode: 400 });
      }
    }

    const result = await tx.update(users).set(values).where(eq(users.id, id)).returning();
    if (branchIds) {
      await tx.delete(userBranches).where(eq(userBranches.userId, id));
      if (branchIds.length > 0) {
        await tx.insert(userBranches).values(
          branchIds.map((branchId) => ({
            userId: id,
            branchId,
          })),
        );
      }
    }
    return result;
  });
  if (!updated) return res.status(404).json({ error: "User not found" });
  const branchesByUserId = await listUserBranches([updated.id]);
  res.json({
    ...updated,
    branches: branchesByUserId.get(updated.id) || [],
  });
}));

api.patch("/users/me/profile", asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().min(2).optional(),
    email: z.email().optional(),
    image: z.string().nullable().optional(),
    currentPassword: z.string().optional(),
    newPassword: z.string().optional(),
  }).parse(req.body);
  const currentPassword = body.currentPassword ?? "";
  const newPassword = body.newPassword ?? "";
  const wantsPasswordChange = currentPassword.length > 0 || newPassword.length > 0;
  if (wantsPasswordChange && (!currentPassword || !newPassword)) {
    return res.status(400).json({ error: "Current password and new password are required to change password" });
  }
  if (newPassword && newPassword.length < 8) {
    return res.status(400).json({ error: "New password must be at least 8 characters" });
  }
  const id = req.appUser!.id;
  if (body.email) {
    const conflictingEmail = await db.query.users.findFirst({
      where: and(
        sql`lower(${users.email}) = lower(${body.email})`,
        sql`${users.id} <> ${id}`,
      ),
    });
    if (conflictingEmail) {
      return res.status(409).json({ error: "A user with this email already exists" });
    }
  }
  if (wantsPasswordChange) {
    try {
      await auth.api.changePassword({
        headers: new Headers(req.headers as Record<string, string>),
        body: {
          currentPassword,
          newPassword,
          revokeOtherSessions: false,
        },
      });
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : "Unable to change password",
      });
    }
  }
  let updated;
  try {
    [updated] = await db.update(users).set({
      name: body.name,
      email: body.email,
      image: body.image,
      updatedAt: new Date(),
    }).where(eq(users.id, id)).returning();
  } catch (error) {
    if (error && typeof error === "object" && "code" in error &&
        (error as { code?: string }).code === "23505") {
      return res.status(409).json({
        error: wantsPasswordChange
          ? "Password was changed, but profile email is already in use"
          : "A user with this email already exists",
      });
    }
    return res.status(500).json({
      error: wantsPasswordChange
        ? "Password was changed, but profile update failed"
        : "Unable to update profile",
    });
  }
  if (!updated) return res.status(404).json({ error: "User not found" });
  res.json({ user: updated });
}));

api.post("/users/image", asyncRoute(async (req, res) => {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    return res.status(503).json({ error: "Cloudinary is not configured" });
  }

  const body = z.object({
    dataUrl: z.string(),
    fileName: z.string().optional(),
  }).parse(req.body);
  const match = body.dataUrl.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/);
  if (!match) return res.status(400).json({ error: "Invalid image data" });

  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > 5 * 1024 * 1024) {
    return res.status(400).json({ error: "Image must be 5 MB or smaller" });
  }
  const isPng = buffer.length >= 24
    && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    && buffer.subarray(12, 16).toString("ascii") === "IHDR";
  const isJpeg = buffer.length >= 4
    && buffer[0] === 0xff
    && buffer[1] === 0xd8
    && buffer[2] === 0xff
    && buffer[buffer.length - 2] === 0xff
    && buffer[buffer.length - 1] === 0xd9;
  const decodedMime = isPng ? "image/png" : isJpeg ? "image/jpeg" : null;
  if (decodedMime !== match[1]) {
    return res.status(400).json({ error: "Image data must be a valid PNG or JPEG" });
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = "lab-manager/user-images";
  const signature = createHash("sha1")
    .update(`allowed_formats=jpg,png&folder=${folder}&timestamp=${timestamp}${apiSecret}`)
    .digest("hex");
  const uploadUrl = process.env.CLOUDINARY_UPLOAD_URL?.trim()
    || `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`;
  const uploadData = new FormData();
  uploadData.append("file", new Blob([buffer], { type: match[1] }), body.fileName || "user-image");
  uploadData.append("api_key", apiKey);
  uploadData.append("timestamp", String(timestamp));
  uploadData.append("signature", signature);
  uploadData.append("folder", folder);
  uploadData.append("allowed_formats", "jpg,png");

  const uploadResponse = await fetchWithTimeout(uploadUrl, { method: "POST", body: uploadData });
  const uploaded = await uploadResponse.json().catch(() => null) as {
    secure_url?: string;
    error?: { message?: string };
  } | null;
  if (!uploadResponse.ok || !uploaded?.secure_url) {
    return res.status(502).json({ error: uploaded?.error?.message || "Unable to upload image" });
  }
  res.json({ secureUrl: uploaded.secure_url });
}));

api.get("/facilities", asyncRoute(async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const hasPagination = req.query.page !== undefined || req.query.pageSize !== undefined || req.query.search !== undefined;
  if (!hasPagination) {
    res.json(await db.select().from(facilities).orderBy(asc(facilities.name)));
    return;
  }
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20) || 20));
  const offset = (page - 1) * pageSize;
  const where = search
    ? or(
        ilike(facilities.name, `%${search}%`),
        ilike(facilities.code, `%${search}%`),
        ilike(facilities.phone, `%${search}%`),
        ilike(facilities.nhiaFacilityCode, `%${search}%`),
      )
    : undefined;
  const [rows, countRows] = await Promise.all([
    db.select().from(facilities).where(where).orderBy(asc(facilities.name)).limit(pageSize).offset(offset),
    db.select({ count: sql<number>`count(*)::int` }).from(facilities).where(where),
  ]);
  res.json({ data: rows, page, pageSize, total: Number(countRows[0]?.count || 0) });
}));

api.post("/facilities", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().min(2),
    code: z.string().optional(),
    address: z.string().optional(),
    phone: z.string().optional(),
    email: z.union([z.email(), z.literal("")]).optional(),
    nhiaFacilityCode: z.string().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
  }).parse(req.body);
  const normalizedBody = {
    ...body,
    code: body.code?.trim() || null,
  };
  const [created] = await db.insert(facilities).values(normalizedBody).returning();
  res.status(201).json(created);
}));

api.patch("/facilities/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().min(2).optional(),
    code: z.string().nullable().optional(),
    address: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
    email: z.union([z.email(), z.literal("")]).nullable().optional(),
    nhiaFacilityCode: z.string().nullable().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
  }).parse(req.body);
  const id = String(req.params.id);
  const [updated] = await db.update(facilities).set(body).where(eq(facilities.id, id)).returning();
  if (!updated) return res.status(404).json({ error: "Facility not found" });
  res.json(updated);
}));

api.get("/branches", asyncRoute(async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const scopedBranchIds = await getScopedBranchIds(req);
  const hasPagination = req.query.page !== undefined || req.query.pageSize !== undefined || req.query.search !== undefined;
  const scopeWhere = scopedBranchIds ? inArray(branches.id, scopedBranchIds) : undefined;
  if (!hasPagination) {
    res.json(await db.select().from(branches).where(scopeWhere).orderBy(asc(branches.name)));
    return;
  }
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20) || 20));
  const offset = (page - 1) * pageSize;
  const searchWhere = search
    ? or(
        ilike(branches.name, `%${search}%`),
        ilike(branches.code, `%${search}%`),
        ilike(branches.phone, `%${search}%`),
        ilike(branches.email, `%${search}%`),
      )
    : undefined;
  const where = and(scopeWhere, searchWhere);
  const [rows, countRows] = await Promise.all([
    db.select().from(branches).where(where).orderBy(asc(branches.name)).limit(pageSize).offset(offset),
    db.select({ count: sql<number>`count(*)::int` }).from(branches).where(where),
  ]);
  res.json({ data: rows, page, pageSize, total: Number(countRows[0]?.count || 0) });
}));

api.get("/branches/:id", asyncRoute(async (req, res) => {
  const branch = await db.query.branches.findFirst({ where: eq(branches.id, String(req.params.id)) });
  if (!branch) return res.status(404).json({ error: "Branch not found" });
  const scopedBranchIds = await getScopedBranchIds(req);
  ensureBranchAccess(scopedBranchIds, branch.id);
  res.json(branch);
}));

api.post("/branches", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(200),
    code: z.string().trim().min(1).max(50),
    address: z.union([z.string().trim(), z.literal("")]).optional(),
    phone: z.union([z.string().trim().max(30), z.literal("")]).optional(),
    email: z.union([z.email(), z.literal("")]).optional(),
    active: z.boolean().optional(),
  }).parse(req.body);
  try {
    const [created] = await db.insert(branches).values({
      name: body.name,
      code: body.code,
      address: body.address || null,
      phone: body.phone || null,
      email: body.email || null,
      active: body.active ?? true,
    }).returning();
    res.status(201).json(created);
  } catch (error) {
    const meta = getPostgresErrorMeta(error);
    if (meta?.code === "23505" && meta.constraint === "branches_code_uidx") {
      return res.status(409).json({ error: "Branch code already exists" });
    }
    throw error;
  }
}));

api.patch("/branches/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(200).optional(),
    code: z.string().trim().min(1).max(50).optional(),
    address: z.union([z.string().trim(), z.literal("")]).nullable().optional(),
    phone: z.union([z.string().trim().max(30), z.literal("")]).nullable().optional(),
    email: z.union([z.email(), z.literal("")]).nullable().optional(),
    active: z.boolean().optional(),
  }).parse(req.body);
  const values = {
    ...body,
    address: body.address === "" ? null : body.address,
    phone: body.phone === "" ? null : body.phone,
    email: body.email === "" ? null : body.email,
    updatedAt: new Date(),
  };
  try {
    const [updated] = await db.update(branches).set(values).where(eq(branches.id, String(req.params.id))).returning();
    if (!updated) return res.status(404).json({ error: "Branch not found" });
    res.json(updated);
  } catch (error) {
    const meta = getPostgresErrorMeta(error);
    if (meta?.code === "23505" && meta.constraint === "branches_code_uidx") {
      return res.status(409).json({ error: "Branch code already exists" });
    }
    throw error;
  }
}));

api.delete("/branches/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const branchId = String(req.params.id);
  const [deleted] = await db.delete(branches).where(and(
    eq(branches.id, branchId),
    sql`not exists (select 1 from ${userBranches} ub where ub.branch_id = ${branches.id})`,
    sql`not exists (select 1 from ${patients} p where p.branch_id = ${branches.id})`,
    sql`not exists (select 1 from ${labOrders} o where o.branch_id = ${branches.id})`,
  )).returning();
  if (!deleted) {
    const existing = await db.query.branches.findFirst({ where: eq(branches.id, branchId) });
    if (!existing) return res.status(404).json({ error: "Branch not found" });
    return res.status(409).json({ error: "Transfer staff and records before deleting this branch" });
  }
  res.status(204).send();
}));

api.get("/clinicians", asyncRoute(async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 100) || 100));
  const offset = (page - 1) * pageSize;
  const where = search
    ? or(
        ilike(clinicians.name, `%${search}%`),
        ilike(clinicians.phone, `%${search}%`),
        ilike(clinicians.email, `%${search}%`),
      )
    : undefined;
  const [rows, countRows] = await Promise.all([
    db.select({
      clinician: clinicians,
      facility: {
        id: facilities.id,
        name: facilities.name,
        code: facilities.code,
      },
    })
      .from(clinicians)
      .leftJoin(facilities, eq(clinicians.facilityId, facilities.id))
      .where(where)
      .orderBy(asc(clinicians.name), asc(clinicians.id))
      .limit(pageSize)
      .offset(offset),
    db.select({ count: sql<number>`count(*)::int` }).from(clinicians).where(where),
  ]);
  res.json({
    data: rows.map((row) => ({
      ...row.clinician,
      facility: row.facility,
    })),
    page,
    pageSize,
    total: Number(countRows[0]?.count || 0),
  });
}));

api.post("/clinicians", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2),
    phone: z.union([z.string().trim().max(30), z.literal("")]).optional(),
    email: z.union([z.email(), z.literal("")]).optional(),
    facilityId: z.uuid(),
    active: z.boolean().optional(),
  }).parse(req.body);
  const facility = await db.query.facilities.findFirst({ where: eq(facilities.id, body.facilityId) });
  if (!facility) return res.status(400).json({ error: "A valid referring facility is required" });
  const [created] = await db.insert(clinicians).values({
    name: body.name,
    phone: body.phone || null,
    email: body.email || null,
    facilityId: body.facilityId,
    active: body.active ?? true,
  }).returning();
  res.status(201).json(created);
}));

api.patch("/clinicians/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).optional(),
    phone: z.union([z.string().trim().max(30), z.literal("")]).nullable().optional(),
    email: z.union([z.email(), z.literal("")]).nullable().optional(),
    facilityId: z.uuid().nullable().optional(),
    active: z.boolean().optional(),
  }).parse(req.body);
  if (body.facilityId) {
    const facility = await db.query.facilities.findFirst({ where: eq(facilities.id, body.facilityId) });
    if (!facility) return res.status(400).json({ error: "A valid referring facility is required" });
  }
  const values = {
    ...body,
    phone: body.phone === "" ? null : body.phone,
    email: body.email === "" ? null : body.email,
    updatedAt: new Date(),
  };
  const [updated] = await db.update(clinicians).set(values).where(eq(clinicians.id, String(req.params.id))).returning();
  if (!updated) return res.status(404).json({ error: "Clinician not found" });
  res.json(updated);
}));

api.delete("/clinicians/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  try {
    const [deleted] = await db.delete(clinicians).where(eq(clinicians.id, String(req.params.id))).returning();
    if (!deleted) return res.status(404).json({ error: "Clinician not found" });
    res.status(204).send();
  } catch (error) {
    const code =
      (error as { code?: string }).code ??
      (error as { cause?: { code?: string } }).cause?.code;
    if (code === "23503") {
      return res.status(409).json({ error: "Clinician is referenced by laboratory orders; deactivate this clinician instead." });
    }
    throw error;
  }
}));

api.get("/laboratory-profile", asyncRoute(async (_req, res) => {
  const profile = (await db.select().from(laboratoryProfiles).limit(1))[0];
  res.json(profile || null);
}));

api.post("/laboratory-profile/logo", requireRole("admin"), asyncRoute(async (req, res) => {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    return res.status(503).json({ error: "Cloudinary is not configured" });
  }

  const body = z.object({
    dataUrl: z.string(),
    fileName: z.string().optional(),
  }).parse(req.body);
  const match = body.dataUrl.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/);
  if (!match) return res.status(400).json({ error: "Invalid image data" });

  const mimeType = match[1];
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > 5 * 1024 * 1024) {
    return res.status(400).json({ error: "Logo must be 5 MB or smaller" });
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = "lab-manager/laboratory-logos";
  const signature = createHash("sha1")
    .update(`folder=${folder}&timestamp=${timestamp}${apiSecret}`)
    .digest("hex");
  const uploadUrl = process.env.CLOUDINARY_UPLOAD_URL?.trim()
    || `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`;

  const uploadData = new FormData();
  uploadData.append("file", new Blob([buffer], { type: mimeType }), body.fileName || "laboratory-logo");
  uploadData.append("api_key", apiKey);
  uploadData.append("timestamp", String(timestamp));
  uploadData.append("signature", signature);
  uploadData.append("folder", folder);

  const uploadResponse = await fetchWithTimeout(uploadUrl, { method: "POST", body: uploadData });
  const uploaded = await uploadResponse.json().catch(() => null) as {
    secure_url?: string;
    error?: { message?: string };
  } | null;
  if (!uploadResponse.ok || !uploaded?.secure_url) {
    return res.status(502).json({ error: uploaded?.error?.message || "Unable to upload logo" });
  }

  res.json({ secureUrl: uploaded.secure_url });
}));

api.put("/laboratory-profile", requireRole("admin"), asyncRoute(async (req, res) => {
  let uploadHost: string | null = null;
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const effectiveUploadUrl = process.env.CLOUDINARY_UPLOAD_URL?.trim()
    || (cloudName ? `https://api.cloudinary.com/v1_1/${cloudName}/image/upload` : "");
  try {
    const parsed = new URL(effectiveUploadUrl);
    if (parsed.protocol === "https:") uploadHost = parsed.host.toLowerCase();
  } catch {
    uploadHost = null;
  }
  const logoUrlSchema = z.union([
    z.literal(""),
    z.literal(null),
    z.string().refine((value) => {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" || uploadHost === null) return false;
        const allowedHosts = new Set([uploadHost]);
        if (uploadHost.startsWith("api.")) {
          allowedHosts.add(uploadHost.replace(/^api\./, "res."));
        }
        return allowedHosts.has(url.host.toLowerCase());
      } catch {
        return false;
      }
    }, "Logo URL must be an HTTPS URL hosted by the configured Cloudinary upload host"),
  ]).optional();
  const body = z.object({
    name: z.string().min(2),
    logoUrl: logoUrlSchema,
    address: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
    email: z.union([z.email(), z.literal("")]).nullable().optional(),
    slogan: z.string().nullable().optional(),
    currency: z.string().min(3).max(10).optional(),
    preAuthorizationCodes: z.string().nullable().optional(),
    sendDailyAndWeeklyReports: z.boolean().optional(),
    sendUserLoginReport: z.boolean().optional(),
  }).strip().parse(req.body);
  const existing = (await db.select().from(laboratoryProfiles).limit(1))[0];
  const values = {
    name: body.name,
    logoUrl: body.logoUrl || null,
    address: body.address || null,
    phone: body.phone || null,
    email: body.email || null,
    slogan: body.slogan || null,
    currency: body.currency || "GHS",
    preAuthorizationCodes: body.preAuthorizationCodes?.trim() || null,
  };
  const reportSettings: {
    sendDailyAndWeeklyReports?: boolean;
    sendUserLoginReport?: boolean;
  } = {};
  if ("sendDailyAndWeeklyReports" in body) {
    reportSettings.sendDailyAndWeeklyReports = body.sendDailyAndWeeklyReports ?? false;
  } else if (!existing) {
    reportSettings.sendDailyAndWeeklyReports = false;
  }
  if ("sendUserLoginReport" in body) {
    reportSettings.sendUserLoginReport = body.sendUserLoginReport ?? false;
  } else if (!existing) {
    reportSettings.sendUserLoginReport = false;
  }
  const payload = {
    ...values,
    ...reportSettings,
  };
  const [saved] = existing
    ? await db.update(laboratoryProfiles).set(payload).where(eq(laboratoryProfiles.id, existing.id)).returning()
    : await db.insert(laboratoryProfiles).values(payload).returning();
  res.json(saved);
}));

api.get("/investigations", asyncRoute(async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20) || 20));
  const offset = (page - 1) * pageSize;
  const where = and(
    req.query.facilityId ? eq(investigations.facilityId, String(req.query.facilityId)) : undefined,
    search ? or(
      ilike(investigations.name, `%${search}%`),
      ilike(investigations.gdrgCode, `%${search}%`),
      ilike(investigations.specimenType, `%${search}%`),
    ) : undefined,
  );
  const [rows, countRows] = await Promise.all([
    db.select().from(investigations)
      .where(where)
      .orderBy(asc(investigations.name))
      .limit(pageSize)
      .offset(offset),
    db.select({ count: sql<number>`count(*)::int` }).from(investigations).where(where),
  ]);
  res.json({
    data: rows,
    page,
    pageSize,
    total: Number(countRows[0]?.count || 0),
  });
}));

api.post("/investigations", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    gdrgCode: z.string().trim().max(50).optional(),
    name: z.string().min(2),
    specimenType: z.string().trim().optional(),
    coveredTariff: z.coerce.number().nonnegative().optional(),
    uncoveredTariff: z.coerce.number().nonnegative().optional(),
    topUp: z.coerce.number().nonnegative().optional(),
    covered: z.boolean().optional(),
  }).parse(req.body);
  const facility = (await db.select().from(facilities).orderBy(asc(facilities.name)).limit(1))[0];
  if (!facility) return res.status(400).json({ error: "At least one facility is required" });
  const [created] = await db.insert(investigations).values({
    facilityId: facility.id,
    code: body.gdrgCode || `INV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    gdrgCode: body.gdrgCode,
    name: body.name,
    specimenType: body.specimenType,
    coveredTariff: (body.coveredTariff ?? 0).toFixed(2),
    uncoveredTariff: (body.uncoveredTariff ?? 0).toFixed(2),
    topUp: (body.topUp ?? 0).toFixed(2),
    price: (body.topUp ?? 0).toFixed(2),
    category: "investigation",
    covered: body.covered ?? true,
  }).returning();
  res.status(201).json(created);
}));

api.patch("/investigations/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    gdrgCode: z.string().trim().max(50).nullable().optional(),
    name: z.string().min(2).optional(),
    specimenType: z.string().optional(),
    coveredTariff: z.coerce.number().nonnegative().optional(),
    uncoveredTariff: z.coerce.number().nonnegative().optional(),
    topUp: z.coerce.number().nonnegative().optional(),
    active: z.boolean().optional(),
    covered: z.boolean().optional(),
  }).parse(req.body);
  const id = String(req.params.id);
  const values = {
    gdrgCode: body.gdrgCode,
    name: body.name,
    specimenType: body.specimenType,
    active: body.active,
    covered: body.covered,
    coveredTariff: body.coveredTariff?.toFixed(2),
    uncoveredTariff: body.uncoveredTariff?.toFixed(2),
    topUp: body.topUp?.toFixed(2),
  };
  if (body.coveredTariff != null || body.topUp != null) {
    const existing = await db.query.investigations.findFirst({ where: eq(investigations.id, id) });
    const topUp = body.topUp ?? numberValue(existing?.topUp);
    Object.assign(values, { price: topUp.toFixed(2) });
  }
  const [updated] = await db.update(investigations).set(values).where(eq(investigations.id, id)).returning();
  if (!updated) return res.status(404).json({ error: "Investigation not found" });
  res.json(updated);
}));

api.get("/investigations/:id/parameters", asyncRoute(async (req, res) => {
  const id = String(req.params.id);
  res.json(await db.select().from(parameters).where(eq(parameters.investigationId, id)).orderBy(asc(parameters.sortOrder)));
}));

api.post("/investigations/:id/parameters", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    unit: z.string().nullable().optional(),
    referenceRange: z.string().nullable().optional(),
    referenceLow: z.union([z.null(), z.coerce.number()]).optional(),
    referenceHigh: z.union([z.null(), z.coerce.number()]).optional(),
    dataType: z.enum(["text", "number", "boolean"]).default("text"),
    decimalPlaces: z.number().int().nonnegative().default(0),
    sortOrder: z.number().int().nonnegative().default(0),
    active: z.boolean().optional(),
  }).parse(req.body);
  if (body.referenceLow != null && body.referenceHigh != null && body.referenceLow > body.referenceHigh) {
    return res.status(400).json({ error: "Reference low cannot exceed reference high" });
  }
  const [created] = await db.insert(parameters).values({
    ...body,
    referenceLow: body.referenceLow == null ? null : body.referenceLow.toString(),
    referenceHigh: body.referenceHigh == null ? null : body.referenceHigh.toString(),
    investigationId: String(req.params.id),
    active: body.active ?? true,
  }).returning();
  res.status(201).json(created);
}));

api.patch("/parameters/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    code: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    unit: z.string().nullable().optional(),
    referenceRange: z.string().nullable().optional(),
    referenceLow: z.union([z.null(), z.coerce.number()]).optional(),
    referenceHigh: z.union([z.null(), z.coerce.number()]).optional(),
    dataType: z.enum(["text", "number", "boolean"]).optional(),
    decimalPlaces: z.number().int().nonnegative().optional(),
    sortOrder: z.number().int().nonnegative().optional(),
    active: z.boolean().optional(),
  }).parse(req.body);
  const existing = await db.query.parameters.findFirst({ where: eq(parameters.id, String(req.params.id)) });
  if (!existing) return res.status(404).json({ error: "Parameter not found" });
  const effectiveLow = body.referenceLow === undefined ? existing.referenceLow : body.referenceLow?.toString() ?? null;
  const effectiveHigh = body.referenceHigh === undefined ? existing.referenceHigh : body.referenceHigh?.toString() ?? null;
  if (effectiveLow != null && effectiveHigh != null && Number(effectiveLow) > Number(effectiveHigh)) {
    return res.status(400).json({ error: "Reference low cannot exceed reference high" });
  }
  const values = {
    ...body,
    referenceLow: body.referenceLow === undefined ? undefined : body.referenceLow?.toString() ?? null,
    referenceHigh: body.referenceHigh === undefined ? undefined : body.referenceHigh?.toString() ?? null,
  };
  const [updated] = await db.update(parameters).set(values).where(eq(parameters.id, String(req.params.id))).returning();
  if (!updated) return res.status(404).json({ error: "Parameter not found" });
  res.json(updated);
}));

api.get("/parameters/:id/reference-ranges", asyncRoute(async (req, res) => {
  res.json(await db.select().from(parameterReferenceRanges)
    .where(eq(parameterReferenceRanges.parameterId, String(req.params.id)))
    .orderBy(asc(parameterReferenceRanges.sortOrder)));
}));

api.post("/parameters/:id/reference-ranges", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    gender: z.enum(["all", "male", "female", "other"]).default("all"),
    ageMin: z.coerce.number().int().nonnegative().default(0),
    ageMax: z.coerce.number().int().nonnegative().nullable().optional(),
    referenceLow: z.union([z.null(), z.coerce.number()]).optional(),
    referenceHigh: z.union([z.null(), z.coerce.number()]).optional(),
    referenceRange: z.string().nullable().optional(),
    sortOrder: z.coerce.number().int().nonnegative().default(0),
  }).parse(req.body);
  if (body.ageMax !== null && body.ageMax !== undefined && body.ageMax < body.ageMin) {
    return res.status(400).json({ error: "Maximum age must be greater than or equal to minimum age" });
  }
  if (body.referenceLow !== null && body.referenceHigh !== null &&
      body.referenceLow !== undefined && body.referenceHigh !== undefined &&
      body.referenceLow > body.referenceHigh) {
    return res.status(400).json({ error: "Reference low value cannot exceed reference high value" });
  }
  const parameterId = String(req.params.id);
  const existingRanges = await db.select().from(parameterReferenceRanges)
    .where(eq(parameterReferenceRanges.parameterId, parameterId));
  const exactMatch = existingRanges.find((range) =>
    range.gender === body.gender &&
    range.ageMin === body.ageMin &&
    range.ageMax === (body.ageMax ?? null) &&
    range.referenceRange === (body.referenceRange ?? null) &&
    (range.referenceLow == null ? null : Number(range.referenceLow)) === (body.referenceLow ?? null) &&
    (range.referenceHigh == null ? null : Number(range.referenceHigh)) === (body.referenceHigh ?? null) &&
    range.sortOrder === body.sortOrder
  );
  if (exactMatch) return res.status(200).json(exactMatch);
  const transactionResult = await db.transaction(async (tx): Promise<"overlap" | Array<typeof parameterReferenceRanges.$inferSelect>> => {
    await tx.execute(sql`select "id" from "parameters" where "id" = ${parameterId} for update`);
    const ranges = await tx.select().from(parameterReferenceRanges)
      .where(eq(parameterReferenceRanges.parameterId, parameterId));
    const ageOverlaps = (leftMin: number, leftMax: number | null, rightMin: number, rightMax: number | null) =>
      leftMin <= (rightMax ?? Infinity) && rightMin <= (leftMax ?? Infinity);
    const genderOverlaps = (left: string, right: string) => left === "all" || right === "all" || left === right;
    const ambiguous = ranges.find((range) =>
      range.sortOrder === body.sortOrder &&
      genderOverlaps(range.gender, body.gender) &&
      ageOverlaps(range.ageMin, range.ageMax, body.ageMin, body.ageMax ?? null)
    );
    if (ambiguous) return "overlap";
    return tx.insert(parameterReferenceRanges).values({
      parameterId,
      gender: body.gender,
      ageMin: body.ageMin,
      ageMax: body.ageMax,
      referenceLow: body.referenceLow?.toString(),
      referenceHigh: body.referenceHigh?.toString(),
      referenceRange: body.referenceRange,
      sortOrder: body.sortOrder,
    }).returning();
  });
  if (transactionResult === "overlap") {
    return res.status(409).json({ error: "Overlapping reference profile has the same priority" });
  }
  const [created] = transactionResult;
  res.status(201).json(created);
}));

api.patch("/parameter-reference-ranges/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    gender: z.enum(["all", "male", "female", "other"]).optional(),
    ageMin: z.coerce.number().int().nonnegative().optional(),
    ageMax: z.coerce.number().int().nonnegative().nullable().optional(),
    referenceLow: z.union([z.null(), z.coerce.number()]).optional(),
    referenceHigh: z.union([z.null(), z.coerce.number()]).optional(),
    referenceRange: z.string().nullable().optional(),
    sortOrder: z.coerce.number().int().nonnegative().optional(),
  }).parse(req.body);
  const values = {
    ...body,
    referenceLow: body.referenceLow === undefined ? undefined : body.referenceLow?.toString() ?? null,
    referenceHigh: body.referenceHigh === undefined ? undefined : body.referenceHigh?.toString() ?? null,
  };
  const transactionResult = await db.transaction(async (tx): Promise<"not-found" | "invalid-age" | "invalid-bounds" | "overlap" | Array<typeof parameterReferenceRanges.$inferSelect>> => {
    await tx.execute(sql`select "id" from "parameter_reference_ranges" where "id" = ${String(req.params.id)} for update`);
    const existing = await tx.query.parameterReferenceRanges.findFirst({
      where: eq(parameterReferenceRanges.id, String(req.params.id)),
    });
    if (!existing) return "not-found";
    const effective = {
      gender: body.gender ?? existing.gender,
      ageMin: body.ageMin ?? existing.ageMin,
      ageMax: body.ageMax === undefined ? existing.ageMax : body.ageMax,
      referenceLow: body.referenceLow === undefined ? existing.referenceLow : body.referenceLow,
      referenceHigh: body.referenceHigh === undefined ? existing.referenceHigh : body.referenceHigh,
      sortOrder: body.sortOrder ?? existing.sortOrder,
    };
    if (effective.ageMax !== null && effective.ageMax < effective.ageMin) {
      return "invalid-age";
    }
    if (effective.referenceLow != null && effective.referenceHigh != null &&
        Number(effective.referenceLow) > Number(effective.referenceHigh)) {
      return "invalid-bounds";
    }
    await tx.execute(sql`select "id" from "parameters" where "id" = ${existing.parameterId} for update`);
    const ranges = await tx.select().from(parameterReferenceRanges)
      .where(eq(parameterReferenceRanges.parameterId, existing.parameterId));
    const ageOverlaps = (leftMin: number, leftMax: number | null, rightMin: number, rightMax: number | null) =>
      leftMin <= (rightMax ?? Infinity) && rightMin <= (leftMax ?? Infinity);
    const genderOverlaps = (left: string, right: string) => left === "all" || right === "all" || left === right;
    const ambiguous = ranges.find((range) =>
      range.id !== existing.id &&
      range.sortOrder === effective.sortOrder &&
      genderOverlaps(range.gender, effective.gender) &&
      ageOverlaps(range.ageMin, range.ageMax, effective.ageMin, effective.ageMax)
    );
    if (ambiguous) return "overlap";
    return tx.update(parameterReferenceRanges).set(values)
      .where(eq(parameterReferenceRanges.id, String(req.params.id))).returning();
  });
  if (transactionResult === "overlap") {
    return res.status(409).json({ error: "Overlapping reference profile has the same priority" });
  }
  const [updated] = transactionResult;
  if (!updated) return res.status(404).json({ error: "Reference range not found" });
  res.json(updated);
}));

api.delete("/parameter-reference-ranges/:id", requireRole("admin"), asyncRoute(async (req, res) => {
  const [deleted] = await db.delete(parameterReferenceRanges)
    .where(eq(parameterReferenceRanges.id, String(req.params.id))).returning();
  if (!deleted) return res.status(404).json({ error: "Reference range not found" });
  res.status(204).send();
}));

api.get("/patients", asyncRoute(async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
  const branchId = typeof req.query.branchId === "string" ? req.query.branchId : "";
  const scopedBranchIds = await getScopedBranchIds(req);
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20) || 20));
  const offset = (page - 1) * pageSize;
  const searchWhere = search
    ? or(
        ilike(sql<string>`concat(${patients.firstName}, ' ', ${patients.lastName})`, `%${search}%`),
        ilike(patients.firstName, `%${search}%`),
        ilike(patients.lastName, `%${search}%`),
        ilike(patients.patientNumber, `%${search}%`),
        ilike(patients.nhisNumber, `%${search}%`),
        ilike(patients.phone, `%${search}%`),
      )
    : undefined;
  if (branchId) ensureBranchAccess(scopedBranchIds, branchId);
  const scopeWhere = scopedBranchIds ? inArray(patients.branchId, scopedBranchIds) : undefined;
  const branchWhere = branchId ? eq(patients.branchId, branchId) : undefined;
  const where = and(scopeWhere, branchWhere, searchWhere);
  const [rows, countRows] = await Promise.all([
    db.select().from(patients).where(where).orderBy(desc(patients.createdAt)).limit(pageSize).offset(offset),
    db.select({ count: sql<number>`count(*)::int` }).from(patients).where(where),
  ]);
  if (req.query.page || req.query.pageSize || req.query.search) {
    res.json({ data: rows, page, pageSize, total: Number(countRows[0]?.count || 0) });
  } else {
    res.json(rows);
  }
}));

api.post("/patients", requireRole("admin", "frontdesk"), asyncRoute(async (req, res) => {
  const body = z.object({
    branchId: z.uuid(),
    facilityId: z.uuid(),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    dateOfBirth: z.iso.datetime().optional(),
    gender: z.string().optional(),
    phone: z.string().optional(),
    email: z.email().optional(),
    address: z.string().optional(),
    nhisNumber: z.string().optional(),
    nhisStatus: z.string().optional(),
    isInsured: z.boolean().optional(),
  }).parse(req.body);
  const scopedBranchIds = await getScopedBranchIds(req);
  ensureBranchAccess(scopedBranchIds, body.branchId);
  if (body.isInsured) {
    if (!body.nhisNumber?.trim()) return res.status(400).json({ error: "NHIS number is required for insured patients" });
    if (!body.nhisStatus?.trim()) return res.status(400).json({ error: "NHIS status is required for insured patients" });
  }
  const [created] = await db.insert(patients).values({
    ...body,
    patientNumber: prefixNumber("PAT"),
    dateOfBirth: body.dateOfBirth ? new Date(body.dateOfBirth) : null,
  }).returning();
  res.status(201).json(created);
}));

api.patch("/patients/:id", requireRole("admin", "frontdesk"), asyncRoute(async (req, res) => {
  const body = z.object({
    branchId: z.uuid(),
    facilityId: z.uuid(),
    firstName: z.string().trim().min(1),
    lastName: z.string().trim().min(1),
    dateOfBirth: z.string().trim().optional(),
    gender: z.string().trim().optional(),
    phone: z.string().trim().optional(),
    email: z.string().trim().optional(),
    address: z.string().trim().optional(),
    nhisNumber: z.string().trim().optional(),
    nhisStatus: z.string().trim().optional(),
    isInsured: z.boolean(),
  }).parse(req.body);
  const scopedBranchIds = await getScopedBranchIds(req);
  ensureBranchAccess(scopedBranchIds, body.branchId);
  const existingPatient = await db.query.patients.findFirst({ where: eq(patients.id, String(req.params.id)) });
  if (!existingPatient) return res.status(404).json({ error: "Patient not found" });
  if (existingPatient.branchId) ensureBranchAccess(scopedBranchIds, existingPatient.branchId);

  if (body.isInsured) {
    if (!body.nhisNumber) return res.status(400).json({ error: "NHIS number is required for insured patients" });
    if (!body.nhisStatus) return res.status(400).json({ error: "NHIS status is required for insured patients" });
  }

  const [updated] = await db.update(patients).set({
    branchId: body.branchId,
    facilityId: body.facilityId,
    firstName: body.firstName,
    lastName: body.lastName,
    dateOfBirth: body.dateOfBirth ? new Date(body.dateOfBirth) : null,
    gender: body.gender || null,
    phone: body.phone || null,
    email: body.email || null,
    address: body.address || null,
    nhisNumber: body.isInsured ? body.nhisNumber || null : null,
    nhisStatus: body.isInsured ? body.nhisStatus || null : null,
    isInsured: body.isInsured,
    updatedAt: new Date(),
  }).where(eq(patients.id, String(req.params.id))).returning();
  if (!updated) return res.status(404).json({ error: "Patient not found" });
  res.json(updated);
}));

api.post("/patients/register-request", requireRole("admin", "frontdesk"), asyncRoute(async (req, res) => {
  const body = z.object({
    branchId: z.uuid(),
    facilityId: z.uuid(),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    dateOfBirth: z.string().optional(),
    gender: z.string().optional(),
    phone: z.string().optional(),
    email: z.email().optional(),
    address: z.string().optional(),
    nhisNumber: z.string().optional(),
    nhisStatus: z.string().optional(),
    isInsured: z.boolean(),
    claimCheckCode: z.string().trim().max(100).optional(),
    clinicianId: z.uuid(),
    notes: z.string().optional(),
    investigationIds: z.array(z.uuid()).min(1),
  }).parse(req.body);
  const scopedBranchIds = await getScopedBranchIds(req);
  ensureBranchAccess(scopedBranchIds, body.branchId);
  const clinician = await db.query.clinicians.findFirst({
    where: and(eq(clinicians.id, body.clinicianId), eq(clinicians.active, true)),
  });
  if (!clinician) return res.status(400).json({ error: "A valid active clinician is required" });
  if (body.isInsured) {
    if (!body.nhisNumber?.trim()) return res.status(400).json({ error: "NHIS number is required for insured patients" });
    if (!body.nhisStatus?.trim()) return res.status(400).json({ error: "NHIS status is required for insured patients" });
    if (!body.claimCheckCode?.trim()) return res.status(400).json({ error: "Claims Check Code (CCC) is required for insured patients" });
  }

  const uniqueInvestigationIds = [...new Set(body.investigationIds)];
  const selected = await db.select().from(investigations).where(sql`${investigations.id} in ${uniqueInvestigationIds}`);
  if (selected.length !== uniqueInvestigationIds.length) {
    return res.status(400).json({ error: "One or more investigations are invalid" });
  }
  const inactive = selected.find((item) => !item.active);
  if (inactive) {
    return res.status(400).json({ error: "One or more investigations are inactive" });
  }
  const total = selected.reduce((sum, item) => sum + investigationCharge(item), 0);
  const result = await db.transaction(async (tx) => {
    const [patient] = await tx.insert(patients).values({
      branchId: body.branchId,
      facilityId: body.facilityId,
      patientNumber: prefixNumber("PAT"),
      firstName: body.firstName,
      lastName: body.lastName,
      dateOfBirth: body.dateOfBirth ? new Date(body.dateOfBirth) : null,
      gender: body.gender,
      phone: body.phone,
      email: body.email,
      address: body.address,
      nhisNumber: body.nhisNumber,
      nhisStatus: body.nhisStatus,
      isInsured: body.isInsured,
    }).returning();

    const [order] = await tx.insert(labOrders).values({
      orderNumber: prefixNumber("LAB"),
      claimId: prefixNumber("CLA"),
      claimCheckCode: body.claimCheckCode?.trim() || null,
      isInsured: body.isInsured,
      branchId: body.branchId,
      patientId: patient.id,
      facilityId: body.facilityId,
      createdBy: req.appUser!.id,
      clinicianId: clinician.id,
      clinicianName: clinician.name,
      notes: body.notes,
      totalAmount: total.toFixed(2),
    }).returning();

    await tx.insert(orderItems).values(selected.map((item) => ({
      orderId: order.id,
      investigationId: item.id,
      quantity: 1,
      unitPrice: investigationCharge(item).toFixed(2),
      lineTotal: investigationCharge(item).toFixed(2),
    })));

    return { patient, order };
  });

  res.status(201).json({
    ...result,
    totalAmount: total.toFixed(2),
  });
}));

api.post("/orders", requireRole("admin", "frontdesk"), asyncRoute(async (req, res) => {
  const body = z.object({
    branchId: z.uuid(),
    facilityId: z.uuid(),
    patientId: z.uuid(),
    clinicianId: z.uuid(),
    notes: z.string().optional(),
    isInsured: z.boolean().optional(),
    nhisNumber: z.string().optional(),
    nhisStatus: z.string().optional(),
    claimCheckCode: z.string().trim().max(100).optional(),
    investigationIds: z.array(z.uuid()).min(1),
  }).parse(req.body);
  const scopedBranchIds = await getScopedBranchIds(req);
  ensureBranchAccess(scopedBranchIds, body.branchId);
  const clinician = await db.query.clinicians.findFirst({
    where: and(eq(clinicians.id, body.clinicianId), eq(clinicians.active, true)),
  });
  if (!clinician) return res.status(400).json({ error: "A valid active clinician is required" });
  const selected = await db.select().from(investigations).where(sql`${investigations.id} in ${body.investigationIds}`);
  if (selected.length !== body.investigationIds.length) {
    return res.status(400).json({ error: "One or more investigations are invalid" });
  }
  const inactive = selected.find((item) => !item.active);
  if (inactive) return res.status(400).json({ error: "One or more investigations are inactive" });

  const patient = await db.query.patients.findFirst({ where: eq(patients.id, body.patientId) });
  if (!patient) return res.status(404).json({ error: "Patient not found" });
  if (patient.branchId && patient.branchId !== body.branchId) {
    return res.status(400).json({ error: "Selected patient belongs to a different branch" });
  }
  const effectiveNhisNumber = body.nhisNumber !== undefined
    ? body.nhisNumber.trim() || null
    : patient.nhisNumber;
  const effectiveNhisStatus = body.nhisStatus !== undefined
    ? body.nhisStatus.trim() || null
    : patient.nhisStatus;
  const effectiveIsInsured = body.isInsured ?? patient.isInsured;
  if (effectiveIsInsured) {
    if (!effectiveNhisNumber) return res.status(400).json({ error: "NHIS number is required for insured patients" });
    if (!effectiveNhisStatus) return res.status(400).json({ error: "NHIS status is required for insured patients" });
    if (!body.claimCheckCode?.trim()) return res.status(400).json({ error: "Claims Check Code (CCC) is required for insured patients" });
  }
  const total = selected.reduce((sum, item) => sum + investigationCharge(item), 0);
  const order = await db.transaction(async (tx) => {
    const [lockedPatient] = await tx.select().from(patients)
      .where(eq(patients.id, patient.id))
      .for("update");
    if (!lockedPatient) {
      throw Object.assign(new Error("Patient not found"), { statusCode: 404 });
    }
    if (lockedPatient.branchId && lockedPatient.branchId !== body.branchId) {
      throw Object.assign(new Error("Selected patient belongs to a different branch"), { statusCode: 409 });
    }
    if (!lockedPatient.branchId) {
      const branchAssignment = await tx.update(patients)
        .set({ branchId: body.branchId })
        .where(and(eq(patients.id, patient.id), isNull(patients.branchId)))
        .returning({ id: patients.id });
      if (branchAssignment.length === 0) {
        const latestPatient = await tx.query.patients.findFirst({ where: eq(patients.id, patient.id) });
        if (latestPatient?.branchId && latestPatient.branchId !== body.branchId) {
          throw Object.assign(new Error("Selected patient belongs to a different branch"), { statusCode: 409 });
        }
      }
    }
    if (body.isInsured !== undefined) {
      await tx.update(patients).set({
        isInsured: body.isInsured,
        nhisNumber: effectiveNhisNumber,
        nhisStatus: effectiveNhisStatus,
      }).where(eq(patients.id, patient.id));
    } else if (body.nhisNumber !== undefined || body.nhisStatus !== undefined) {
      await tx.update(patients).set({
        nhisNumber: effectiveNhisNumber,
        nhisStatus: effectiveNhisStatus,
      }).where(eq(patients.id, patient.id));
    }
    const [createdOrder] = await tx.insert(labOrders).values({
      orderNumber: prefixNumber("LAB"),
      claimId: prefixNumber("CLA"),
      claimCheckCode: body.claimCheckCode?.trim() || null,
      isInsured: effectiveIsInsured,
      branchId: body.branchId,
      patientId: body.patientId,
      facilityId: body.facilityId,
      createdBy: req.appUser!.id,
      clinicianId: clinician.id,
      clinicianName: clinician.name,
      notes: body.notes,
      totalAmount: total.toFixed(2),
    }).returning();
    await tx.insert(orderItems).values(selected.map((item) => ({
      orderId: createdOrder.id,
      investigationId: item.id,
      quantity: 1,
      unitPrice: investigationCharge(item).toFixed(2),
      lineTotal: investigationCharge(item).toFixed(2),
    })));
    return createdOrder;
  });
  res.status(201).json(order);
}));

api.get("/orders", asyncRoute(async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const branchId = typeof req.query.branchId === "string" ? req.query.branchId : "";
  const scopedBranchIds = await getScopedBranchIds(req);
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20) || 20));
  const offset = (page - 1) * pageSize;
  const statusValues = ["draft", "awaiting_payment", "paid", "processing", "completed", "cancelled"] as const;
  const statusFilter = status && statusValues.includes(status as typeof statusValues[number])
    ? status as typeof statusValues[number]
    : undefined;
  const statusWhere = statusFilter ? eq(labOrders.status, statusFilter) : undefined;
  let matchingPatientIds: string[] = [];
  if (search) {
    const matchingPatients = await db.select({ id: patients.id }).from(patients).where(or(
      ilike(patients.firstName, `%${search}%`),
      ilike(patients.lastName, `%${search}%`),
      ilike(sql<string>`concat(${patients.firstName}, ' ', ${patients.lastName})`, `%${search}%`),
      ilike(patients.patientNumber, `%${search}%`),
      ilike(patients.nhisNumber, `%${search}%`),
    ));
    matchingPatientIds = matchingPatients.map((patient) => patient.id);
  }
  const searchWhere = search
    ? or(
        ilike(labOrders.orderNumber, `%${search}%`),
        ilike(labOrders.clinicianName, `%${search}%`),
        matchingPatientIds.length ? sql`${labOrders.patientId} in ${matchingPatientIds}` : undefined,
      )
    : undefined;
  if (branchId) ensureBranchAccess(scopedBranchIds, branchId);
  const scopeWhere = scopedBranchIds ? inArray(labOrders.branchId, scopedBranchIds) : undefined;
  const branchWhere = branchId ? eq(labOrders.branchId, branchId) : undefined;
  const where = and(scopeWhere, branchWhere, statusWhere, searchWhere);
  const [allRows, countRows] = await Promise.all([
    db.select().from(labOrders)
      .where(where)
      .orderBy(desc(labOrders.createdAt))
      .limit(pageSize)
      .offset(offset),
    db.select({ count: sql<number>`count(*)::int` }).from(labOrders)
      .where(where),
  ]);
  const rows = allRows;
  const patientIds = [...new Set(rows.map((row) => row.patientId))];
  const patientRows = patientIds.length
    ? await db.select().from(patients).where(sql`${patients.id} in ${patientIds}`)
    : [];
  const patientsById = new Map(patientRows.map((patient) => [patient.id, patient]));
  res.json({
    data: rows.map((row) => ({
      ...row,
      clinicianId: row.clinicianId ?? null,
      patient: patientsById.get(row.patientId) || null,
    })),
    page,
    pageSize,
    total: Number(countRows[0]?.count || 0),
  });
}));

api.get("/orders/:id", asyncRoute(async (req, res) => {
  const order = await db.query.labOrders.findFirst({ where: eq(labOrders.id, String(req.params.id)) });
  if (!order) return res.status(404).json({ error: "Order not found" });
  const scopedBranchIds = await getScopedBranchIds(req);
  if (!order.branchId && scopedBranchIds) throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
  if (order.branchId) ensureBranchAccess(scopedBranchIds, order.branchId);
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const patient = await db.query.patients.findFirst({ where: eq(patients.id, order.patientId) });
  const detailedItems = await Promise.all(items.map(async (item) => {
    const investigation = await db.query.investigations.findFirst({
      where: eq(investigations.id, item.investigationId),
    });
    const itemParameters = investigation
      ? await db.select().from(parameters)
          .where(eq(parameters.investigationId, investigation.id))
          .orderBy(asc(parameters.sortOrder), asc(parameters.name))
      : [];
    const parameterIds = itemParameters.map((parameter) => parameter.id);
    const rangeRows = parameterIds.length
      ? await db.select().from(parameterReferenceRanges)
          .where(sql`${parameterReferenceRanges.parameterId} in ${parameterIds}`)
          .orderBy(asc(parameterReferenceRanges.sortOrder), asc(parameterReferenceRanges.id))
      : [];
    const patientGender = patient?.gender?.toLowerCase();
    const age = patient?.dateOfBirth ? calendarAge(patient.dateOfBirth, new Date()) : null;
    const parametersWithEffectiveBounds = itemParameters.map((parameter) => {
      const ageMatchesProfile = (range: typeof parameterReferenceRanges.$inferSelect) => {
        const ageMatches = age === null
          ? range.ageMin === 0 && range.ageMax === null
          : age >= range.ageMin && (range.ageMax === null || age <= range.ageMax);
        return ageMatches;
      };
      const parameterRanges = rangeRows.filter((range) => range.parameterId === parameter.id);
      const matchedRange =
        (patientGender
          ? parameterRanges.find((range) =>
              range.gender === patientGender && ageMatchesProfile(range))
          : undefined) ||
        parameterRanges.find((range) =>
          range.gender === "all" && ageMatchesProfile(range));
      return {
        ...parameter,
        effectiveReferenceLow: matchedRange
          ? matchedRange.referenceLow
          : parameter.referenceLow,
        effectiveReferenceHigh: matchedRange
          ? matchedRange.referenceHigh
          : parameter.referenceHigh,
        effectiveReferenceRange: matchedRange
          ? matchedRange.referenceRange
          : parameter.referenceRange,
        hasPatientMatchedRange: matchedRange != null,
      };
    });
    const results = await db.select().from(resultEntries)
      .where(eq(resultEntries.orderItemId, item.id));
    return { ...item, investigation, parameters: parametersWithEffectiveBounds, results };
  }));
  res.json({ ...order, patient, items: detailedItems });
}));

api.get("/payments/paystack/config", requireRole("admin", "account", "frontdesk"), asyncRoute(async (_req, res) => {
  res.json({
    publicKey: PAYSTACK_BUSINESS_PUBLIC_KEY,
  });
}));

api.post("/orders/:id/payments", requireRole("admin", "account", "frontdesk"), asyncRoute(async (req, res) => {
  const body = z.object({
    amount: z.coerce.number().min(0),
    discountAmount: z.coerce.number().min(0).optional().default(0),
    method: z.enum(["cash", "card", "mobile_money", "bank", "insurance"]),
    reference: z.string().optional(),
  }).parse(req.body);
  const scopedBranchIds = await getScopedBranchIds(req);
  const order = await db.query.labOrders.findFirst({ where: eq(labOrders.id, String(req.params.id)) });
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (!order.branchId && scopedBranchIds) throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
  if (order.branchId) ensureBranchAccess(scopedBranchIds, order.branchId);
  const requestedPaymentMinor = toMinorUnits(body.amount);
  const requestedDiscountMinor = toMinorUnits(body.discountAmount);
  if (requestedPaymentMinor < 0 || requestedDiscountMinor < 0) {
    return res.status(400).json({ error: "Enter valid monetary values" });
  }
  if (requestedPaymentMinor <= 0 && requestedDiscountMinor <= 0) {
    return res.status(400).json({ error: "Enter a payment amount or discount amount" });
  }

  if (body.method === "mobile_money") {
    if (requestedPaymentMinor <= 0) return res.status(400).json({ error: "Paystack payment amount must be greater than zero" });
    if (!body.reference) return res.status(400).json({ error: "Paystack payment reference is required" });
    if (!PAYSTACK_BUSINESS_SECRET_KEY) return res.status(500).json({ error: "Paystack is not configured" });
    const verifyResponse = await fetchWithTimeout(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(body.reference)}`,
      { headers: { Authorization: `Bearer ${PAYSTACK_BUSINESS_SECRET_KEY}` } },
      PAYSTACK_BUSINESS_VERIFY_TIMEOUT_MS,
    );
    const verifyBody = await verifyResponse.json().catch(() => null) as {
      status?: boolean;
      data?: {
        status?: string;
        amount?: number;
        currency?: string;
        metadata?: { orderId?: string } | null;
      };
    } | null;
    const verifiedAmountMinor = Number(verifyBody?.data?.amount || 0);
    const requestedAmountMinor = requestedPaymentMinor;
    if (!verifyResponse.ok || !verifyBody?.status || verifyBody.data?.status !== "success") {
      return res.status(400).json({ error: "Paystack payment could not be verified" });
    }
    if (verifyBody.data?.metadata?.orderId !== order.id) {
      return res.status(400).json({ error: "Verified Paystack payment does not belong to this order" });
    }
    const profile = (await db.select().from(laboratoryProfiles).limit(1))[0];
    const expectedCurrency = (profile?.currency || "GHS").toUpperCase();
    if (!verifyBody.data?.currency ||
        verifyBody.data.currency.toUpperCase() !== expectedCurrency) {
      return res.status(400).json({ error: "Verified Paystack currency does not match the order currency" });
    }
    if (verifiedAmountMinor !== requestedAmountMinor) {
      return res.status(400).json({ error: "Verified Paystack amount does not match the payment" });
    }
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [lockedOrder] = await tx.select().from(labOrders)
        .where(eq(labOrders.id, order.id))
        .for("update");
      if (!lockedOrder) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
      if (!lockedOrder.branchId && scopedBranchIds) {
        throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
      }
      if (lockedOrder.branchId) {
        ensureBranchAccess(scopedBranchIds, lockedOrder.branchId);
      }

      const paidMinor = toMinorUnits(lockedOrder.paidAmount);
      const totalMinor = toMinorUnits(lockedOrder.totalAmount);
      const paymentMinor = requestedPaymentMinor;
      const discountMinor = requestedDiscountMinor;
      if (paymentMinor <= 0 && discountMinor <= 0) {
        throw Object.assign(new Error("Enter a payment amount or discount amount"), { statusCode: 400 });
      }
      if (paidMinor + paymentMinor + discountMinor > totalMinor) {
        throw Object.assign(new Error("Payment and discount exceed outstanding balance"), { statusCode: 400 });
      }
      const newPaidMinor = paidMinor + paymentMinor;
      const newTotalMinor = totalMinor - discountMinor;
      const receivedAt = new Date();
      const [payment] = await tx.insert(payments).values({
        receiptNumber: prefixNumber("RCP"),
        orderId: lockedOrder.id,
        amount: (paymentMinor / 100).toFixed(2),
        discountAmount: (discountMinor / 100).toFixed(2),
        method: body.method,
        reference: body.reference,
        receivedBy: req.appUser!.id,
        receivedAt,
      }).returning();
      await tx.update(labOrders).set({
        totalAmount: (newTotalMinor / 100).toFixed(2),
        paidAmount: (newPaidMinor / 100).toFixed(2),
        paymentStatus: newPaidMinor >= newTotalMinor ? "paid" : "partial",
        status: newPaidMinor >= newTotalMinor ? "processing" : "awaiting_payment",
      }).where(eq(labOrders.id, lockedOrder.id));
      return payment;
    });
    res.status(201).json(result);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error &&
        (error as { code?: string }).code === "23505") {
      return res.status(409).json({ error: "This payment reference has already been received" });
    }
    if (error && typeof error === "object" && "cause" in error) {
      const cause = (error as { cause?: { code?: string } }).cause;
      if (cause?.code === "23505") return res.status(409).json({ error: "This payment reference has already been received" });
    }
    if (error && typeof error === "object" && "statusCode" in error) {
      const statusError = error as { statusCode: number; message: string };
      return res.status(statusError.statusCode).json({ error: statusError.message });
    }
    throw error;
  }
}));

api.get("/payments/:id/receipt", asyncRoute(async (req, res) => {
  const scopedBranchIds = await getScopedBranchIds(req);
  let receiptData: {
    payment: typeof payments.$inferSelect;
    order: typeof labOrders.$inferSelect;
    branch: typeof branches.$inferSelect | undefined;
    patient: typeof patients.$inferSelect | undefined;
    profile: typeof laboratoryProfiles.$inferSelect | undefined;
    receiver: typeof users.$inferSelect | undefined;
    orderPayments: Array<typeof payments.$inferSelect>;
  };
  try {
    receiptData = await db.transaction(async (tx) => {
      await tx.execute(sql`set transaction isolation level repeatable read`);
      const payment = await tx.query.payments.findFirst({ where: eq(payments.id, String(req.params.id)) });
      if (!payment) throw Object.assign(new Error("Payment not found"), { statusCode: 404 });
      const order = await tx.query.labOrders.findFirst({ where: eq(labOrders.id, payment.orderId) });
      if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
      if (!order.branchId && scopedBranchIds) throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
      if (order.branchId) ensureBranchAccess(scopedBranchIds, order.branchId);
      const branch = order.branchId
        ? await tx.query.branches.findFirst({ where: eq(branches.id, order.branchId) })
        : undefined;
      const patient = await tx.query.patients.findFirst({ where: eq(patients.id, order.patientId) });
      const profile = (await tx.select().from(laboratoryProfiles).limit(1))[0];
      const receiver = await tx.query.users.findFirst({ where: eq(users.id, payment.receivedBy) });
      const orderPayments = await tx.select().from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(asc(payments.receivedAt), asc(payments.id));
      return { payment, order, branch, patient, profile, receiver, orderPayments };
    });
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) {
      const statusError = error as { statusCode: number; message: string };
      return res.status(statusError.statusCode).json({ error: statusError.message });
    }
    throw error;
  }
  const { payment, order, branch, patient, profile, receiver, orderPayments } = receiptData;

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${payment.receiptNumber}.pdf"`);
  const pdf = new PDFDocument({ size: [226.77, 600], margin: 18 });
  pdf.pipe(res);
  if (profile?.logoUrl) {
    try {
      const logo = await readLimitedImage(profile.logoUrl);
      pdf.image(logo, (pdf.page.width - 44) / 2, pdf.y, {
        fit: [44, 44],
        align: "center",
        valign: "center",
      });
      pdf.moveDown(2);
    } catch {
      // Receipt printing should continue when a remote logo is unavailable.
    }
  }
  pdf.fontSize(14).text(profile?.name || "Laboratory", { align: "center" });
  if (profile?.address) pdf.fontSize(8).text(profile.address, { align: "center" });
  if (profile?.phone) pdf.fontSize(8).text(profile.phone, { align: "center" });
  if (profile?.email) pdf.fontSize(8).text(profile.email, { align: "center" });
  if (profile?.slogan) pdf.fontSize(9).text(profile.slogan, { align: "center", oblique: true });
  pdf.moveDown();
  pdf.fontSize(11).text("OFFICIAL PAYMENT RECEIPT", { align: "center", underline: true });
  pdf.moveDown();
  pdf.fontSize(9);
  pdf.text(`Receipt: ${payment.receiptNumber}`);
  pdf.text(`Order: ${order.orderNumber}`);
  pdf.text(`Branch: ${branch?.name || "Unassigned"}`);
  pdf.text(`Patient: ${patient?.firstName || ""} ${patient?.lastName || ""}`);
  pdf.text(`Patient ID: ${patient?.patientNumber || ""}`);
  pdf.text(`Date: ${payment.receivedAt.toLocaleString()}`);
  pdf.moveDown();
  pdf.text(`Amount paid: GH${String.fromCharCode(162)} ${numberValue(payment.amount).toFixed(2)}`, { continued: false });
  if (numberValue(payment.discountAmount) > 0) {
    pdf.text(`Discount applied: GH${String.fromCharCode(162)} ${numberValue(payment.discountAmount).toFixed(2)}`);
  }
  pdf.text(`Payment mode: ${payment.method.replace("_", " ").toUpperCase()}`);
  if (payment.reference) pdf.text(`Reference: ${payment.reference}`);
  const totalMinorNow = toMinorUnits(order.totalAmount);
  let receivedThroughReceiptMinor = 0;
  let discountAfterReceiptMinor = 0;
  let reachedReceipt = false;
  for (const orderPayment of orderPayments) {
    const amountMinor = toMinorUnits(orderPayment.amount);
    const discountMinor = toMinorUnits(orderPayment.discountAmount);
    if (!reachedReceipt) {
      receivedThroughReceiptMinor += amountMinor;
    } else {
      discountAfterReceiptMinor += discountMinor;
    }
    if (orderPayment.id === payment.id) {
      reachedReceipt = true;
    }
  }
  const totalMinorAtReceipt = totalMinorNow + discountAfterReceiptMinor;
  pdf.text(`Outstanding: GH${String.fromCharCode(162)} ${(Math.max(0, totalMinorAtReceipt - receivedThroughReceiptMinor) / 100).toFixed(2)}`);
  pdf.moveDown();
  pdf.text(`Received by: ${receiver?.name || "Authorized user"}`);
  pdf.moveDown();
  pdf.fontSize(8).text("Thank you", { align: "center" });
  pdf.end();
}));

api.patch("/orders/:orderId/items/:itemId/status", requireRole("admin", "technician"), asyncRoute(async (req, res) => {
  const body = z.object({
    sampleStatus: z.enum(["not_collected", "collected", "rejected", "received"]),
  }).parse(req.body);
  const timestamp = body.sampleStatus === "collected" ? { collectedAt: new Date() }
    : body.sampleStatus === "received" ? { receivedAt: new Date() } : {};
  const orderId = String(req.params.orderId);
  const itemId = String(req.params.itemId);
  const scopedBranchIds = await getScopedBranchIds(req);
  const order = await db.query.labOrders.findFirst({ where: eq(labOrders.id, orderId) });
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (!order.branchId && scopedBranchIds) throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
  if (order.branchId) ensureBranchAccess(scopedBranchIds, order.branchId);
  const [updated] = await db.update(orderItems).set({ sampleStatus: body.sampleStatus, ...timestamp })
    .where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId))).returning();
  if (!updated) return res.status(404).json({ error: "Order item not found" });
  res.json(updated);
}));

api.post("/orders/:orderId/items/:itemId/results", requireRole("admin", "technician"), asyncRoute(async (req, res) => {
  const body = z.object({
    investigationComment: z.string().optional(),
    results: z.array(z.object({
      parameterId: z.uuid(),
      value: z.string().trim().min(1, "Result values cannot be blank"),
      abnormalFlag: z.enum(["normal", "high", "low", "critical"]).optional(),
      remarks: z.string().optional(),
    })),
  }).parse(req.body);
  const orderId = String(req.params.orderId);
  const itemId = String(req.params.itemId);
  const scopedBranchIds = await getScopedBranchIds(req);
  const seenParameterIds = new Set<string>();
  for (const result of body.results) {
    if (seenParameterIds.has(result.parameterId)) {
      return res.status(400).json({ error: "Each parameter can have only one result per item" });
    }
    seenParameterIds.add(result.parameterId);
  }
  try {
    await db.transaction(async (tx) => {
    const [lockedOrder] = await tx.select().from(labOrders)
      .where(eq(labOrders.id, orderId))
      .for("update");
    if (!lockedOrder) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
    if (!lockedOrder.branchId && scopedBranchIds) throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
    if (lockedOrder.branchId) ensureBranchAccess(scopedBranchIds, lockedOrder.branchId);
    if (numberValue(lockedOrder.paidAmount) < numberValue(lockedOrder.totalAmount)) {
      throw Object.assign(
        new Error("Payment must be received in full before results can be captured"),
        { statusCode: 409 },
      );
    }
    const orderItem = await tx.query.orderItems.findFirst({
      where: and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)),
    });
    if (!orderItem) throw Object.assign(new Error("Order item not found"), { statusCode: 404 });
    const investigation = await tx.query.investigations.findFirst({
      where: eq(investigations.id, orderItem.investigationId),
    });
    const investigationParameters = investigation
      ? await tx.select().from(parameters)
          .where(eq(parameters.investigationId, investigation.id))
      : [];
    const investigationParameterIds = new Set(investigationParameters.map((parameter) => parameter.id));
    if (body.results.some((result) => !investigationParameterIds.has(result.parameterId))) {
      throw Object.assign(new Error("One or more parameters are invalid"), { statusCode: 400 });
    }
    const activeParameters = investigationParameters.filter((parameter) => parameter.active);
    const submittedByParameter = new Map(
      body.results.map((result) => [result.parameterId, result.value.trim()]),
    );
    if (activeParameters.some((parameter) => !submittedByParameter.get(parameter.id))) {
      throw Object.assign(new Error("Enter a value for every active parameter"), { statusCode: 400 });
    }
    for (const result of body.results) {
      const parameter = investigationParameters.find((row) => row.id === result.parameterId);
      if (!parameter) {
        throw Object.assign(new Error("One or more parameters are invalid"), { statusCode: 400 });
      }
      if (parameter.dataType === "number" && !Number.isFinite(Number(result.value.trim()))) {
        throw Object.assign(new Error(`Enter a numeric value for ${parameter.name}`), { statusCode: 400 });
      }
    }
    await tx.update(orderItems).set({
      resultComment: body.investigationComment?.trim() || null,
    }).where(eq(orderItems.id, itemId));
    const order = await tx.query.labOrders.findFirst({ where: eq(labOrders.id, orderItem.orderId) });
    const patient = order
      ? await tx.query.patients.findFirst({ where: eq(patients.id, order.patientId) })
      : null;
    const parameterIds = [...new Set(body.results.map((result) => result.parameterId))];
    const parameterRows = parameterIds.length
      ? await tx.select().from(parameters).where(sql`${parameters.id} in ${parameterIds}`)
      : [];
    const rangeRows = parameterIds.length
      ? await tx.select().from(parameterReferenceRanges)
          .where(sql`${parameterReferenceRanges.parameterId} in ${parameterIds}`)
          .orderBy(asc(parameterReferenceRanges.sortOrder), asc(parameterReferenceRanges.id))
      : [];
    if (body.results.length > 0) {
      await tx.delete(resultEntries).where(eq(resultEntries.orderItemId, itemId));
      await tx.insert(resultEntries).values(body.results.map((result) => {
        const parameter = parameterRows.find((row) => row.id === result.parameterId);
        let abnormalFlag = result.abnormalFlag;
        let referenceLow: string | null = null;
        let referenceHigh: string | null = null;
        const trimmedValue = result.value.trim();
        const numericValue = trimmedValue === "" ? NaN : Number(trimmedValue);
        let matchedRange = null;
        if (parameter && Number.isFinite(numericValue)) {
          const patientGender = patient?.gender?.toLowerCase();
          const age = patient?.dateOfBirth ? calendarAge(patient.dateOfBirth, new Date()) : null;
          const ageMatchesProfile = (range: typeof parameterReferenceRanges.$inferSelect) =>
            age === null
              ? range.ageMin === 0 && range.ageMax === null
              : age >= range.ageMin &&
                (range.ageMax === null || age <= range.ageMax);
          const parameterRanges = rangeRows.filter((range) => range.parameterId === parameter.id);
          matchedRange =
            (patientGender
              ? parameterRanges.find((range) =>
                  range.gender === patientGender && ageMatchesProfile(range))
              : undefined) ||
            parameterRanges.find((range) =>
              range.gender === "all" && ageMatchesProfile(range)) ||
            null;
        }
        if (parameter?.dataType === "number" && matchedRange && Number.isFinite(numericValue)) {
          referenceLow = matchedRange.referenceLow;
          referenceHigh = matchedRange.referenceHigh;
          if (referenceLow != null && numericValue < Number(referenceLow)) abnormalFlag = "low";
          else if (referenceHigh != null && numericValue > Number(referenceHigh)) abnormalFlag = "high";
          else if (referenceLow != null || referenceHigh != null) abnormalFlag = "normal";
        } else if (parameter?.dataType === "number" && Number.isFinite(numericValue) &&
                   (parameter.referenceLow != null || parameter.referenceHigh != null)) {
          referenceLow = parameter.referenceLow;
          referenceHigh = parameter.referenceHigh;
          if (referenceLow != null && numericValue < Number(referenceLow)) abnormalFlag = "low";
          else if (referenceHigh != null && numericValue > Number(referenceHigh)) abnormalFlag = "high";
          else abnormalFlag = "normal";
        }
        return {
          orderItemId: itemId,
          parameterId: result.parameterId,
          value: trimmedValue,
          abnormalFlag,
          referenceLow,
          referenceHigh,
          remarks: result.remarks,
          enteredBy: req.appUser!.id,
        };
      }));
    }
    let orderStatus: "completed" | "processing" = "processing";
    if (lockedOrder.status === "completed") {
      const items = await tx.select().from(orderItems)
        .where(eq(orderItems.orderId, lockedOrder.id));
      let allCompleted = true;
      for (const currentItem of items) {
        const currentInvestigation = await tx.query.investigations.findFirst({
          where: eq(investigations.id, currentItem.investigationId),
        });
        if (!currentInvestigation) continue;
        const itemParameters = await tx.select().from(parameters)
          .where(and(
            eq(parameters.investigationId, currentInvestigation.id),
            eq(parameters.active, true),
          ));
        const existingResults = await tx.select().from(resultEntries)
          .where(eq(resultEntries.orderItemId, currentItem.id));
        const capturedIds = new Set(
          existingResults
            .filter((entry) => entry.value.trim().length > 0)
            .map((entry) => entry.parameterId),
        );
        if (itemParameters.some((parameter) => !capturedIds.has(parameter.id))) {
          allCompleted = false;
          break;
        }
      }
      if (allCompleted) {
        orderStatus = "completed";
      }
    }
    await tx.update(labOrders).set({
      status: orderStatus,
    }).where(eq(labOrders.id, orderId));
    });
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) {
      const statusError = error as { statusCode: number; message: string };
      return res.status(statusError.statusCode).json({ error: statusError.message });
    }
    throw error;
  }
  res.status(201).json({ saved: body.results.length });
}));

api.post("/orders/:id/complete", requireRole("admin", "technician"), asyncRoute(async (req, res) => {
  const orderId = String(req.params.id);
  const scopedBranchIds = await getScopedBranchIds(req);
  try {
    const updated = await db.transaction(async (tx) => {
      const [lockedOrder] = await tx.select().from(labOrders)
        .where(eq(labOrders.id, orderId))
        .for("update");
      if (!lockedOrder) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
      if (!lockedOrder.branchId && scopedBranchIds) throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
      if (lockedOrder.branchId) ensureBranchAccess(scopedBranchIds, lockedOrder.branchId);
      if (numberValue(lockedOrder.paidAmount) < numberValue(lockedOrder.totalAmount)) {
        throw Object.assign(
          new Error("Payment must be received in full before the report can be completed"),
          { statusCode: 409 },
        );
      }
      const items = await tx.select().from(orderItems)
        .where(eq(orderItems.orderId, lockedOrder.id));
      for (const item of items) {
        const investigation = await tx.query.investigations.findFirst({
          where: eq(investigations.id, item.investigationId),
        });
        if (!investigation) continue;
        const itemParameters = await tx.select().from(parameters)
          .where(and(
            eq(parameters.investigationId, investigation.id),
            eq(parameters.active, true),
          ));
        const existingResults = await tx.select().from(resultEntries)
          .where(eq(resultEntries.orderItemId, item.id));
        const capturedIds = new Set(
          existingResults
            .filter((entry) => entry.value.trim().length > 0)
            .map((entry) => entry.parameterId),
        );
        if (itemParameters.some((parameter) => !capturedIds.has(parameter.id))) {
          throw Object.assign(
            new Error(`All parameters must be completed for ${investigation.name}`),
            { statusCode: 409 },
          );
        }
      }
      const [completed] = await tx.update(labOrders)
        .set({ status: "completed" })
        .where(eq(labOrders.id, lockedOrder.id))
        .returning();
      return completed;
    });
    if (!updated) return res.status(404).json({ error: "Order not found" });
    res.json(updated);
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) {
      const statusError = error as { statusCode: number; message: string };
      return res.status(statusError.statusCode).json({ error: statusError.message });
    }
    throw error;
  }
}));

const buildLaboratoryReport = async (orderId: string) => {
  const order = await db.query.labOrders.findFirst({ where: eq(labOrders.id, orderId) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  if (order.status !== "completed") throw Object.assign(new Error("Report is available only after completion"), { statusCode: 409 });
  const branch = order.branchId
    ? await db.query.branches.findFirst({ where: eq(branches.id, order.branchId) })
    : null;
  const patient = await db.query.patients.findFirst({ where: eq(patients.id, order.patientId) });
  const facility = await db.query.facilities.findFirst({ where: eq(facilities.id, order.facilityId) });
  const profile = (await db.select().from(laboratoryProfiles).limit(1))[0];
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const pdf = new PDFDocument({ size: "A4", margin: 36 });
  const chunks: Buffer[] = [];
  pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
  const completed = new Promise<Buffer>((resolve, reject) => {
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });
  let logo: Buffer | null = null;
  if (profile?.logoUrl) {
    try {
      logo = await readLimitedImage(profile.logoUrl);
    } catch {
      // Report printing should continue when the remote logo is unavailable.
    }
  }

  const formatDate = (date: Date) => {
    const day = `${date.getDate()}`.padStart(2, "0");
    const month = `${date.getMonth() + 1}`.padStart(2, "0");
    return `${day}/${month}/${date.getFullYear()}`;
  };
  const pageLeft = pdf.page.margins.left;
  const pageTop = pdf.page.margins.top;
  const pageRight = pdf.page.width - pdf.page.margins.right;
  const pageBottom = () => pdf.page.height - pdf.page.margins.bottom;
  const pageWidth = pageRight - pageLeft;
  const palette = {
    border: "#1f5a9d",
    accent: "#f6df83",
    text: "#0f172a",
    muted: "#334155",
    flag: "#9f1239",
  };

  const drawSectionTitle = (title: string) => {
    const y = pdf.y;
    pdf.rect(pageLeft, y, pageWidth, 20).fillAndStroke(palette.accent, palette.border);
    pdf.fillColor(palette.text).font("Helvetica-Bold").fontSize(10).text(title, pageLeft + 8, y + 6, {
      width: pageWidth - 16,
      align: "center",
    });
    pdf.y = y + 24;
  };

  const ensureSpace = (height: number) => {
    if (pdf.y + height > pageBottom() - 70) {
      pdf.addPage();
      pdf.y = pageTop;
    }
  };

  const patientName = `${patient?.firstName ?? ""} ${patient?.lastName ?? ""}`.trim();
  const patientAge = patient?.dateOfBirth ? String(calendarAge(patient.dateOfBirth, order.createdAt)) : "";
  const patientSex = patient?.gender || "";

  const headerY = pdf.y;
  const logoColumnWidth = 118;
  const headerHeight = 84;
  pdf.rect(pageLeft, headerY, pageWidth, headerHeight).lineWidth(1).strokeColor(palette.border).stroke();
  pdf.moveTo(pageRight - logoColumnWidth, headerY).lineTo(pageRight - logoColumnWidth, headerY + headerHeight).strokeColor(palette.border).stroke();

  pdf.fillColor(palette.text).font("Helvetica-Bold").fontSize(15).text((profile?.name || "Laboratory").toUpperCase(), pageLeft + 10, headerY + 10, {
    width: pageWidth - logoColumnWidth - 20,
  });
  pdf.font("Helvetica").fontSize(9).fillColor(palette.muted);
  if (profile?.address) {
    pdf.text(profile.address, pageLeft + 10, headerY + 32, {
      width: pageWidth - logoColumnWidth - 20,
    });
  }
  if (profile?.phone) {
    pdf.text(`Tel: ${profile.phone}`, pageLeft + 10, headerY + 45, {
      width: pageWidth - logoColumnWidth - 20,
    });
  }
  if (profile?.email) {
    pdf.text(`Email: ${profile.email}`, pageLeft + 10, headerY + 58, {
      width: pageWidth - logoColumnWidth - 20,
    });
  }
  if (logo) {
    try {
      pdf.image(logo, pageRight - logoColumnWidth + 8, headerY + 8, {
        fit: [logoColumnWidth - 16, headerHeight - 16],
        align: "center",
        valign: "center",
      });
    } catch {
      // Report printing should continue when the logo image format is unsupported.
    }
  }

  pdf.font("Helvetica-Bold").fontSize(9).fillColor(palette.text).text(
    `DATE: ${formatDate(order.createdAt)}`,
    pageRight - 160,
    headerY + headerHeight + 4,
    { width: 160, align: "right" },
  );
  pdf.y = headerY + headerHeight + 20;

  ensureSpace(84);
  drawSectionTitle("CLIENT INFORMATION");
  const infoY = pdf.y;
  const infoHeight = 88;
  const splitX = pageLeft + pageWidth * 0.72;
  const firstRowY = infoY + infoHeight / 4;
  const secondRowY = infoY + infoHeight / 2;
  const thirdRowY = infoY + (infoHeight * 3) / 4;
  pdf.rect(pageLeft, infoY, pageWidth, infoHeight).strokeColor(palette.border).stroke();
  pdf.moveTo(splitX, infoY).lineTo(splitX, infoY + infoHeight).strokeColor(palette.border).stroke();
  pdf.moveTo(pageLeft, firstRowY).lineTo(pageRight, firstRowY).strokeColor(palette.border).stroke();
  pdf.moveTo(pageLeft, secondRowY).lineTo(pageRight, secondRowY).strokeColor(palette.border).stroke();
  pdf.moveTo(pageLeft, thirdRowY).lineTo(pageRight, thirdRowY).strokeColor(palette.border).stroke();

  const writeInfoCell = (x: number, y: number, width: number, label: string, value: string) => {
    const labelWidth = Math.min(60, width * 0.28);
    pdf.font("Helvetica-Bold").fontSize(9).fillColor(palette.text).text(label, x + 6, y + 6, { width: labelWidth });
    pdf.font("Helvetica").fontSize(9).fillColor(palette.text).text(value || "—", x + labelWidth + 8, y + 6, {
      width: width - labelWidth - 14,
    });
  };
  writeInfoCell(pageLeft, infoY, splitX - pageLeft, "NAME:", patientName);
  writeInfoCell(splitX, infoY, pageRight - splitX, "AGE:", patientAge);
  writeInfoCell(pageLeft, firstRowY, splitX - pageLeft, "FACILITY:", facility?.name || "—");
  writeInfoCell(splitX, firstRowY, pageRight - splitX, "SEX:", patientSex || "—");
  writeInfoCell(pageLeft, secondRowY, splitX - pageLeft, "BRANCH:", branch?.name || "—");
  writeInfoCell(splitX, secondRowY, pageRight - splitX, "ORDER NO:", order.orderNumber || "—");
  writeInfoCell(pageLeft, thirdRowY, splitX - pageLeft, "PATIENT ID:", patient?.patientNumber || "—");
  pdf.y = infoY + infoHeight + 10;

  for (const item of items) {
    const investigation = await db.query.investigations.findFirst({ where: eq(investigations.id, item.investigationId) });
    const resultRows = await db.select().from(resultEntries)
      .where(eq(resultEntries.orderItemId, item.id))
      .orderBy(asc(resultEntries.enteredAt), asc(resultEntries.id));
    const parameterIds = [...new Set(resultRows.map((row) => row.parameterId))];
    const parameterRows = parameterIds.length
      ? await db.select().from(parameters).where(sql`${parameters.id} in ${parameterIds}`)
      : [];
    const parameterById = new Map(parameterRows.map((row) => [row.id, row]));
    const title = `${(investigation?.name || "Investigation").toUpperCase()} TEST REPORT`;

    ensureSpace(44);
    drawSectionTitle(title);
    const columnWidths = [
      pageWidth * 0.42,
      pageWidth * 0.2,
      pageWidth * 0.13,
      pageWidth * 0.13,
      pageWidth * 0.12,
    ];
    const tableHeaders = ["PARAMETER / TEST TYPE", "RESULT", "LOWER LIMIT", "UPPER LIMIT", "FLAG"];
    const drawTableHeader = () => {
      const y = pdf.y;
      const headerHeight = 22;
      pdf.rect(pageLeft, y, pageWidth, headerHeight).fillAndStroke(palette.accent, palette.border);
      let x = pageLeft;
      for (let index = 0; index < columnWidths.length; index += 1) {
        const width = columnWidths[index];
        pdf.font("Helvetica-Bold").fontSize(8.5).fillColor(palette.text).text(tableHeaders[index], x + 4, y + 7, {
          width: width - 8,
          align: "center",
        });
        if (index < columnWidths.length - 1) {
          pdf.moveTo(x + width, y).lineTo(x + width, y + headerHeight).strokeColor(palette.border).stroke();
        }
        x += width;
      }
      pdf.y = y + headerHeight;
    };
    drawTableHeader();

    const reportRows = resultRows.length
      ? resultRows.map((row) => {
          const parameter = parameterById.get(row.parameterId);
          const valueWithUnit = `${row.value}${parameter?.unit ? ` ${parameter.unit}` : ""}`;
          const hasNoNumericBounds = row.referenceLow == null && row.referenceHigh == null;
          const referenceRangeFallback = parameter?.referenceRange?.trim() || "—";
          return {
            parameter: parameter?.name ?? "Parameter",
            value: valueWithUnit,
            low: hasNoNumericBounds
              ? referenceRangeFallback
              : row.referenceLow != null ? String(row.referenceLow) : "—",
            high: hasNoNumericBounds
              ? "—"
              : row.referenceHigh != null ? String(row.referenceHigh) : "—",
            flag: row.abnormalFlag ? row.abnormalFlag.toUpperCase() : "",
          };
        })
      : [{ parameter: "No result entries captured", value: "—", low: "—", high: "—", flag: "" }];

    for (const row of reportRows) {
      const rowValues = [row.parameter, row.value, row.low, row.high, row.flag];
      const rowHeight = Math.max(
        20,
        ...rowValues.map((value, index) => {
          pdf.font(index === 4 && row.flag ? "Helvetica-Bold" : "Helvetica").fontSize(9);
          return Math.ceil(pdf.heightOfString(value, { width: columnWidths[index] - 8, align: "left" }) + 8);
        }),
      );
      if (pdf.y + rowHeight > pageBottom() - 70) {
        pdf.addPage();
        pdf.y = pageTop;
        drawTableHeader();
      }

      const rowY = pdf.y;
      pdf.rect(pageLeft, rowY, pageWidth, rowHeight).strokeColor(palette.border).stroke();
      let x = pageLeft;
      for (let index = 0; index < columnWidths.length; index += 1) {
        const width = columnWidths[index];
        if (index < columnWidths.length - 1) {
          pdf.moveTo(x + width, rowY).lineTo(x + width, rowY + rowHeight).strokeColor(palette.border).stroke();
        }
        pdf.font(index === 4 && row.flag ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor(
          index === 4 && row.flag ? palette.flag : palette.text,
        ).text(rowValues[index], x + 4, rowY + 6, {
          width: width - 8,
          align: index === 0 ? "left" : "center",
        });
        x += width;
      }
      pdf.y = rowY + rowHeight;
    }

    if (item.resultComment?.trim()) {
      const comment = item.resultComment.trim();
      const commentHeight = Math.ceil(pdf.heightOfString(comment, { width: pageWidth - 82 }) + 12);
      ensureSpace(commentHeight + 6);
      const commentY = pdf.y + 2;
      pdf.rect(pageLeft, commentY, pageWidth, commentHeight).strokeColor(palette.border).stroke();
      pdf.font("Helvetica-Bold").fontSize(9).fillColor(palette.text).text("REMARK:", pageLeft + 6, commentY + 6, {
        width: 72,
      });
      pdf.font("Helvetica").fontSize(9).fillColor(palette.text).text(comment, pageLeft + 80, commentY + 6, {
        width: pageWidth - 86,
      });
      pdf.y = commentY + commentHeight + 8;
    } else {
      pdf.y += 8;
    }
  }

  if (items.length === 0) {
    ensureSpace(40);
    drawSectionTitle("LABORATORY TEST REPORT");
    pdf.font("Helvetica").fontSize(10).fillColor(palette.text).text("No investigations found for this order.", pageLeft, pdf.y + 8, {
      width: pageWidth,
      align: "center",
    });
    pdf.y += 28;
  }

  const footerHeight = 52;
  if (pdf.y + footerHeight > pageBottom()) {
    pdf.addPage();
    pdf.y = pageTop;
  }
  const footerY = Math.max(pdf.y + 12, pageBottom() - footerHeight + 8);
  const signatureWidth = 220;
  pdf.moveTo(pageLeft, footerY).lineTo(pageLeft + signatureWidth, footerY).strokeColor(palette.border).stroke();
  pdf.moveTo(pageRight - signatureWidth, footerY).lineTo(pageRight, footerY).strokeColor(palette.border).stroke();
  pdf.font("Helvetica-Bold").fontSize(10).fillColor(palette.text).text("TEST BY", pageLeft, footerY + 8, {
    width: signatureWidth,
    align: "center",
  });
  pdf.font("Helvetica-Bold").fontSize(10).fillColor(palette.text).text("REPORT BY / SIGN", pageRight - signatureWidth, footerY + 8, {
    width: signatureWidth,
    align: "center",
  });
  pdf.end();
  return { order, buffer: await completed };
};

api.get("/orders/:id/report", asyncRoute(async (req, res) => {
  const scopedBranchIds = await getScopedBranchIds(req);
  const targetOrder = await db.query.labOrders.findFirst({ where: eq(labOrders.id, String(req.params.id)) });
  if (!targetOrder) return res.status(404).json({ error: "Order not found" });
  if (!targetOrder.branchId && scopedBranchIds) throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
  if (targetOrder.branchId) ensureBranchAccess(scopedBranchIds, targetOrder.branchId);
  try {
    const { order, buffer } = await buildLaboratoryReport(String(req.params.id));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${order.orderNumber}.pdf"`);
    res.send(buffer);
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode) return res.status(statusCode).json({ error: error instanceof Error ? error.message : "Unable to generate report" });
    throw error;
  }
}));

api.post("/orders/:id/send-report", asyncRoute(async (req, res) => {
  const orderId = String(req.params.id);
  const scopedBranchIds = await getScopedBranchIds(req);
  const order = await db.query.labOrders.findFirst({ where: eq(labOrders.id, orderId) });
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (!order.branchId && scopedBranchIds) throw Object.assign(new Error("Order is not assigned to a branch"), { statusCode: 403 });
  if (order.branchId) ensureBranchAccess(scopedBranchIds, order.branchId);
  if (order.status !== "completed") return res.status(409).json({ error: "Report is available only after completion" });
  if (!order.clinicianId) return res.status(400).json({ error: "This order has no selected clinician" });

  const clinician = await db.query.clinicians.findFirst({ where: eq(clinicians.id, order.clinicianId) });
  if (!clinician?.email) return res.status(400).json({ error: "The selected clinician has no email address" });

  let report: Awaited<ReturnType<typeof buildLaboratoryReport>>;
  try {
    report = await buildLaboratoryReport(orderId);
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode) return res.status(statusCode).json({ error: error instanceof Error ? error.message : "Unable to generate report" });
    throw error;
  }

  const emailResult = await sendEmail({
    to: clinician.email,
    subject: `Laboratory report - ${report.order.orderNumber}`,
    text: `Dear ${clinician.name}, please find attached laboratory report ${report.order.orderNumber}.`,
    html: `<p>Dear ${clinician.name},</p><p>Please find attached laboratory report ${report.order.orderNumber}.</p>`,
    attachments: [{
      filename: `${report.order.orderNumber}.pdf`,
      contentBase64: report.buffer.toString("base64"),
      contentType: "application/pdf",
    }],
  });
  if (!emailResult.success) {
    const status = emailResult.code === "EMAIL_NOT_CONFIGURED"
      ? 503
      : emailResult.retryable
        ? 502
        : 400;
    return res.status(status).json({ error: emailResult.message });
  }
  res.json({ sent: true, email: clinician.email });
}));

api.get("/reports/summary", requireRole("admin", "doctor", "account"), asyncRoute(async (req, res) => {
  const from = typeof req.query.from === "string" && req.query.from
    ? new Date(`${req.query.from}T00:00:00Z`)
    : new Date(Date.now() - 30 * 86400000);
  const to = typeof req.query.to === "string" && req.query.to
    ? exclusiveEndDate(req.query.to)
    : new Date();
  const scopedBranchIds = await getScopedBranchIds(req);
  const branchId = typeof req.query.branchId === "string" ? req.query.branchId : "";
  const facilityId = typeof req.query.facilityId === "string" ? req.query.facilityId : "";
  if (branchId) ensureBranchAccess(scopedBranchIds, branchId);
  const conditions = [gte(labOrders.createdAt, from), lt(labOrders.createdAt, to)];
  if (scopedBranchIds) conditions.push(inArray(labOrders.branchId, scopedBranchIds));
  if (branchId) conditions.push(eq(labOrders.branchId, branchId));
  if (facilityId) conditions.push(eq(labOrders.facilityId, facilityId));
  const rows = await db.select().from(labOrders).where(and(...conditions));
  res.json({
    period: { from, to },
    totalOrders: rows.length,
    completed: rows.filter((row) => row.status === "completed").length,
    pending: rows.filter((row) => row.status !== "completed" && row.status !== "cancelled").length,
    totalBilled: rows.reduce((sum, row) => sum + numberValue(row.totalAmount), 0),
    totalCollected: rows.reduce((sum, row) => sum + numberValue(row.paidAmount), 0),
  });
}));

api.get("/reports/dashboard", requireRole("admin", "doctor", "account", "frontdesk", "technician"), asyncRoute(async (req, res) => {
  const now = new Date();
  const periodStart = new Date(now);
  periodStart.setUTCDate(periodStart.getUTCDate() - 29);
  periodStart.setUTCHours(0, 0, 0, 0);
  const scopedBranchIds = await getScopedBranchIds(req);
  const branchId = typeof req.query.branchId === "string" ? req.query.branchId : "";
  if (branchId) ensureBranchAccess(scopedBranchIds, branchId);
  const orderScopeConditions = [];
  if (scopedBranchIds) orderScopeConditions.push(inArray(labOrders.branchId, scopedBranchIds));
  if (branchId) orderScopeConditions.push(eq(labOrders.branchId, branchId));
  const orderScopeWhere = orderScopeConditions.length ? and(...orderScopeConditions) : undefined;
  const patientScopeConditions = [];
  if (scopedBranchIds) patientScopeConditions.push(inArray(patients.branchId, scopedBranchIds));
  if (branchId) patientScopeConditions.push(eq(patients.branchId, branchId));
  const patientScopeWhere = patientScopeConditions.length ? and(...patientScopeConditions) : undefined;

  const [
    orderRows,
    patientCountRows,
    investigationCountRows,
    utilizationRows,
  ] = await Promise.all([
    db.select().from(labOrders)
      .where(and(gte(labOrders.createdAt, periodStart), orderScopeWhere))
      .orderBy(desc(labOrders.createdAt)),
    db.select({ count: sql<number>`count(*)::int` }).from(patients).where(patientScopeWhere),
    db.select({ count: sql<number>`count(*)::int` }).from(investigations).where(eq(investigations.active, true)),
    db.select({
      investigationId: investigations.id,
      name: investigations.name,
      quantity: orderItems.quantity,
    }).from(orderItems)
      .innerJoin(investigations, eq(orderItems.investigationId, investigations.id))
      .innerJoin(labOrders, eq(orderItems.orderId, labOrders.id))
      .where(and(gte(labOrders.createdAt, periodStart), orderScopeWhere)),
  ]);
  const filteredRecentPayments = (await db.select({
    amount: payments.amount,
    method: payments.method,
    receivedAt: payments.receivedAt,
    branchId: labOrders.branchId,
  }).from(payments)
    .innerJoin(labOrders, eq(payments.orderId, labOrders.id))
    .where(and(gte(payments.receivedAt, periodStart), orderScopeWhere)));
  const filteredRecentResultRows = (await db.select({ id: resultEntries.id }).from(resultEntries)
    .innerJoin(orderItems, eq(resultEntries.orderItemId, orderItems.id))
    .innerJoin(labOrders, eq(orderItems.orderId, labOrders.id))
    .where(and(gte(resultEntries.enteredAt, periodStart), orderScopeWhere)));

  const dailyMap = new Map<string, { date: string; orders: number; billed: number; collected: number }>();
  for (let offset = 29; offset >= 0; offset -= 1) {
    const date = new Date(periodStart);
    date.setUTCDate(date.getUTCDate() + (29 - offset));
    dailyMap.set(date.toISOString().slice(0, 10), {
      date: date.toLocaleDateString("en-GH", { month: "short", day: "numeric", timeZone: "UTC" }),
      orders: 0,
      billed: 0,
      collected: 0,
    });
  }
  for (const order of orderRows) {
    const key = order.createdAt.toISOString().slice(0, 10);
    const bucket = dailyMap.get(key);
    if (bucket) {
      bucket.orders += 1;
      bucket.billed += numberValue(order.totalAmount);
    }
  }
  for (const payment of filteredRecentPayments) {
    const key = payment.receivedAt.toISOString().slice(0, 10);
    const bucket = dailyMap.get(key);
    if (bucket) {
      bucket.collected += numberValue(payment.amount);
    }
  }

  const statusCounts = ["draft", "awaiting_payment", "paid", "processing", "completed", "cancelled"].map((status) => ({
    status: status.replace(/_/g, " "),
    value: orderRows.filter((order) => order.status === status).length,
  })).filter((item) => item.value > 0);

  const paymentMap = new Map<string, number>();
  for (const payment of filteredRecentPayments) {
    const method = payment.method.replace(/_/g, " ");
    paymentMap.set(method, (paymentMap.get(method) || 0) + numberValue(payment.amount));
  }
  const paymentBreakdown = Array.from(paymentMap.entries()).map(([method, amount]) => ({ method, amount }));

  const investigationMap = new Map<string, { name: string; requests: number }>();
  for (const item of utilizationRows) {
    const current = investigationMap.get(item.investigationId) || { name: item.name, requests: 0 };
    current.requests += Number(item.quantity || 1);
    investigationMap.set(item.investigationId, current);
  }
  const topInvestigations = Array.from(investigationMap.values())
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 8);

  const branchPerformance = req.appUser?.role === "admin"
    ? await (async () => {
      const branchIds = [...new Set(
        [
          ...orderRows.map((order) => order.branchId).filter((value): value is string => Boolean(value)),
          ...filteredRecentPayments.map((payment) => payment.branchId).filter((value): value is string => Boolean(value)),
        ],
      )];
      const branchRows = branchIds.length
        ? await db.select({
          id: branches.id,
          name: branches.name,
          code: branches.code,
        }).from(branches).where(inArray(branches.id, branchIds))
        : [];
      const branchNameById = new Map(
        branchRows.map((branch) => [
          branch.id,
          `${branch.name}${branch.code ? ` — ${branch.code}` : ""}`,
        ]),
      );
      const map = new Map<string, {
        branchId: string;
        branchName: string;
        orders: number;
        billed: number;
        collected: number;
        outstanding: number;
      }>();
      const ensureBucket = (branchKey: string, branchName: string) => {
        if (!map.has(branchKey)) {
          map.set(branchKey, {
            branchId: branchKey,
            branchName,
            orders: 0,
            billed: 0,
            collected: 0,
            outstanding: 0,
          });
        }
        return map.get(branchKey)!;
      };

      for (const order of orderRows) {
        const key = order.branchId || "unassigned";
        const name = order.branchId ? (branchNameById.get(order.branchId) || "Unknown branch") : "Unassigned";
        const bucket = ensureBucket(key, name);
        bucket.orders += 1;
        bucket.billed += numberValue(order.totalAmount);
        bucket.outstanding += Math.max(0, numberValue(order.totalAmount) - numberValue(order.paidAmount));
      }
      for (const payment of filteredRecentPayments) {
        const key = payment.branchId || "unassigned";
        const name = payment.branchId ? (branchNameById.get(payment.branchId) || "Unknown branch") : "Unassigned";
        const bucket = ensureBucket(key, name);
        bucket.collected += numberValue(payment.amount);
      }

      return Array.from(map.values())
        .sort((a, b) => b.billed - a.billed)
        .slice(0, 10);
    })()
    : [];

  const totalBilled = orderRows.reduce((sum, order) => sum + numberValue(order.totalAmount), 0);
  const paymentTotal = filteredRecentPayments.reduce((sum, payment) => sum + numberValue(payment.amount), 0);
  const totalCollected = paymentTotal;
  const outstanding = orderRows.reduce(
    (sum, order) => sum + Math.max(0, numberValue(order.totalAmount) - numberValue(order.paidAmount)),
    0,
  );

  res.json({
    periodStart,
    periodEnd: now,
    kpis: {
      patients: Number(patientCountRows[0]?.count || 0),
      activeInvestigations: Number(investigationCountRows[0]?.count || 0),
      totalOrders: orderRows.length,
      completed: orderRows.filter((order) => order.status === "completed").length,
      pending: orderRows.filter((order) => !["completed", "cancelled"].includes(order.status)).length,
      insuredOrders: orderRows.filter((order) => order.isInsured).length,
      resultEntries: filteredRecentResultRows.length,
      totalBilled,
      totalCollected,
      outstanding,
      payments: paymentTotal,
      paymentCount: filteredRecentPayments.length,
    },
    daily: Array.from(dailyMap.values()),
    statusBreakdown: statusCounts,
    paymentBreakdown,
    topInvestigations,
    branchPerformance,
  });
}));

const getReportData = async (
  query: Record<string, unknown>,
  requester: { id: string; role: "admin" | "frontdesk" | "account" | "technician" | "doctor" },
) => {
  const type = typeof query.type === "string" ? query.type : "orders";
  const from = typeof query.from === "string" && query.from
    ? new Date(`${query.from}T00:00:00Z`)
    : null;
  const to = typeof query.to === "string" && query.to
    ? exclusiveEndDate(query.to)
    : null;
  const scopedBranchIds = requester.role === "admin" ? null : await getUserBranchIds(requester.id);
  const userBranchIds = scopedBranchIds ?? [];
  if (requester.role !== "admin" && userBranchIds.length === 0) {
    throw Object.assign(new Error("No branch assigned to this account"), { statusCode: 403 });
  }
  const branchId = typeof query.branchId === "string" ? query.branchId : "";
  if (branchId) ensureBranchAccess(scopedBranchIds, branchId);
  const facilityId = typeof query.facilityId === "string" ? query.facilityId : "";
  const status = typeof query.status === "string" ? query.status : "";
  const paymentStatus = typeof query.paymentStatus === "string" ? query.paymentStatus : "";
  const search = typeof query.search === "string" ? query.search.trim() : "";
  const orderStatusFilter = status as "draft" | "awaiting_payment" | "paid" | "processing" | "completed" | "cancelled";
  const paymentStatusFilter = paymentStatus as "pending" | "partial" | "paid" | "refunded";

  if (type === "summary") {
    const conditions = [];
    if (from) conditions.push(gte(labOrders.createdAt, from));
    if (to) conditions.push(lt(labOrders.createdAt, to));
    if (scopedBranchIds) conditions.push(inArray(labOrders.branchId, scopedBranchIds));
    if (branchId) conditions.push(eq(labOrders.branchId, branchId));
    if (facilityId) conditions.push(eq(labOrders.facilityId, facilityId));
    const rows = await db.select().from(labOrders)
      .where(conditions.length ? and(...conditions) : undefined);
    let summaryBranchName = "All branches";
    if (branchId) {
      const selectedBranch = await db.query.branches.findFirst({ where: eq(branches.id, branchId) });
      if (selectedBranch) summaryBranchName = selectedBranch.name;
    } else if (scopedBranchIds?.length === 1) {
      const onlyBranch = await db.query.branches.findFirst({ where: eq(branches.id, scopedBranchIds[0]) });
      if (onlyBranch) summaryBranchName = onlyBranch.name;
    } else if (scopedBranchIds && scopedBranchIds.length > 1) {
      summaryBranchName = "Multiple branches";
    }

    const summary = {
      branchName: summaryBranchName,
      totalOrders: rows.length,
      completedOrders: rows.filter((row) => row.status === "completed").length,
      pendingOrders: rows.filter((row) => row.status !== "completed" && row.status !== "cancelled").length,
      cancelledOrders: rows.filter((row) => row.status === "cancelled").length,
      totalBilled: rows.reduce((sum, row) => sum + numberValue(row.totalAmount), 0),
      totalCollected: rows.reduce((sum, row) => sum + numberValue(row.paidAmount), 0),
      outstandingBalance: rows.reduce((sum, row) => sum + Math.max(0, numberValue(row.totalAmount) - numberValue(row.paidAmount)), 0),
    };
    return { rows: [summary], total: summary.totalBilled, collected: summary.totalCollected, period: { from, to } };
  }

  if (type === "payments") {
    const conditions = [];
    if (from) conditions.push(gte(payments.receivedAt, from));
    if (to) conditions.push(lt(payments.receivedAt, to));
    if (scopedBranchIds) conditions.push(inArray(labOrders.branchId, scopedBranchIds));
    if (branchId) conditions.push(eq(labOrders.branchId, branchId));
    if (facilityId) conditions.push(eq(labOrders.facilityId, facilityId));
    if (paymentStatus) conditions.push(eq(labOrders.paymentStatus, paymentStatusFilter));
    if (search) conditions.push(or(
      ilike(payments.receiptNumber, `%${search}%`),
      ilike(payments.reference, `%${search}%`),
      ilike(labOrders.orderNumber, `%${search}%`),
    ));
    const rows = await db.select({
      id: payments.id,
      receiptNumber: payments.receiptNumber,
      orderNumber: labOrders.orderNumber,
      branchName: sql<string>`coalesce(${branches.name}, 'Unassigned')`,
      patientNumber: patients.patientNumber,
      patientName: sql<string>`concat_ws(' ', ${patients.firstName}, ${patients.lastName})`,
      amount: payments.amount,
      method: payments.method,
      reference: payments.reference,
      receivedAt: payments.receivedAt,
    }).from(payments)
      .innerJoin(labOrders, eq(payments.orderId, labOrders.id))
      .innerJoin(patients, eq(labOrders.patientId, patients.id))
      .leftJoin(branches, eq(labOrders.branchId, branches.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(payments.receivedAt));
    const total = rows.reduce((sum, row) => sum + numberValue(row.amount), 0);
    return { rows, total, period: { from, to } };
  }

  if (type === "investigations") {
    const conditions = [];
    if (from) conditions.push(gte(labOrders.createdAt, from));
    if (to) conditions.push(lt(labOrders.createdAt, to));
    if (scopedBranchIds) conditions.push(inArray(labOrders.branchId, scopedBranchIds));
    if (branchId) conditions.push(eq(labOrders.branchId, branchId));
    if (facilityId) conditions.push(eq(labOrders.facilityId, facilityId));
    const rows = await db.select({
      id: investigations.id,
      branchId: sql<string>`coalesce(${labOrders.branchId}::text, '__unassigned__')`,
      code: investigations.code,
      name: investigations.name,
      branchName: sql<string>`coalesce(${branches.name}, 'Unassigned')`,
      branchCode: sql<string>`coalesce(${branches.code}, '')`,
      category: investigations.category,
      quantity: orderItems.quantity,
      lineTotal: orderItems.lineTotal,
    }).from(orderItems)
      .innerJoin(investigations, eq(orderItems.investigationId, investigations.id))
      .innerJoin(labOrders, eq(orderItems.orderId, labOrders.id))
      .leftJoin(branches, eq(labOrders.branchId, branches.id))
      .where(conditions.length ? and(...conditions) : undefined);
    const grouped = new Map<string, any>();
    for (const row of rows) {
      const key = `${row.id}:${row.branchId}`;
      const current = grouped.get(key) || {
        id: key,
        code: row.code,
        name: row.name,
        branchName: row.branchName,
        branchCode: row.branchCode || "",
        category: row.category || "",
        requests: 0,
        revenue: 0,
      };
      current.requests += Number(row.quantity || 1);
      current.revenue += numberValue(row.lineTotal);
      grouped.set(key, current);
    }
    const result = Array.from(grouped.values()).sort((a, b) => b.requests - a.requests);
    return { rows: result, total: result.reduce((sum, row) => sum + row.revenue, 0), period: { from, to } };
  }

  if (type === "patients") {
    const conditions = [];
    if (from) conditions.push(gte(patients.createdAt, from));
    if (to) conditions.push(lt(patients.createdAt, to));
    if (scopedBranchIds) conditions.push(inArray(patients.branchId, scopedBranchIds));
    if (branchId) conditions.push(eq(patients.branchId, branchId));
    if (facilityId) conditions.push(eq(patients.facilityId, facilityId));
    if (search) conditions.push(or(
      ilike(patients.patientNumber, `%${search}%`),
      ilike(patients.firstName, `%${search}%`),
      ilike(patients.lastName, `%${search}%`),
      ilike(patients.phone, `%${search}%`),
    ));
    const rows = await db.select({
      id: patients.id,
      branchName: sql<string>`coalesce(${branches.name}, 'Unassigned')`,
      patientNumber: patients.patientNumber,
      patientName: sql<string>`concat_ws(' ', ${patients.firstName}, ${patients.lastName})`,
      gender: patients.gender,
      dateOfBirth: patients.dateOfBirth,
      phone: patients.phone,
      nhisNumber: patients.nhisNumber,
      isInsured: patients.isInsured,
      createdAt: patients.createdAt,
    }).from(patients)
      .leftJoin(branches, eq(patients.branchId, branches.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(patients.createdAt));
    return { rows, total: rows.length, period: { from, to } };
  }

  if (type === "results") {
    const conditions = [];
    if (from) conditions.push(gte(resultEntries.enteredAt, from));
    if (to) conditions.push(lt(resultEntries.enteredAt, to));
    if (scopedBranchIds) conditions.push(inArray(labOrders.branchId, scopedBranchIds));
    if (branchId) conditions.push(eq(labOrders.branchId, branchId));
    if (facilityId) conditions.push(eq(labOrders.facilityId, facilityId));
    const rows = await db.select({
      id: resultEntries.id,
      orderNumber: labOrders.orderNumber,
      branchName: sql<string>`coalesce(${branches.name}, 'Unassigned')`,
      patientNumber: patients.patientNumber,
      patientName: sql<string>`concat_ws(' ', ${patients.firstName}, ${patients.lastName})`,
      investigation: investigations.name,
      parameter: parameters.name,
      value: resultEntries.value,
      unit: parameters.unit,
      abnormalFlag: resultEntries.abnormalFlag,
      remarks: resultEntries.remarks,
      enteredAt: resultEntries.enteredAt,
    }).from(resultEntries)
      .innerJoin(parameters, eq(resultEntries.parameterId, parameters.id))
      .innerJoin(orderItems, eq(resultEntries.orderItemId, orderItems.id))
      .innerJoin(labOrders, eq(orderItems.orderId, labOrders.id))
      .leftJoin(branches, eq(labOrders.branchId, branches.id))
      .innerJoin(patients, eq(labOrders.patientId, patients.id))
      .innerJoin(investigations, eq(orderItems.investigationId, investigations.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(resultEntries.enteredAt));
    return { rows, total: rows.length, period: { from, to } };
  }

  const conditions = [];
  if (from) conditions.push(gte(labOrders.createdAt, from));
  if (to) conditions.push(lt(labOrders.createdAt, to));
  if (scopedBranchIds) conditions.push(inArray(labOrders.branchId, scopedBranchIds));
  if (branchId) conditions.push(eq(labOrders.branchId, branchId));
  if (facilityId) conditions.push(eq(labOrders.facilityId, facilityId));
  if (status) conditions.push(eq(labOrders.status, orderStatusFilter));
  if (paymentStatus) conditions.push(eq(labOrders.paymentStatus, paymentStatusFilter));
  if (search) conditions.push(or(
    ilike(labOrders.orderNumber, `%${search}%`),
    ilike(patients.patientNumber, `%${search}%`),
    ilike(patients.firstName, `%${search}%`),
    ilike(patients.lastName, `%${search}%`),
  ));
  const rows = await db.select({
    id: labOrders.id,
    orderNumber: labOrders.orderNumber,
    branchName: sql<string>`coalesce(${branches.name}, 'Unassigned')`,
    patientNumber: patients.patientNumber,
    patientName: sql<string>`concat_ws(' ', ${patients.firstName}, ${patients.lastName})`,
    status: labOrders.status,
    paymentStatus: labOrders.paymentStatus,
    totalAmount: labOrders.totalAmount,
    paidAmount: labOrders.paidAmount,
    createdAt: labOrders.createdAt,
  }).from(labOrders)
    .innerJoin(patients, eq(labOrders.patientId, patients.id))
    .leftJoin(branches, eq(labOrders.branchId, branches.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(labOrders.createdAt));
  const total = rows.reduce((sum, row) => sum + numberValue(row.totalAmount), 0);
  const collected = rows.reduce((sum, row) => sum + numberValue(row.paidAmount), 0);
  return { rows, total, collected, period: { from, to } };
};

api.get("/reports/data", requireRole("admin", "doctor", "account"), asyncRoute(async (req, res) => {
  res.json(await getReportData(req.query as unknown as Record<string, unknown>, req.appUser!));
}));

api.get("/reports/export", requireRole("admin", "doctor", "account"), asyncRoute(async (req, res) => {
  const format = req.query.format === "pdf" ? "pdf" : "excel";
  const type = typeof req.query.type === "string" ? req.query.type : "orders";
  const report = await getReportData(
    Object.fromEntries(
      Object.entries(req.query).filter(([key]) => key !== "format" && key !== "download"),
    ) as Record<string, unknown>,
    req.appUser!,
  );
  const rows = Array.isArray(report.rows) ? report.rows : [];
  const title = `${type.charAt(0).toUpperCase()}${type.slice(1)} report`;

  if (format === "pdf") {
    res.setHeader("Content-Type", "application/pdf");
    const disposition = req.query.download === "1" ? "attachment" : "inline";
    res.setHeader("Content-Disposition", `${disposition}; filename="${type}-report.pdf"`);
    const pdf = new PDFDocument({ size: "A4", layout: "landscape", margin: 36 });
    pdf.pipe(res);
    pdf.fontSize(16).text(title, { align: "center" });
    pdf.moveDown();
    if (rows.length === 0) {
      pdf.fontSize(10).text("No records found for the selected filters.");
    } else {
      const headers = Object.keys(rows[0]).filter((key) => key !== "id");
      pdf.fontSize(8);
      pdf.text(headers.map((header) => header.replace(/([A-Z])/g, " $1")).join(" | "));
      pdf.moveDown(0.5);
      rows.forEach((row: Record<string, unknown>) => {
        pdf.text(headers.map((header) => {
          const value = row[header];
          if (value instanceof Date) return value.toLocaleString();
          return String(value ?? "");
        }).join(" | "), { width: pdf.page.width - 72 });
      });
    }
    pdf.end();
    return;
  }

  res.setHeader("Content-Type", "application/vnd.ms-excel");
  res.setHeader("Content-Disposition", `attachment; filename="${type}-report.xls"`);
  const headers = rows.length ? Object.keys(rows[0]).filter((key) => key !== "id") : ["No records"];
  const escapeXml = (value: unknown) => xmlEscape(value instanceof Date ? value.toISOString() : value);
  const workbook = `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="${xmlEscape(title)}"><Table>
 <Row>${headers.map((header) => `<Cell><Data ss:Type="String">${escapeXml(header)}</Data></Cell>`).join("")}</Row>
 ${rows.map((row: Record<string, unknown>) => `<Row>${headers.map((header) => `<Cell><Data ss:Type="String">${escapeXml(row[header])}</Data></Cell>`).join("")}</Row>`).join("")}
 </Table></Worksheet>
</Workbook>`;
  res.send(workbook);
}));

api.get("/nhia/claims/individual", requireRole("admin"), asyncRoute(async (req, res) => {
 const from = typeof req.query.from === "string" && req.query.from
   ? new Date(`${req.query.from}T00:00:00Z`) : null;
 const to = typeof req.query.to === "string" && req.query.to
   ? exclusiveEndDate(req.query.to) : null;
 const page = Math.max(1, Number(req.query.page || 1) || 1);
 const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20) || 20));
 const offset = (page - 1) * pageSize;
 const conditions = [
   eq(labOrders.isInsured, true),
 ];
 if (from && !Number.isNaN(from.getTime())) conditions.push(gte(labOrders.createdAt, from));
 if (to && !Number.isNaN(to.getTime())) conditions.push(sql`${labOrders.createdAt} < ${to}`);

 const [attendanceRows, countRows] = await Promise.all([
  db.select({
   id: labOrders.id,
   claimId: labOrders.claimId,
   claimCheckCode: labOrders.claimCheckCode,
   orderNumber: labOrders.orderNumber,
   createdAt: labOrders.createdAt,
   totalAmount: labOrders.totalAmount,
   patientId: labOrders.patientId,
 }).from(labOrders)
   .innerJoin(patients, eq(labOrders.patientId, patients.id))
   .where(and(...conditions))
   .orderBy(desc(labOrders.createdAt))
    .limit(pageSize)
    .offset(offset),
  db.select({ count: sql<number>`count(*)::int` }).from(labOrders)
    .innerJoin(patients, eq(labOrders.patientId, patients.id))
    .where(and(...conditions)),
 ]);
 const grandTotalRows = await db.select({
   grandTotal: sql<string>`coalesce(sum(${investigations.coveredTariff}), 0)::text`,
 }).from(labOrders)
   .innerJoin(patients, eq(labOrders.patientId, patients.id))
   .innerJoin(orderItems, eq(orderItems.orderId, labOrders.id))
   .innerJoin(investigations, eq(orderItems.investigationId, investigations.id))
   .where(and(...conditions));
 const grandTotal = numberValue(grandTotalRows[0]?.grandTotal);

 const claims = await Promise.all(attendanceRows.map(async ({ patientId, ...attendance }) => {
   const patient = await db.query.patients.findFirst({ where: eq(patients.id, patientId) });
   const items = await db.select().from(orderItems).where(eq(orderItems.orderId, attendance.id));
   const investigationRows = await Promise.all(items.map(async (item) => {
     const investigationRow = await db.query.investigations.findFirst({
       where: eq(investigations.id, item.investigationId),
     });
     return {
       id: item.id,
       name: investigationRow?.name || "",
       gdrgCode: investigationRow?.gdrgCode || investigationRow?.nhiaCode || "",
       amount: investigationRow ? coveredInvestigationCost(investigationRow).toFixed(2) : "0.00",
     };
   }));
   const claimTotal = investigationRows.reduce(
       (sum, item) => sum + numberValue(item.amount),
       0,
   );
   const entries = items.length
     ? await db.select().from(resultEntries)
         .where(sql`${resultEntries.orderItemId} in ${items.map((item) => item.id)}`)
         .orderBy(asc(resultEntries.enteredAt), asc(resultEntries.id))
         .limit(1)
     : [];
   return {
     ...attendance,
     totalAmount: claimTotal.toFixed(2),
     patientName: `${patient?.firstName || ""} ${patient?.lastName || ""}`.trim(),
     nhisNumber: patient?.nhisNumber || "",
     patientNumber: patient?.patientNumber || "",
     dateOfBirth: patient?.dateOfBirth ? dateOnly(patient.dateOfBirth) : "",
     gender: patient?.gender || "",
     physicianId: entries[0]?.enteredBy || "",
     investigations: investigationRows,
   };
 }));
 res.json({
  data: claims,
  page,
  pageSize,
  total: Number(countRows[0]?.count || 0),
  grandTotal: grandTotal.toFixed(2),
 });
}));

api.get("/nhia/claims/individual/:id/export", requireRole("admin"), asyncRoute(async (req, res) => {
 const attendance = await db.query.labOrders.findFirst({ where: eq(labOrders.id, String(req.params.id)) });
 if (!attendance) return res.status(404).json({ error: "Claim not found" });
 const patient = await db.query.patients.findFirst({ where: eq(patients.id, attendance.patientId) });
 if (!patient) return res.status(404).json({ error: "Patient not found" });
 const items = await db.select().from(orderItems).where(eq(orderItems.orderId, attendance.id));
 const profile = (await db.select().from(laboratoryProfiles).limit(1))[0];
 let physicianId = "";
 if (items.length) {
   const entries = await db.select().from(resultEntries)
     .where(sql`${resultEntries.orderItemId} in ${items.map((item) => item.id)}`)
     .orderBy(asc(resultEntries.enteredAt), asc(resultEntries.id))
     .limit(1);
   physicianId = entries[0]?.enteredBy || "";
 }
 const investigationXml = (await Promise.all(items.map(async (item) => {
   const investigation = await db.query.investigations.findFirst({ where: eq(investigations.id, item.investigationId) });
   return `<investigation><serviceDate>${xmlEscape(dateOnly(attendance.createdAt))}</serviceDate><gdrgCode>${xmlEscape(investigation?.gdrgCode || investigation?.nhiaCode || "")}</gdrgCode></investigation>`;
 }))).join("");
 const normalizedGender = (patient.gender || "").trim().toUpperCase();
 const genderCode = normalizedGender.startsWith("F") ? "F" : normalizedGender.startsWith("M") ? "M" : normalizedGender;
 const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<claims><claim>` +
   `<claimID>${xmlEscape(attendance.claimId)}</claimID>` +
   `<claimCheckCode>${xmlEscape(attendance.claimCheckCode)}</claimCheckCode>` +
   `<preAuthorizationCodes>${xmlEscape(profile?.preAuthorizationCodes || "")}</preAuthorizationCodes>` +
   `<physicianID>${xmlEscape(physicianId)}</physicianID>` +
   `<memberNo>${xmlEscape(patient.nhisNumber)}</memberNo>` +
   `<cardSerialNo/>` +
   `<surname>${xmlEscape(patient.lastName)}</surname>` +
   `<otherNames>${xmlEscape(patient.firstName)}</otherNames>` +
   `<dateOfBirth>${xmlEscape(patient.dateOfBirth ? dateOnly(patient.dateOfBirth) : "")}</dateOfBirth>` +
   `<gender>${xmlEscape(genderCode)}</gender>` +
   `<hospitalRecNo>${xmlEscape(patient.patientNumber)}</hospitalRecNo>` +
   `<isDependant>${isUnderThreeMonths(patient.dateOfBirth, attendance.createdAt) ? "1" : "0"}</isDependant>` +
   `<typeOfService>DIA</typeOfService><isUnbundled>1</isUnbundled><includesPharmacy>0</includesPharmacy>` +
   `<typeOfAttendance>EAE</typeOfAttendance><serviceOutcome>DISC</serviceOutcome>` +
   `<dateOfService>${xmlEscape(dateOnly(attendance.createdAt))}</dateOfService>` +
   `<specialtyAttended>INVE</specialtyAttended>${investigationXml}` +
   `<referralInfo><claimCheckCode/><facilityID/><facilityName/></referralInfo>` +
   `</claim></claims>`;
 res.setHeader("Content-Type", "application/xml; charset=utf-8");
 res.setHeader("Content-Disposition", `attachment; filename="${attendance.claimId}.xml"`);
 res.send(xml);
}));

api.get("/nhia/claims/export", requireRole("admin"), asyncRoute(async (req, res) => {
  const from = typeof req.query.from === "string" && req.query.from
    ? new Date(`${req.query.from}T00:00:00Z`) : null;
  const to = typeof req.query.to === "string" && req.query.to
    ? exclusiveEndDate(req.query.to) : null;
  if (from && Number.isNaN(from.getTime())) return res.status(400).json({ error: "The from date is invalid" });
  if (to && Number.isNaN(to.getTime())) return res.status(400).json({ error: "The to date is invalid" });
  if (from && to && from > to) return res.status(400).json({ error: "The from date cannot be after the to date" });

  const conditions: any[] = [];
  if (from) conditions.push(gte(labOrders.createdAt, from));
  if (to) conditions.push(sql`${labOrders.createdAt} < ${to}`);
  conditions.push(eq(labOrders.isInsured, true));
  const attendanceRows = await db.select({
    id: labOrders.id,
    claimId: labOrders.claimId,
    claimCheckCode: labOrders.claimCheckCode,
    patientId: labOrders.patientId,
    createdAt: labOrders.createdAt,
  }).from(labOrders)
    .innerJoin(patients, eq(labOrders.patientId, patients.id))
    .where(and(...conditions))
    .orderBy(asc(labOrders.createdAt));
  const profile = (await db.select().from(laboratoryProfiles).limit(1))[0];

  const visitCounts = new Map<string, number>();
  for (const attendance of attendanceRows) {
    const key = `${attendance.patientId}:${dateOnly(attendance.createdAt)}`;
    visitCounts.set(key, (visitCounts.get(key) || 0) + 1);
  }

  const claims = await Promise.all(attendanceRows.map(async (attendance) => {
    const patient = await db.query.patients.findFirst({ where: eq(patients.id, attendance.patientId) });
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, attendance.id));
    let physicianId = "";
    if (items.length) {
      const itemIds = items.map((item) => item.id);
      const entries = await db.select().from(resultEntries)
        .where(sql`${resultEntries.orderItemId} in ${itemIds}`)
        .orderBy(asc(resultEntries.enteredAt), asc(resultEntries.id))
        .limit(1);
      physicianId = entries[0]?.enteredBy || "";
    }

    const investigationRows = await Promise.all(items.map(async (item) => {
      const investigation = await db.query.investigations.findFirst({
        where: eq(investigations.id, item.investigationId),
      });
      return {
        serviceDate: dateOnly(attendance.createdAt),
        gdrgCode: investigation?.gdrgCode || investigation?.nhiaCode || "",
      };
    }));

    const dob = patient?.dateOfBirth ? dateOnly(patient.dateOfBirth) : "";
    const gender = (patient?.gender || "").trim().toUpperCase();
    const normalizedGender = gender.startsWith("M") ? "M" : gender.startsWith("F") ? "F" : gender;
    const serviceDate = dateOnly(attendance.createdAt);
    const visitCount = visitCounts.get(`${attendance.patientId}:${serviceDate}`) || 1;
    const repeatedDates = Array.from({ length: visitCount }, () => serviceDate);
    const investigationXml = investigationRows.map((investigation) =>
      `<investigation><serviceDate>${xmlEscape(investigation.serviceDate)}</serviceDate><gdrgCode>${xmlEscape(investigation.gdrgCode)}</gdrgCode></investigation>`
    ).join("");

    return `<claim>` +
      `<claimID>${xmlEscape(attendance.claimId)}</claimID>` +
      `<claimCheckCode>${xmlEscape(attendance.claimCheckCode)}</claimCheckCode>` +
      `<preAuthorizationCodes>${xmlEscape(profile?.preAuthorizationCodes || "")}</preAuthorizationCodes>` +
      `<physicianID>${xmlEscape(physicianId)}</physicianID>` +
      `<memberNo>${xmlEscape(patient?.nhisNumber)}</memberNo>` +
      `<cardSerialNo/>` +
      `<surname>${xmlEscape(patient?.lastName)}</surname>` +
      `<otherNames>${xmlEscape(patient?.firstName)}</otherNames>` +
      `<dateOfBirth>${xmlEscape(dob)}</dateOfBirth>` +
      `<gender>${xmlEscape(normalizedGender)}</gender>` +
      `<hospitalRecNo>${xmlEscape(patient?.patientNumber)}</hospitalRecNo>` +
      `<isDependant>${isUnderThreeMonths(patient?.dateOfBirth || null, attendance.createdAt) ? "1" : "0"}</isDependant>` +
      `<typeOfService>DIA</typeOfService>` +
      `<isUnbundled>1</isUnbundled>` +
      `<includesPharmacy>0</includesPharmacy>` +
      `<typeOfAttendance>EAE</typeOfAttendance>` +
      `<serviceOutcome>DISC</serviceOutcome>` +
      repeatedDates.map((date) => `<dateOfService>${xmlEscape(date)}</dateOfService>`).join("") +
      `<specialtyAttended>INVE</specialtyAttended>` +
      investigationXml +
      `<referralInfo><claimCheckCode/><facilityID/><facilityName/></referralInfo>` +
      `</claim>`;
  }));

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<claims>${claims.join("")}</claims>`;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="nhia-claims-${req.query.from}-${req.query.to}.xml"`);
  res.send(xml);
}));

api.post("/nhia/claims", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({
    claimPeriodStart: z.iso.datetime(),
    claimPeriodEnd: z.iso.datetime(),
  }).parse(req.body);
  const start = new Date(body.claimPeriodStart);
  const end = normalizeExclusiveClaimEnd(new Date(body.claimPeriodEnd));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return res.status(400).json({ error: "The claim period contains an invalid date" });
  }
  if (start >= end) {
    return res.status(400).json({ error: "The claim period end must be after the start" });
  }
  const batchFacility = (await db.select().from(facilities).orderBy(asc(facilities.name)).limit(1))[0];
  if (!batchFacility) return res.status(400).json({ error: "At least one facility is required" });
  const eligibleOrders = await db.select().from(labOrders).where(and(
    gte(labOrders.createdAt, start),
    lt(labOrders.createdAt, end),
  ));
  const profile = (await db.select().from(laboratoryProfiles).limit(1))[0];
  const nhiaPayload = await Promise.all(eligibleOrders.map(async (order) => {
    const patient = await db.query.patients.findFirst({ where: eq(patients.id, order.patientId) });
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    let physicianId = "";
    if (items.length) {
      const entries = await db.select().from(resultEntries)
        .where(sql`${resultEntries.orderItemId} in ${items.map((item) => item.id)}`)
        .orderBy(asc(resultEntries.enteredAt), asc(resultEntries.id))
        .limit(1);
      physicianId = entries[0]?.enteredBy || "";
    }
    return {
      orderNumber: order.orderNumber,
      claimId: order.claimId,
      claimCheckCode: order.claimCheckCode || "",
      preAuthorizationCodes: profile?.preAuthorizationCodes || "",
      physicianId,
      nhisNumber: patient?.nhisNumber ?? null,
      patientName: `${patient?.firstName ?? ""} ${patient?.lastName ?? ""}`.trim(),
      surname: patient?.lastName || "",
      otherNames: patient?.firstName || "",
      dateOfBirth: patient?.dateOfBirth ? dateOnly(patient.dateOfBirth) : "",
      gender: (patient?.gender || "").toUpperCase().startsWith("F") ? "F"
        : (patient?.gender || "").toUpperCase().startsWith("M") ? "M"
        : patient?.gender || "",
      hospitalRecNo: patient?.patientNumber || "",
      isDependant: patient?.dateOfBirth ? (isUnderThreeMonths(patient.dateOfBirth, order.createdAt) ? 1 : 0) : 0,
      typeOfService: "DIA",
      isUnbundled: 1,
      includesPharmacy: 0,
      typeOfAttendance: "EAE",
      serviceOutcome: "DISC",
      dateOfService: dateOnly(order.createdAt),
      specialtyAttended: "INVE",
      investigations: await Promise.all(items.map(async (item) => {
        const investigation = await db.query.investigations.findFirst({ where: eq(investigations.id, item.investigationId) });
        return {
          serviceDate: dateOnly(order.createdAt),
          gdrgCode: investigation?.gdrgCode || investigation?.nhiaCode || "",
          nhiaCode: investigation?.nhiaCode ?? null,
          name: investigation?.name,
          amount: investigation ? coveredInvestigationCost(investigation).toFixed(2) : "0.00",
        };
      })),
    };
  }));
  const total = nhiaPayload.reduce((sum, claim) => sum + claim.investigations.reduce((itemSum, item) => itemSum + numberValue(item.amount), 0), 0);
  const [created] = await db.insert(nhiaClaims).values({
    claimNumber: prefixNumber("NHIA"),
    facilityId: batchFacility.id,
    claimPeriodStart: start,
    claimPeriodEnd: end,
    payload: nhiaPayload,
    totalAmount: total.toFixed(2),
    createdBy: req.appUser!.id,
  }).returning();
  res.status(201).json(created);
}));

api.get("/nhia/claims", requireRole("admin"), asyncRoute(async (_req, res) => {
  res.json(await db.select().from(nhiaClaims).orderBy(desc(nhiaClaims.createdAt)));
}));

api.patch("/nhia/claims/:id/status", requireRole("admin"), asyncRoute(async (req, res) => {
  const body = z.object({ status: z.enum(["draft", "submitted", "accepted", "rejected", "paid"]) }).parse(req.body);
  const [updated] = await db.update(nhiaClaims).set({
    status: body.status,
    submittedAt: body.status === "submitted" ? new Date() : undefined,
  }).where(eq(nhiaClaims.id, String(req.params.id))).returning();
  if (!updated) return res.status(404).json({ error: "Claim not found" });
  res.json(updated);
}));
