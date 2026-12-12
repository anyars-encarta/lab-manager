/* eslint-disable @typescript-eslint/no-explicit-any */

import { fetchWithTimeout, parseBoundedTimeoutMs, UpstreamTimeoutError } from "./upstream.js";


// BulkSMSGH response codes mapping
export enum BulkSMSGHCode {
  MessageSubmitted = 1000,
  SendingFailed = 1002,
  InsufficientBalance = 1003,
  InvalidApiKey = 1004,
  InvalidPhoneNumber = 1005,
  InvalidSenderId = 1006,
  MessageScheduled = 1007,
  EmptyMessage = 1008,
}

export type SendSmsResult = {
  success: boolean;
  code: BulkSMSGHCode | number;
  raw?: string;
  message?: string;
  retryable?: boolean;
};

export type SmsBalanceResult = {
  success: boolean;
  raw?: any;
  balance?: number | string;
  message?: string;
  retryable?: boolean;
};

export type SendEmailResult = {
  success: boolean;
  code: string;
  raw?: unknown;
  providerMessageId?: string | undefined;
  message?: string;
  retryable?: boolean;
};

export type EmailAttachmentInput = {
  filename: string;
  contentType: string;
  contentBase64: string;
};

export type SendSmsAndEmailResult = {
  sms?: SendSmsResult;
  email?: SendEmailResult | undefined;
};

// Use server-only env vars for secrets
const SMS_KEY = process.env.BULKSMSGH_API_KEY;
const SENDER_ID = process.env.SENDER_ID ?? process.env.BULKSMSGH_SENDER_ID;
const SMS_BASE = process.env.SMS_BASE ?? process.env.BULKSMSGH_BASE_URL ?? process.env.NEXT_PUBLIC_SMS_BASE ?? "https://clientlogin.bulksmsgh.com";
const SMS_TIMEOUT_MS = parseBoundedTimeoutMs(process.env.SMS_TIMEOUT_MS ?? process.env.BULKSMSGH_TIMEOUT_MS);
const EMAIL_TIMEOUT_MS = parseBoundedTimeoutMs(process.env.RESEND_TIMEOUT_MS ?? process.env.EMAIL_TIMEOUT_MS);
const normalizeResendEndpoint = (value?: string) => {
  const fallback = "https://api.resend.com/emails";
  const raw = value?.trim();
  if (!raw) return fallback;

  const withoutTrailingSlash = raw.replace(/\/+$/, "");
  if (withoutTrailingSlash.endsWith("/emails")) {
    return withoutTrailingSlash;
  }

  return `${withoutTrailingSlash}/emails`;
};

const RESEND_API_BASE_URL = normalizeResendEndpoint(process.env.RESEND_API_BASE_URL);
const RESEND_API_KEY = process.env.RESEND_API_KEY?.trim() || "";
const RESEND_FROM_NAME =
  process.env.RESEND_FROM_NAME?.trim() ||
  process.env.NEXT_PUBLIC_RESEND_FROM_NAME?.trim() ||
  "";
const RESEND_FROM_EMAIL =
  process.env.RESEND_FROM_EMAIL?.trim() ||
  process.env.NEXT_PUBLIC_RESEND_FROM_EMAIL?.trim() ||
  "";

const getResendFromValue = () => {
  if (!RESEND_FROM_NAME) return RESEND_FROM_EMAIL;

  // RFC-friendly quoted display name preserves spaces/special characters.
  const safeName = RESEND_FROM_NAME.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${safeName}" <${RESEND_FROM_EMAIL}>`;
};

function mapCodeToMessage(code: number) {
  switch (code) {
    case BulkSMSGHCode.MessageSubmitted:
      return "Message submitted successfully.";
    case BulkSMSGHCode.SendingFailed:
      return "SMS sending failed.";
    case BulkSMSGHCode.InsufficientBalance:
      return "Insufficient balance.";
    case BulkSMSGHCode.InvalidApiKey:
      return "Invalid API key.";
    case BulkSMSGHCode.InvalidPhoneNumber:
      return "Invalid phone number.";
    case BulkSMSGHCode.InvalidSenderId:
      return "Invalid sender id (max 11 chars).";
    case BulkSMSGHCode.MessageScheduled:
      return "Message scheduled for later delivery.";
    case BulkSMSGHCode.EmptyMessage:
      return "Message body is empty.";
    default:
      return "Unknown response code.";
  }
}

const normalizeSmsProviderMessage = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return "SMS provider returned an empty response.";
  if (/invalid.*number|recipient/i.test(trimmed)) return "Invalid phone number.";
  if (/insufficient|credit|balance/i.test(trimmed)) return "Insufficient balance.";
  if (/scheduled|pending/i.test(trimmed)) return "Message scheduled for later delivery.";
  return trimmed;
};

const parseProviderCode = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  const match = trimmed.match(/^(\d{4})\b/);
  if (!match) return null;
  return Number.parseInt(match[1], 10);
};

const isSuccessfulSmsResponse = (text: string, responseOk: boolean) => {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return responseOk;
  if (/^(1000|1007)(?:\b|[:\-\s])/.test(normalized)) return true;
  if (/^(?:\d+[:\-\s]+)?(?:success|submitted|scheduled|queued|accepted|sent)\b/.test(normalized)) {
    return true;
  }
  if (/failed|invalid|error|insufficient|rejected|empty/i.test(normalized)) {
    return false;
  }
  return responseOk;
};

export const sendSms = async (opts: {
  to: string | string[]; // single or multiple recipients
  msg: string;
}): Promise<SendSmsResult> => {
  if (!SMS_KEY) return { success: false, code: 0, message: "Missing API key" };
  
  const toParam = Array.isArray(opts.to) ? opts.to.join(",") : opts.to;
  const qs = new URLSearchParams({
    key: SMS_KEY,
    to: toParam,
    msg: opts.msg,
  });

  if (SENDER_ID) qs.set("sender_id", SENDER_ID);
  
  const url = `${SMS_BASE}/smsapi?${qs.toString()}`;

  try {
    const res = await fetchWithTimeout(url, {
      method: "GET",
      timeoutMs: SMS_TIMEOUT_MS,
      timeoutMessage: "SMS provider request timed out. Please retry shortly.",
    });

    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      return {
        success: false,
        code: 0,
        raw,
        message: `SMS provider request failed with status ${res.status}.`,
        retryable: res.status >= 500 || res.status === 429,
      };
    }

    const text = await res.text();

    // BulkSMSGH appears to return numeric response codes or plain text.
    const parsedCode = parseProviderCode(text);
    if (parsedCode != null) {
      const message = mapCodeToMessage(parsedCode);
      return {
        success: parsedCode === BulkSMSGHCode.MessageSubmitted || parsedCode === BulkSMSGHCode.MessageScheduled,
        code: parsedCode,
        raw: text,
        message,
        retryable: parsedCode === BulkSMSGHCode.SendingFailed,
      };
    }

    const message = normalizeSmsProviderMessage(text);
    const success = isSuccessfulSmsResponse(text, res.ok);
    if (success) {
      return {
        success: true,
        code: BulkSMSGHCode.MessageSubmitted,
        raw: text,
        message,
        retryable: false,
      };
    }

    return {
      success: false,
      code: BulkSMSGHCode.SendingFailed,
      raw: text,
      message,
      retryable: false,
    };
  } catch (e: unknown) {
    if (e instanceof UpstreamTimeoutError) {
      return {
        success: false,
        code: 0,
        raw: String(e),
        message: e.message,
        retryable: true,
      };
    }

    return {
      success: false,
      code: 0,
      raw: String(e),
      message: e instanceof Error ? e.message : String(e),
    };
  }
};

export const sendEmail = async (opts: {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachmentInput[];
}): Promise<SendEmailResult> => {
  if (!RESEND_API_KEY || !RESEND_FROM_EMAIL) {
    return {
      success: false,
      code: "EMAIL_NOT_CONFIGURED",
      message: "Email provider is not configured.",
      retryable: false,
    };
  }

  try {
    const recipients = Array.isArray(opts.to) ? opts.to : [opts.to];
    const resendAttachments = opts.attachments?.map((attachment) => ({
      filename: attachment.filename,
      content: attachment.contentBase64,
      content_type: attachment.contentType,
    }));

    const response = await fetchWithTimeout(RESEND_API_BASE_URL, {
      method: "POST",
      timeoutMs: EMAIL_TIMEOUT_MS,
      timeoutMessage: "Email provider request timed out. Please retry shortly.",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: getResendFromValue(),
        to: recipients,
        subject: opts.subject,
        text: opts.text,
        html: opts.html,
        attachments: resendAttachments,
      }),
    });

    const raw = await response.json().catch(() => null);
    if (!response.ok) {
      const providerMessage =
        raw && typeof raw === "object"
          ? (typeof (raw as { message?: unknown }).message === "string"
              ? (raw as { message: string }).message
              : typeof (raw as { error?: unknown }).error === "string"
                ? (raw as { error: string }).error
                : null)
          : null;
      return {
        success: false,
        code: `EMAIL_HTTP_${response.status}`,
        raw,
        message: providerMessage
          ? `Email provider error (${response.status}): ${providerMessage}`
          : `Email provider request failed with status ${response.status}.`,
        retryable: response.status >= 500 || response.status === 429,
      };
    }

    return {
      success: true,
      code: "EMAIL_SENT",
      raw,
      providerMessageId:
        raw && typeof raw === "object" && "id" in raw && typeof (raw as { id?: unknown }).id === "string"
          ? (raw as { id: string }).id
          : undefined,
      message: "Email sent",
      retryable: false,
    };
  } catch (e: unknown) {
    if (e instanceof UpstreamTimeoutError) {
      return {
        success: false,
        code: "EMAIL_TIMEOUT",
        raw: String(e),
        message: e.message,
        retryable: true,
      };
    }

    return {
      success: false,
      code: "EMAIL_NETWORK_ERROR",
      raw: String(e),
      message: e instanceof Error ? e.message : String(e),
      retryable: true,
    };
  }
};

export const sendSmsAndEmail = async (opts: {
  to: string | string[] | null;
  msg: string;
  emailTo?: string | string[] | null;
  emailSubject?: string;
}): Promise<SendSmsAndEmailResult> => {
  const smsPromise = opts.to ? sendSms({ to: opts.to, msg: opts.msg }) : Promise.resolve(undefined);
  const emailPromise = opts.emailTo
    ? sendEmail({
        to: opts.emailTo,
        subject: opts.emailSubject ?? "Clinical Notification",
        text: opts.msg,
      })
    : Promise.resolve(undefined);

  const [smsResult, emailResult] = await Promise.all([smsPromise, emailPromise]);

  return {
    sms: smsResult!,
    email: emailResult,
  };
};

/**
 * Fetch SMS balance from BulkSMSGH.
 */
export const getSmsBalance = async (): Promise<SmsBalanceResult> => {
  if (!SMS_KEY) return { success: false, message: "Missing API key" };

  // There are two endpoints; try the primary and fall back to the alternate
  const urls = [
    `${SMS_BASE}/api/smsapibalance?key=${encodeURIComponent(SMS_KEY)}`,
    `${SMS_BASE}/api/balance/sms?key=${encodeURIComponent(SMS_KEY)}`,
  ];

  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(url, {
        method: "GET",
        timeoutMs: SMS_TIMEOUT_MS,
        timeoutMessage: "SMS provider balance check timed out. Please retry shortly.",
      });

      if (!res.ok) {
        continue;
      }

      const text = await res.text();

      // Try to parse as JSON, or as a plain number
      try {
        const json = JSON.parse(text) as unknown;
        // If response contains a numeric 'balance' property, use it
        if (typeof json === "object" && json !== null && "balance" in json) {
          const maybeBalance = (json as { balance?: unknown }).balance;
          if (typeof maybeBalance === "number" || typeof maybeBalance === "string") {
            return { success: true, raw: json, balance: maybeBalance };
          }
        }
      } catch {
        // not JSON, try number
        const parsed = Number(text.trim());
        if (!Number.isNaN(parsed)) return { success: true, raw: text, balance: parsed };
      }

      if (text.trim().length > 0) {
        return { success: true, raw: text, balance: text.trim() };
      }
    } catch (error: unknown) {
      if (error instanceof UpstreamTimeoutError) {
        return {
          success: false,
          message: error.message,
          retryable: true,
        };
      }

      // try next endpoint
      continue;
    }
  }

  return { success: false, message: "Unable to fetch balance from BulkSMSGH" };
};
