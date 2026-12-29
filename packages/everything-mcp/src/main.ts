#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createLogger } from '../../concept-mcp/src/logger.js';
import { registerPrompts } from '../../concept-mcp/src/prompts.js';
import { registerResources } from '../../concept-mcp/src/resources.js';
import { startup, StartupError } from '../../concept-mcp/src/startup.js';
import { scrubSecrets } from '../../concept-mcp/src/public-safety.js';
import { TakeidaClient as DesignClient } from '../../design-mcp/src/client/TakeidaClient.js';
import { TakeidaClient as MessageClient } from '../../message-mcp/src/client/TakeidaClient.js';
import { fileLimit, localFiles } from '../../message-mcp/src/files.js';
import { EnvError, loadEnv, type Env } from './env.js';
import { buildServer, SERVER_VERSION } from './server.js';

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
  const maxFileBytes = fileLimit(env.TAKEIDA_MAX_FILE_BYTES, principal.maxFileBytes);

  const messageClient = new MessageClient({
    baseUrl: env.TAKEIDA_SERVER_URL,
    apiKey: env.TAKEIDA_API_KEY,
    logger,
    timeoutMs: env.TAKEIDA_MCP_REQUEST_TIMEOUT_MS,
  });

  const designClient = new DesignClient({
    baseUrl: env.TAKEIDA_SERVER_URL,
    apiKey: env.TAKEIDA_API_KEY,
    logger,
    timeoutMs: env.TAKEIDA_MCP_REQUEST_TIMEOUT_MS,
  });

  const built = buildServer({
    principal,
    conceptClient: client,
    messageClient,
    designClient,
    env,
    logger,
    files: localFiles(env.TAKEIDA_FILES_ROOT ?? null, maxFileBytes),
  });
  registerResources(built.server, principal, client, env.TAKEIDA_CONCEPT ?? null);
  registerPrompts(built.server, principal);

  logger.info(
    {
      version: SERVER_VERSION,
      principal: principal.name,
      sections: built.sections.filter((s) => s.tools.length > 0).map((s) => s.name + ':' + String(s.tools.length)),
      listing: env.TAKEIDA_TOOLS,
      listed: built.listedTools.length,
      deferred: built.deferredTools.length,
      filesRoot: env.TAKEIDA_FILES_ROOT ?? null,
      maxFileBytes,
    },
    'takeida everything mcp ready',
  );

  let closing = false;
  const close = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    try {
      await built.server.close();
      await client.close();
      await messageClient.close();
      await designClient.close();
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
  process.stderr.write('takeida-mcp: fatal: ' + scrubSecrets(String(err), process.env.TAKEIDA_API_KEY) + NL);
  process.exit(1);
});
