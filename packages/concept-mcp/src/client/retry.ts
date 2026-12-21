import { TakeidaApiError, TakeidaTransportError } from './errors.js';

export interface RetryOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** Injected in tests so the suite does not actually sleep. */
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_RETRY: RetryOptions = {
  attempts: 3,
  baseDelayMs: 200,
  maxDelayMs: 2_000,
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function isRetryable(err: unknown): boolean {
  if (err instanceof TakeidaTransportError) return true;
  if (err instanceof TakeidaApiError) return err.retryable;
  return false;
}

/**
 * Bounded exponential backoff with full jitter.
 *
 * Only ever applied to calls the caller declared idempotent. A 409 version
 * conflict is information for the agent, not a transient failure, and retrying
 * it would turn a useful signal into a delay.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = DEFAULT_RETRY,
): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep;
  let lastError: unknown;

  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isRetryable(err) || attempt === opts.attempts) throw err;

      const ceiling = Math.min(opts.baseDelayMs * 2 ** (attempt - 1), opts.maxDelayMs);
      await sleep(Math.random() * ceiling);
    }
  }

  throw lastError;
}
