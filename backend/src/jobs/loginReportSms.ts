import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { isIP } from "node:net";

import { db } from "../db/index.js";
import {
  branches,
  staffProfiles,
  systemActivities,
  laboratoryProfiles,
} from "../db/schema.js";

const BULKSMSGH_API_KEY = process.env.BULKSMSGH_API_KEY;
const SENDER_ID = process.env.SENDER_ID;
const SMS_BASE = process.env.SMS_BASE || "https://clientlogin.bulksmsgh.com";
const SMS_TIMEOUT_MS = Number(process.env.SMS_TIMEOUT_MS) || 10000;
const DEFAULT_LOGIN_SMS_THROTTLE_MINUTES = 10;

const resolveLoginSmsThrottleMinutes = () => {
  const raw = Number.parseInt(
    String(process.env.LOGIN_REPORT_SMS_THROTTLE_MINUTES ?? ""),
    10,
  );
  if (!Number.isFinite(raw) || raw < 1) {
    return DEFAULT_LOGIN_SMS_THROTTLE_MINUTES;
  }
  return raw;
};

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

const redactSmsUrl = (value: string) =>
  value.replace(/([?&](?:key|api[_-]?key)=)[^&]+/gi, "$1[redacted]");

const normalizeSmsMessage = (value: unknown) => {
  if (typeof value !== "string") return "SMS sending failed.";
  const trimmed = value.trim();
  if (!trimmed) return "SMS sending failed.";

  if (/queued|success|sent|ok/i.test(trimmed)) {
    return trimmed;
  }

  if (/invalid.*number|recipient/i.test(trimmed)) {
    return "Recipient number is invalid.";
  }

  if (/insufficient|credit/i.test(trimmed)) {
    return "Insufficient SMS credits.";
  }

  if (/scheduled|pending/i.test(trimmed)) {
    return "Message scheduled for later delivery.";
  }

  return trimmed;
};

const mapCodeToMessage = (code: number): string => {
  switch (code) {
    case 1000:
      return "Message submitted successfully.";
    case 1002:
      return "SMS sending failed.";
    case 1003:
      return "Insufficient balance.";
    case 1004:
      return "Invalid API key.";
    case 1005:
      return "Invalid phone number.";
    case 1006:
      return "Invalid sender id (max 11 chars).";
    case 1007:
      return "Message scheduled for later delivery.";
    case 1008:
      return "Message body is empty.";
    default:
      return "Unknown response code.";
  }
};

const isSuccessfulSmsResponse = (text: string, responseOk: boolean) => {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return responseOk;

  if (/^(1000|1007)$/.test(normalized)) return true;

  if (
    /^(?:\d+[:\-\s]+)?(?:success|submitted|scheduled|queued|accepted|sent)\b/.test(
      normalized,
    )
  ) {
    return true;
  }

  if (/failed|invalid|error|insufficient|rejected|empty/i.test(normalized)) {
    return false;
  }

  return responseOk;
};

const sendSmsMessage = async (to: string, message: string) => {
  if (!BULKSMSGH_API_KEY) {
    return { success: false, message: "SMS API key not configured." } as const;
  }

  const qs = new URLSearchParams({
    key: BULKSMSGH_API_KEY,
    to,
    msg: message,
    sender_id: SENDER_ID || "",
  });

  const url = `${SMS_BASE}/smsapi?${qs.toString()}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SMS_TIMEOUT_MS);

  try {
    const response = await fetch(url, { signal: controller.signal });
    const text = await response.text();
    const trimmed = text.trim();
    const normalizedMessage = normalizeSmsMessage(text);

    if (/^\d+$/.test(trimmed)) {
      const code = Number.parseInt(trimmed, 10);
      const mappedMessage = mapCodeToMessage(code);
      const success = code === 1000 || code === 1007;
      return {
        success,
        status: response.status,
        message: mappedMessage,
        code,
        raw: text,
      } as const;
    }

    if (!response.ok) {
      return {
        success: false,
        status: response.status,
        message: normalizedMessage,
      } as const;
    }

    const success = isSuccessfulSmsResponse(text, response.ok);
    if (!success) {
      return {
        success: false,
        status: response.status,
        message: normalizedMessage,
        raw: text,
      } as const;
    }

    return {
      success: true,
      status: response.status,
      message: normalizedMessage,
      raw: text,
    } as const;
  } catch (error) {
    const err = error as Error;
    console.error("Login report SMS sending failed", {
      url: redactSmsUrl(url),
      message: err?.message,
    });
    return { success: false, message: "SMS sending failed" } as const;
  } finally {
    clearTimeout(timeout);
  }
};

type LoginSmsInput = {
  userId: string;
  userName: string;
  userEmail: string;
  role: "sale_staff" | "supervisor" | "admin";
  ipAddress?: string | null;
  loginAt?: Date;
};

type LoginSmsDispatchResult = {
  sent: boolean;
  recipient?: string;
  reason?: string;
};

type SmsSendResult = Awaited<ReturnType<typeof sendSmsMessage>>;

const isDefiniteProviderFailure = (sms: SmsSendResult) =>
  !sms.success && (typeof sms.status === "number" || typeof sms.code === "number");

const normalizeIpForAlert = (value: string | null | undefined) => {
  const trimmed = value?.trim();
  if (!trimmed) return "N/A";
  return isIP(trimmed) ? trimmed : "N/A";
};

const toRoleLabel = (role: LoginSmsInput["role"]) => {
  if (role === "admin") return "Administrator";
  if (role === "supervisor") return "Supervisor";
  return "Sales Staff";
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
  const lines = [
    "Login Activity Alert",
    "-----------------------------",
    `User: ${userName}`,
    `Email: ${userEmail}`,
    `Role: ${roleLabel}`,
    `Branch: ${branchName}`,
    `IP: ${ipAddress}`,
    `Login Time: ${formatLoginTimestamp(loginAt)}`,
    "-----------------------------",
    "Encarta Business Management Suite",
  ];

  return lines.join("\n");
};

export const sendLoginReportSms = async (
  payload: LoginSmsInput,
): Promise<LoginSmsDispatchResult> => {
  const throttleMinutes = resolveLoginSmsThrottleMinutes();
  const loginAt = payload.loginAt ?? new Date();
  const throttleWindowStart = new Date(
    loginAt.getTime() - throttleMinutes * 60 * 1000,
  );

  const [settings] = await db
    .select({
      businessPhone: laboratoryProfiles.phone,
      sendUserLoginReport: laboratoryProfiles.sendUserLoginReport,
    })
    .from(laboratoryProfiles)
    .limit(1);

  if (!settings?.sendUserLoginReport) {
    return {
      sent: false,
      reason: "Login report SMS is disabled.",
    };
  }

  const businessPhone = settings?.businessPhone?.trim();
  if (!businessPhone) {
    return { sent: false, reason: "Business phone is missing." };
  }

  const recipient = normalizeGhanaPhone(businessPhone);
  if (!recipient) {
    console.error("Login report SMS skipped due to invalid business phone", {
      recipient: businessPhone,
      expectedFormat: "233XXXXXXXXX",
    });
    return { sent: false, reason: "Business phone is invalid." };
  }

  const [staffProfile] = await db
    .select({
      branchId: staffProfiles.branchId,
      branchName: branches.name,
    })
    .from(staffProfiles)
    .leftJoin(branches, eq(branches.id, staffProfiles.branchId))
    .where(eq(staffProfiles.userId, payload.userId))
    .limit(1);

  const branchName = staffProfile?.branchName ?? "All Branches";
  const roleLabel = toRoleLabel(payload.role);
  const safeEmail = payload.userEmail.trim() || "N/A";
  const safeIpAddress = normalizeIpForAlert(payload.ipAddress);

  const reservation = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${payload.userId}))`,
    );

    const [lastAlert] = await tx
      .select({
        id: systemActivities.id,
      })
      .from(systemActivities)
      .where(
        and(
          eq(systemActivities.userId, payload.userId),
          inArray(systemActivities.action, ["auth.login_sms.pending", "auth.login_sms.sent"]),
          gte(systemActivities.createdAt, throttleWindowStart),
        ),
      )
      .orderBy(desc(systemActivities.createdAt))
      .limit(1);

    if (lastAlert) {
      return null;
    }

    const [createdReservation] = await tx
      .insert(systemActivities)
      .values({
        userId: payload.userId,
        branchId: staffProfile?.branchId ?? null,
        entity: "staff_profile",
        entityId: null,
        action: "auth.login_sms.pending",
        description: `Login SMS pending for ${safeEmail}`,
        metadata: {
          userName: payload.userName,
          userEmail: safeEmail,
          role: payload.role,
          branchName,
          ipAddress: safeIpAddress,
          loginAt: loginAt.toISOString(),
          throttleMinutes,
        },
        ipAddress: safeIpAddress === "N/A" ? null : safeIpAddress,
      })
      .returning({
        id: systemActivities.id,
      });

    return createdReservation ?? null;
  });

  if (!reservation) {
    return {
      sent: false,
      reason: `Suppressed duplicate login SMS within ${throttleMinutes} minutes.`,
    };
  }

  const message = buildLoginReportMessage(
    payload.userName,
    safeEmail,
    roleLabel,
    branchName,
    safeIpAddress,
    loginAt,
  );
  const sms = await sendSmsMessage(recipient, message);

  if (!sms.success) {
    if (isDefiniteProviderFailure(sms)) {
      await db
        .delete(systemActivities)
        .where(
          and(
            eq(systemActivities.id, reservation.id),
            eq(systemActivities.action, "auth.login_sms.pending"),
          ),
        );
    }

    console.error("Login report SMS failed", {
      userId: payload.userId,
      recipient,
      reason: sms.message,
    });
    return { sent: false, recipient, reason: sms.message };
  }

  await db
    .update(systemActivities)
    .set({
      action: "auth.login_sms.sent",
      description: `Login SMS sent for ${safeEmail}`,
      metadata: {
        userName: payload.userName,
        userEmail: safeEmail,
        role: payload.role,
        branchName,
        ipAddress: safeIpAddress,
        loginAt: loginAt.toISOString(),
        throttleMinutes,
      },
    })
    .where(eq(systemActivities.id, reservation.id));

  return { sent: true, recipient };
};
