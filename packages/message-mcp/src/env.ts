import { z } from 'zod';
import { ServerUrl, TlsCheck } from './public-safety.js';

/// The whole contract with the process environment. See `.env.example`.
export const EnvSchema = z.object({
  TAKEIDA_API_KEY: z.string().min(1, 'TAKEIDA_API_KEY is required'),
  TAKEIDA_SERVER_URL: ServerUrl,
  /// Refused when "0": the key never goes over an unverified connection.
  NODE_TLS_REJECT_UNAUTHORIZED: TlsCheck,
  /// The one folder attachments are read from and downloads are saved to.
  /// Unset means files are off — never "anywhere on disk".
  TAKEIDA_FILES_ROOT: z.string().min(1).optional(),
  /// Unset (the usual case): the owner's plan file limit, from `/me` at
  /// startup, and 50 MB when the server does not say. Set: this, as an override.
  TAKEIDA_MAX_FILE_BYTES: z.coerce.number().int().min(1).max(200 * 1024 * 1024).optional(),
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
