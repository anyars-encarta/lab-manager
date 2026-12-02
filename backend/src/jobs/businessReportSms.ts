import { and, gte, lt, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { labOrders, laboratoryProfiles, payments } from "../db/schema.js";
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
    }).from(payments).where(and(...paymentConditions)),
  ]);

  return {
    totalOrders: orderRows.length,
    completed: orderRows.filter((row) => row.status === "completed").length,
    pending: orderRows.filter((row) =>
      row.status !== "completed" && row.status !== "cancelled"
    ).length,
    billed: orderRows.reduce((sum, row) => sum + Number(row.totalAmount || 0), 0),
    collected: orderRows.reduce((sum, row) => sum + Number(row.paidAmount || 0), 0),
    paymentCollected: paymentRows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
  };
};

const loadRecipient = async () => {
  const [profile] = await db.select({
    name: laboratoryProfiles.name,
    phone: laboratoryProfiles.phone,
    currency: laboratoryProfiles.currency,
  }).from(laboratoryProfiles).limit(1);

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
  recipient?: string;
  reason?: string;
};

export const sendDailyBusinessReport = async (
  referenceDate: Date = new Date(),
): Promise<ReportDispatchResult> => {
  const context = await loadRecipient();
  if ("error" in context) return { sent: false, reason: context.error };

  const reportDate = new Date(referenceDate);
  reportDate.setUTCDate(reportDate.getUTCDate() - 1);
  const start = startOfUtcDay(reportDate);
  const end = endOfUtcDay(reportDate);
  const metrics = await getReportMetrics(start, end);

  const message = [
    "Daily Laboratory Summary",
    `${context.laboratoryName} | ${formatDate(reportDate)}`,
    `Total Orders: ${metrics.totalOrders}`,
    `Completed: ${metrics.completed}`,
    `Pending: ${metrics.pending}`,
    `Billed: ${formatMoney(metrics.billed, context.currency)}`,
    `Collected: ${formatMoney(metrics.paymentCollected, context.currency)}`,
  ].join("\n");

  const sms = await sendSms({ to: context.recipient, msg: message });
  if (!sms.success) {
    return { sent: false, recipient: context.recipient, reason: sms.message };
  }
  return { sent: true, recipient: context.recipient };
};

export const sendWeeklyBusinessReport = async (
  referenceDate: Date = new Date(),
): Promise<ReportDispatchResult> => {
  const context = await loadRecipient();
  if ("error" in context) return { sent: false, reason: context.error };

  const periodEnd = endOfUtcDay(referenceDate);
  const periodStart = startOfUtcDay(referenceDate);
  periodStart.setUTCDate(periodStart.getUTCDate() - 6);
  const metrics = await getReportMetrics(periodStart, periodEnd);

  const message = [
    "Weekly Laboratory Summary",
    `${context.laboratoryName} | ${formatDate(periodStart)}-${formatDate(referenceDate)}`,
    `Total Orders: ${metrics.totalOrders}`,
    `Completed: ${metrics.completed}`,
    `Pending: ${metrics.pending}`,
    `Billed: ${formatMoney(metrics.billed, context.currency)}`,
    `Collected: ${formatMoney(metrics.paymentCollected, context.currency)}`,
  ].join("\n");

  const sms = await sendSms({ to: context.recipient, msg: message });
  if (!sms.success) {
    return { sent: false, recipient: context.recipient, reason: sms.message };
  }
  return { sent: true, recipient: context.recipient };
};
