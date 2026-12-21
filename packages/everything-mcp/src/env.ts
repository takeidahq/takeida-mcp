import { z } from 'zod';
import { EnvError, EnvSchema as ConceptEnvSchema } from '../../concept-mcp/src/env.js';

/// Everything the concept adapter reads, and what the message tools add.
export const EnvSchema = ConceptEnvSchema.extend({
  /// The one folder attachments are read from and downloads are saved to.
  /// Unset means files are off, never "anywhere on disk".
  TAKEIDA_FILES_ROOT: z.string().min(1).optional(),
  TAKEIDA_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(200 * 1024 * 1024)
    .prefault(50 * 1024 * 1024),
});

export type Env = z.infer<typeof EnvSchema>;

export { EnvError };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) throw new EnvError(parsed.error.issues);
  return parsed.data;
}
