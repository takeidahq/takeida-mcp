import { z } from 'zod';
import { ServerUrl, TlsCheck } from './public-safety.js';

/// The whole contract with the process environment. See `.env.example`.
export const EnvSchema = z.object({
  TAKEIDA_API_KEY: z.string().min(1, 'TAKEIDA_API_KEY is required'),
  TAKEIDA_SERVER_URL: ServerUrl,
  /// Refused when "0": the key never goes over an unverified connection.
  NODE_TLS_REJECT_UNAUTHORIZED: TlsCheck,
  /// `deferred` (the default) lists the two tools every task starts with and
  /// holds the rest in sections; `all` lists every tool, for a client that
  /// searches tools itself.
  TAKEIDA_TOOLS: z.enum(['deferred', 'all']).prefault('deferred'),
  TAKEIDA_MCP_MAX_RESULTS: z.coerce.number().int().min(1).max(100).prefault(50),
  TAKEIDA_MCP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).prefault(30_000),
  TAKEIDA_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).prefault('info'),
});

export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {
  constructor(readonly issues: z.ZodIssue[]) {
    const lines = issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
    super(`Invalid environment:\n${lines.join('\n')}`);
    this.name = 'EnvError';
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) throw new EnvError(parsed.error.issues);
  return parsed.data;
}
