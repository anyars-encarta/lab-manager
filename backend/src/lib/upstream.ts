export type TimeoutConfig = {
  minMs?: number;
  maxMs?: number;
  fallbackMs?: number;
};

const DEFAULT_MIN_TIMEOUT_MS = 3000;
const DEFAULT_MAX_TIMEOUT_MS = 10000;
const DEFAULT_FALLBACK_TIMEOUT_MS = 7000;

export class UpstreamTimeoutError extends Error {
  readonly retryable = true;

  constructor(message: string) {
    super(message);
    this.name = "UpstreamTimeoutError";
  }
}

export function isAbortError(error: unknown) {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

export function parseBoundedTimeoutMs(
  rawValue: string | undefined,
  config: TimeoutConfig = {}
) {
  const minMs = config.minMs ?? DEFAULT_MIN_TIMEOUT_MS;
  const maxMs = config.maxMs ?? DEFAULT_MAX_TIMEOUT_MS;
  const fallbackMs = config.fallbackMs ?? DEFAULT_FALLBACK_TIMEOUT_MS;
  const parsed = Number(rawValue ?? String(fallbackMs));

  if (!Number.isFinite(parsed)) {
    return fallbackMs;
  }

  return Math.min(maxMs, Math.max(minMs, parsed));
}

type FetchWithTimeoutInit = RequestInit & {
  timeoutMs: number;
  timeoutMessage: string;
};

export async function fetchWithTimeout(
  input: string | URL | globalThis.Request,
  init: FetchWithTimeoutInit
) {
  const { timeoutMs, timeoutMessage, ...requestInit } = init;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(input, { ...requestInit, signal: controller.signal });
  } catch (error) {
    if (isAbortError(error)) {
      throw new UpstreamTimeoutError(timeoutMessage);
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}
