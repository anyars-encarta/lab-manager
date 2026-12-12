import { and, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { branches, labOrders, laboratoryProfiles, payments } from "../db/schema.js";
import { sendSms } from "../lib/sms.js";

const normalizeGhanaPhone = (value: string) => {
  const digits = value.trim().replace(/\D/g, "");
  if (digits.startsWith("233") && digits.length === 12) return digits;
  if (digits.startsWith("0") && digits.length === 10) return `233${digits.slice(1)}`;
  if (digits.length === 9) return `233${digits}`;
  return null;
};

const formatDate = (date: Date) =>
  date.toLocaleDateString("en-GH", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });

const startOfUtcDay = (date: Date) => {
  const value = new Date(date);
  value.setUTCHours(0, 0, 0, 0);
  return value;
};

const endOfUtcDay = (date: Date) => {
  const value = new Date(date);
  value.setUTCHours(23, 59, 59, 999);
  return value;
};

const toTwoDigits = (value: number) => String(value).padStart(2, "0");

const getReportMetrics = async (periodStart: Date, periodEnd: Date) => {
  const orderConditions = [
    gte(labOrders.createdAt, periodStart),
    lt(labOrders.createdAt, periodEnd),
  ];
  const paymentConditions = [
    gte(payments.receivedAt, periodStart),
    lt(payments.receivedAt, periodEnd),
  ];

  const [orderRows, paymentRows] = await Promise.all([
    db.select({
      status: labOrders.status,
      totalAmount: labOrders.totalAmount,
      paidAmount: labOrders.paidAmount,
    }).from(labOrders).where(and(...orderConditions)),
    db.select({
      amount: payments.amount,
      method: payments.method,
      branchId: sql<string>`coalesce(${labOrders.branchId}::text, '__unassigned__')`,
      branchName: sql<string>`coalesce(${branches.name}, 'Unassigned')`,
      branchCode: sql<string>`coalesce(${branches.code}, '')`,
    }).from(payments)
      .innerJoin(labOrders, eq(payments.orderId, labOrders.id))
      .leftJoin(branches, eq(labOrders.branchId, branches.id))
      .where(and(...paymentConditions)),
  ]);

  const paymentTotals = {
    cash: 0,
    mobileMoney: 0,
    card: 0,
    bank: 0,
    insurance: 0,
    other: 0,
  };
  const branchMap = new Map<string, { branchName: string; branchCode: string; amount: number }>();
  for (const payment of paymentRows) {
    const amount = Number(payment.amount || 0);
    if (payment.method === "cash") paymentTotals.cash += amount;
    else if (payment.method === "mobile_money") paymentTotals.mobileMoney += amount;
    else if (payment.method === "card") paymentTotals.card += amount;
    else if (payment.method === "bank") paymentTotals.bank += amount;
    else if (payment.method === "insurance") paymentTotals.insurance += amount;
    else paymentTotals.other += amount;
    const current = branchMap.get(payment.branchId) || {
      branchName: payment.branchName,
      branchCode: payment.branchCode || "",
      amount: 0,
    };
    current.amount += amount;
    branchMap.set(payment.branchId, current);
  }
  const branchTotals = Array.from(branchMap.values())
    .map((branch) => ({
      branchName: branch.branchCode
        ? `${branch.branchName} (${branch.branchCode})`
        : branch.branchName,
      amount: branch.amount,
    }))
    .sort((a, b) => b.amount - a.amount);
  const totalSales = paymentRows.reduce(
    (sum, row) => sum + Number(row.amount || 0),
    0,
  );

  return {
    totalOrders: orderRows.length,
    completed: orderRows.filter((row) => row.status === "completed").length,
    pending: orderRows.filter((row) =>
      row.status !== "completed" && row.status !== "cancelled"
    ).length,
    billed: orderRows.reduce((sum, row) => sum + Number(row.totalAmount || 0), 0),
    collected: orderRows.reduce((sum, row) => sum + Number(row.paidAmount || 0), 0),
    totalSales,
    branchTotals,
    paymentTotals,
  };
};

const loadRecipient = async () => {
  const [profile] = await db.select({
    name: laboratoryProfiles.name,
    phone: laboratoryProfiles.phone,
    currency: laboratoryProfiles.currency,
    sendDailyAndWeeklyReports: laboratoryProfiles.sendDailyAndWeeklyReports,
  }).from(laboratoryProfiles).limit(1);

  if (!profile?.sendDailyAndWeeklyReports) {
    return { error: "Daily and weekly report SMS is disabled." } as const;
  }

  if (!profile?.phone) {
    return { error: "Laboratory facility phone is missing." } as const;
  }

  const recipient = normalizeGhanaPhone(profile.phone);
  if (!recipient) {
    return { error: "Laboratory facility phone is invalid." } as const;
  }

  return {
    recipient,
    laboratoryName: profile.name || "Laboratory",
    currency: profile.currency || "GHS",
  } as const;
};

const formatMoney = (value: number, currency: string) =>
  `${currency.toUpperCase()} ${value.toFixed(2)}`;

type ReportDispatchResult = {
  sent: boolean;
  skipped?: boolean;
  recipient?: string;
  reason?: string;
};

export const sendDailyBusinessReport = async (
  referenceDate: Date = new Date(),
): Promise<ReportDispatchResult> => {
  const context = await loadRecipient();
  if ("error" in context) return { sent: false, skipped: true, reason: context.error };

  const reportDate = new Date(referenceDate);
  reportDate.setUTCDate(reportDate.getUTCDate() - 1);
  const start = startOfUtcDay(reportDate);
  const end = endOfUtcDay(reportDate);
  const metrics = await getReportMetrics(start, end);

  const lines = [
    "Daily Laboratory Summary",
    `Date: ${formatDate(reportDate)}`,
    `${context.laboratoryName}`,
    "-----------------------------",
    `Total Collections: ${formatMoney(metrics.totalSales, context.currency)}`,
    ...metrics.branchTotals.map(
      (branch) =>
        `${branch.branchName}: ${formatMoney(branch.amount, context.currency)}`,
    ),
    "",
    "Total Payment Methods:",
    `- Cash: ${formatMoney(metrics.paymentTotals.cash, context.currency)}`,
    `- Mobile Money: ${formatMoney(metrics.paymentTotals.mobileMoney, context.currency)}`,
    `- Card: ${formatMoney(metrics.paymentTotals.card, context.currency)}`,
    `- Bank: ${formatMoney(metrics.paymentTotals.bank, context.currency)}`,
    `- Insurance: ${formatMoney(metrics.paymentTotals.insurance, context.currency)}`,
    `- Other: ${formatMoney(metrics.paymentTotals.other, context.currency)}`,
    "",
    `Total Orders: ${toTwoDigits(metrics.totalOrders)}`,
    `Completed Orders: ${toTwoDigits(metrics.completed)}`,
    `Pending Orders: ${toTwoDigits(metrics.pending)}`,
    "-----------------------------",
    "Thank you for using Encarta Lab Manager",
  ].join("\n");

  const sms = await sendSms({ to: context.recipient, msg: lines });
  if (!sms.success) {
    return { sent: false, recipient: context.recipient, reason: sms.message };
  }
  return { sent: true, recipient: context.recipient };
};

export const sendWeeklyBusinessReport = async (
  referenceDate: Date = new Date(),
): Promise<ReportDispatchResult> => {
  const context = await loadRecipient();
  if ("error" in context) return { sent: false, skipped: true, reason: context.error };

  const periodEnd = endOfUtcDay(referenceDate);
  const periodStart = startOfUtcDay(referenceDate);
  periodStart.setUTCDate(periodStart.getUTCDate() - 6);
  const metrics = await getReportMetrics(periodStart, periodEnd);

  const lines = [
    "Weekly Laboratory Summary",
    `Date: ${formatDate(periodStart)}-${formatDate(referenceDate)}`,
    `${context.laboratoryName}`,
    "-----------------------------",
    `Total Collections: ${formatMoney(metrics.totalSales, context.currency)}`,
    ...metrics.branchTotals.map(
      (branch) =>
        `${branch.branchName}: ${formatMoney(branch.amount, context.currency)}`,
    ),
    "",
    "Total Payment Methods:",
    `- Cash: ${formatMoney(metrics.paymentTotals.cash, context.currency)}`,
    `- Mobile Money: ${formatMoney(metrics.paymentTotals.mobileMoney, context.currency)}`,
    `- Card: ${formatMoney(metrics.paymentTotals.card, context.currency)}`,
    `- Bank: ${formatMoney(metrics.paymentTotals.bank, context.currency)}`,
    `- Insurance: ${formatMoney(metrics.paymentTotals.insurance, context.currency)}`,
    `- Other: ${formatMoney(metrics.paymentTotals.other, context.currency)}`,
    "",
    `Total Orders: ${toTwoDigits(metrics.totalOrders)}`,
    `Completed Orders: ${toTwoDigits(metrics.completed)}`,
    `Pending Orders: ${toTwoDigits(metrics.pending)}`,
    "-----------------------------",
    "Thank you for using Encarta Lab Manager",
  ].join("\n");

  const sms = await sendSms({ to: context.recipient, msg: lines });
  if (!sms.success) {
    return { sent: false, recipient: context.recipient, reason: sms.message };
  }
  return { sent: true, recipient: context.recipient };
};
