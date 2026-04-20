/**
 * Cross-border network resilience helper.
 *
 * The dev setup runs from mainland China while both Neon (us-east-1) and Clerk
 * live in the US, so TCP/TLS resets to those hosts are routine (ECONNRESET,
 * "fetch failed", "socket disconnected before TLS established"). Treat those
 * as retryable; do NOT retry anything that looks like a real 4xx / SQL /
 * application-level failure.
 */

const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_BASE_DELAY_MS = 300;
const DEFAULT_MAX_DELAY_MS = 2500;

const TRANSIENT_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
]);

const TRANSIENT_MESSAGE_PATTERNS: RegExp[] = [
  /fetch failed/i,
  /socket (hang up|disconnected)/i,
  /other side closed/i,
  /tls connection was (established|closed)/i,
  /network socket disconnected/i,
  /terminated/i, // undici "terminated" on remote RST
  /econnreset/i,
];

function walkCauses(error: unknown): unknown[] {
  const seen = new Set<unknown>();
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    if (typeof current === 'object' && current !== null && 'cause' in current) {
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return chain;
}

export function isTransientNetworkError(error: unknown): boolean {
  for (const node of walkCauses(error)) {
    if (typeof node !== 'object' || node === null) continue;
    const code = (node as { code?: unknown }).code;
    if (typeof code === 'string' && TRANSIENT_ERROR_CODES.has(code)) {
      return true;
    }
    const message = (node as { message?: unknown }).message;
    if (typeof message === 'string') {
      for (const pattern of TRANSIENT_MESSAGE_PATTERNS) {
        if (pattern.test(message)) return true;
      }
    }
  }
  return false;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Tag used in [retry] log lines so you can tell which call is flaky. */
  label?: string;
  /** Override the default transient-classifier (e.g. to accept 5xx HTTP). */
  shouldRetry?: (error: unknown, attempt: number) => boolean;
}

export async function retryTransient<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const shouldRetry = options.shouldRetry ?? ((err) => isTransientNetworkError(err));
  const label = options.label ?? 'retry';

  let attempt = 0;
  let lastError: unknown;
  while (attempt < maxAttempts) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      attempt += 1;
      if (attempt >= maxAttempts || !shouldRetry(err, attempt)) {
        throw err;
      }
      const delay = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
      // eslint-disable-next-line no-console
      console.warn(`[${label}] transient failure, retrying in ${delay}ms (attempt ${attempt}/${maxAttempts - 1})`, {
        message: err instanceof Error ? err.message : String(err),
      });
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}
