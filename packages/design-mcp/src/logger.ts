import pino, { type Logger } from 'pino';
import type { Env } from './env.js';
import { scrubSecrets } from './public-safety.js';

/**
 * pino, writing to **stderr**.
 *
 * The stdio transport owns stdout. Anything else written there corrupts the MCP
 * frame stream, and the failure mode — the client silently dropping the
 * connection — is miserable to debug. `console.*` is banned by an ESLint rule
 * for the same reason.
 */
export function createLogger(
  env: Pick<Env, 'TAKEIDA_LOG_LEVEL'> & { readonly TAKEIDA_API_KEY?: string },
  // Tests only: where lines go instead of stderr.
  destination: pino.DestinationStream = pino.destination(2),
): Logger {
  const key = env.TAKEIDA_API_KEY;
  return pino(
    {
      level: env.TAKEIDA_LOG_LEVEL,
      base: { component: 'takeida-design-mcp' },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      // The last line of defence: whatever a log line carries (an error's message, a value under a path the
      // redaction below doesn't name), the key never reaches the log.
      hooks: { streamWrite: (line) => scrubSecrets(line, key) },
      redact: {
        paths: [
          'apiKey',
          'TAKEIDA_API_KEY',
          'headers.authorization',
          'req.headers.authorization',
          '*.apiKey',
          '*.token',
          '*.secret',
          '*.password',
          // Document bodies are the user's knowledge. Only `trace` may see them,
          // and `trace` is never on by default.
          'body',
          '*.body',
        ],
        remove: true,
      },
    },
    // stderr, unless a test says otherwise.
    destination,
  );
}

export type { Logger };
