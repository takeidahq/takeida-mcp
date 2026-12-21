#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { EnvError, loadEnv, type Env } from './env.js';
import { createLogger } from './logger.js';
import { scrubSecrets } from './public-safety.js';
import { buildServer, SERVER_VERSION } from './server.js';
import { startup, StartupError } from './startup.js';

const NL = String.fromCharCode(10);

async function main(): Promise<void> {
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    // No logger yet: this has to go straight to stderr.
    const said = err instanceof EnvError ? err.message + NL + NL + 'See .env.example for the full contract.' : String(err);
    process.stderr.write(scrubSecrets(said, process.env.TAKEIDA_API_KEY) + NL);
    process.exit(1);
  }

  const logger = createLogger(env);

  let resolved: Awaited<ReturnType<typeof startup>>;
  try {
    resolved = await startup(env, logger);
  } catch (err) {
    if (err instanceof StartupError) {
      logger.fatal({ hint: err.hint }, err.message);
      process.stderr.write(NL + scrubSecrets(err.message, process.env.TAKEIDA_API_KEY) + NL + '  ' + scrubSecrets(err.hint, process.env.TAKEIDA_API_KEY) + NL);
    } else {
      logger.fatal({ err }, 'startup failed');
    }
    // Never start with an assumed identity.
    process.exit(1);
  }
  const { principal, client } = resolved;

  const built = buildServer({ principal, client, logger, maxResults: env.TAKEIDA_MCP_MAX_RESULTS, listing: env.TAKEIDA_TOOLS });
  logger.info(
    {
      version: SERVER_VERSION,
      principal: principal.name,
      sections: built.sections.map((s) => s.name + ':' + String(s.tools.length)),
      listing: env.TAKEIDA_TOOLS,
      listed: built.listedTools.length,
      deferred: built.deferredTools.length,
    },
    'takeida design mcp ready',
  );

  let closing = false;
  const close = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    try {
      await built.server.close();
      await client.close();
    } catch (err) {
      logger.warn({ err }, 'error during shutdown');
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void close('SIGINT'));
  process.on('SIGTERM', () => void close('SIGTERM'));

  await built.server.connect(new StdioServerTransport());
}

main().catch((err: unknown) => {
  process.stderr.write('takeida-design-mcp: fatal: ' + scrubSecrets(String(err), process.env.TAKEIDA_API_KEY) + NL);
  process.exit(1);
});
