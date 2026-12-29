#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { EnvError, loadEnv, type Env } from './env.js';
import { fileLimit, localFiles } from './files.js';
import { createLogger } from './logger.js';
import { scrubSecrets } from './public-safety.js';
import { buildServer, SERVER_VERSION } from './server.js';
import { startup, StartupError } from './startup.js';

async function main(): Promise<void> {
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    // No logger yet — this has to go straight to stderr.
    process.stderr.write(scrubSecrets(err instanceof EnvError ? `${err.message}\n\nSee .env.example for the full contract.\n` : `${String(err)}\n`, process.env.TAKEIDA_API_KEY));
    process.exit(1);
  }

  const logger = createLogger(env);

  let resolved: Awaited<ReturnType<typeof startup>>;
  try {
    resolved = await startup(env, logger);
  } catch (err) {
    if (err instanceof StartupError) {
      logger.fatal({ hint: err.hint }, err.message);
      process.stderr.write(scrubSecrets(`\n${err.message}\n  ${err.hint}\n`, process.env.TAKEIDA_API_KEY));
    } else {
      logger.fatal({ err }, 'startup failed');
    }
    process.exit(1);
  }
  const { principal, client } = resolved;
  const maxFileBytes = fileLimit(env.TAKEIDA_MAX_FILE_BYTES, principal.maxFileBytes);

  const { server, registeredTools } = buildServer({
    principal,
    client,
    logger,
    serverUrl: env.TAKEIDA_SERVER_URL,
    maxResults: env.TAKEIDA_MCP_MAX_RESULTS,
    files: localFiles(env.TAKEIDA_FILES_ROOT ?? null, maxFileBytes),
  });

  logger.info(
    {
      version: SERVER_VERSION,
      principal: principal.name,
      tools: registeredTools.length,
      // Whether files are on is the one thing an operator most often has wrong.
      filesRoot: env.TAKEIDA_FILES_ROOT ?? null,
      maxFileBytes,
    },
    'takeida message mcp ready',
  );

  let closing = false;
  const close = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    try {
      await server.close();
      await client.close();
    } catch (err) {
      logger.warn({ err }, 'error during shutdown');
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void close('SIGINT'));
  process.on('SIGTERM', () => void close('SIGTERM'));

  await server.connect(new StdioServerTransport());
}

main().catch((err: unknown) => {
  process.stderr.write(`takeida-message-mcp: fatal: ${scrubSecrets(String(err), process.env.TAKEIDA_API_KEY)}\n`);
  process.exit(1);
});
