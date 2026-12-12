import { asc, eq } from "drizzle-orm";
import { isIP } from "node:net";

import { db } from "../db/index.js";
import { branches, laboratoryProfiles, userBranches } from "../db/schema.js";
import { sendSms } from "../lib/sms.js";

const normalizeGhanaPhone = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const digitsOnly = trimmed.replace(/\D/g, "");
  if (!digitsOnly) return null;

  if (digitsOnly.startsWith("233") && digitsOnly.length === 12) {
    return digitsOnly;
  }
  if (digitsOnly.startsWith("0") && digitsOnly.length === 10) {
    return `233${digitsOnly.slice(1)}`;
  }
  if (digitsOnly.length === 9) {
    return `233${digitsOnly}`;
  }
  return null;
};

const normalizeIpForAlert = (value: string | null | undefined) => {
  const trimmed = value?.trim();
  if (!trimmed) return "N/A";
  return isIP(trimmed) ? trimmed : "N/A";
};

type AppUserRole = "admin" | "frontdesk" | "account" | "technician" | "doctor";

type LoginSmsInput = {
  userId: string;
  userName: string;
  userEmail: string;
  role: AppUserRole;
  ipAddress?: string | null;
  loginAt?: Date;
};

type LoginSmsDispatchResult = {
  sent: boolean;
  recipient?: string;
  reason?: string;
};

const toRoleLabel = (role: AppUserRole) => {
  if (role === "admin") return "Administrator";
  if (role === "frontdesk") return "Front Desk";
  if (role === "account") return "Accounts";
  if (role === "technician") return "Technician";
  return "Doctor";
};

const formatLoginTimestamp = (date: Date) => {
  return date.toLocaleString("en-GB", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
};

const buildLoginReportMessage = (
  userName: string,
  userEmail: string,
  roleLabel: string,
  branchName: string,
  ipAddress: string,
  loginAt: Date,
) => {
  return [
    "Login Activity Alert",
    "-----------------------------",
    `User: ${userName}`,
    `Email: ${userEmail}`,
    `Role: ${roleLabel}`,
    `Branch: ${branchName}`,
    `IP: ${ipAddress}`,
    `Login Time: ${formatLoginTimestamp(loginAt)}`,
    "-----------------------------",
    "Encarta Lab Manager",
  ].join("\n");
};

const resolveBranchLabel = async (userId: string) => {
  const rows = await db.select({
    name: branches.name,
    code: branches.code,
  })
    .from(userBranches)
    .innerJoin(branches, eq(userBranches.branchId, branches.id))
    .where(eq(userBranches.userId, userId))
    .orderBy(asc(branches.name), asc(branches.code));

  if (rows.length === 0) return "Unassigned";
  return rows
    .map((row) => `${row.name}${row.code ? ` (${row.code})` : ""}`)
    .join(", ");
};

export const sendLoginReportSms = async (
  payload: LoginSmsInput,
): Promise<LoginSmsDispatchResult> => {
  const loginAt = payload.loginAt ?? new Date();
  const [settings] = await db
    .select({
      businessPhone: laboratoryProfiles.phone,
      sendUserLoginReport: laboratoryProfiles.sendUserLoginReport,
    })
    .from(laboratoryProfiles)
    .limit(1);

  if (!settings?.sendUserLoginReport) {
    return { sent: false, reason: "Login report SMS is disabled." };
  }

  const businessPhone = settings.businessPhone?.trim();
  if (!businessPhone) {
    return { sent: false, reason: "Business phone is missing." };
  }
  const recipient = normalizeGhanaPhone(businessPhone);
  if (!recipient) {
    return { sent: false, reason: "Business phone is invalid." };
  }

  const branchName = await resolveBranchLabel(payload.userId);
  const roleLabel = toRoleLabel(payload.role);
  const safeEmail = payload.userEmail.trim() || "N/A";
  const safeIpAddress = normalizeIpForAlert(payload.ipAddress);
  const message = buildLoginReportMessage(
    payload.userName,
    safeEmail,
    roleLabel,
    branchName,
    safeIpAddress,
    loginAt,
  );

  const sms = await sendSms({ to: recipient, msg: message });
  if (!sms.success) {
    return {
      sent: false,
      recipient,
      reason: sms.message || "SMS sending failed.",
    };
  }

  return { sent: true, recipient };
};
