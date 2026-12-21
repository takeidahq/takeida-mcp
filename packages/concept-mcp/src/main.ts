#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { EnvError, loadEnv, type Env } from './env.js';
import { createLogger, type Logger } from './logger.js';
import { scrubSecrets } from './public-safety.js';
import { startup, StartupError } from './startup.js';
import { buildServer, SERVER_VERSION } from './server.js';
import { registerResources } from './resources.js';
import { registerPrompts } from './prompts.js';
import { activeGroups } from './registry.js';
import type { TakeidaClient } from './client/TakeidaClient.js';

async function main(): Promise<void> {
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    // No logger yet — this has to go straight to stderr.
    if (err instanceof EnvError) {
      process.stderr.write(`${scrubSecrets(err.message, process.env.TAKEIDA_API_KEY)}\n\nSee .env.example for the full contract.\n`);
    } else {
      process.stderr.write(`${scrubSecrets(String(err), process.env.TAKEIDA_API_KEY)}\n`);
    }
    process.exit(1);
  }

  const logger = createLogger(env);

  let principal: Awaited<ReturnType<typeof startup>>['principal'];
  let client: TakeidaClient;
  try {
    ({ principal, client } = await startup(env, logger));
  } catch (err) {
    if (err instanceof StartupError) {
      logger.fatal({ hint: err.hint }, err.message);
      process.stderr.write(`\n${scrubSecrets(err.message, env.TAKEIDA_API_KEY)}\n  ${scrubSecrets(err.hint, env.TAKEIDA_API_KEY)}\n`);
    } else {
      logger.fatal({ err }, 'startup failed');
    }
    // A process running with an unknown role is worse than one that is not
    // running. Never start with an assumed role.
    process.exit(1);
  }

  const { server, registeredTools } = buildServer({ principal, client, env, logger });
  registerResources(server, principal, client, env.TAKEIDA_CONCEPT ?? null);
  registerPrompts(server, principal);

  logger.info(
    {
      version: SERVER_VERSION,
      principal: principal.name,
      role: principal.role,
      // Null when no Organization was named, which is the ordinary case.
      // Logged as such rather than omitted, so an unbound connection is
      // visibly unbound instead of looking like a missing field.
      organization: principal.organization?.slug ?? null,
      concept: env.TAKEIDA_CONCEPT ?? null,
      groups: activeGroups(principal, { canWriteToDisk: env.TAKEIDA_EXPORT_ROOT !== undefined }),
      tools: registeredTools.length,
      transport: 'stdio',
    },
    'takeida mcp ready',
  );

  const shutdown = installShutdown(server, client, logger);

  // stdio only: the MCP client starts this process and owns its stdin and stdout.
  await server.connect(new StdioServerTransport());

  return shutdown;
}

function installShutdown(
  server: ReturnType<typeof buildServer>['server'],
  client: TakeidaClient,
  logger: Logger,
): Promise<void> {
  return new Promise<void>((resolve) => {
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
      resolve();
      process.exit(0);
    };
    process.on('SIGINT', () => void close('SIGINT'));
    process.on('SIGTERM', () => void close('SIGTERM'));
  });
}

main().catch((err: unknown) => {
  process.stderr.write(`takeida-concept-mcp: fatal: ${scrubSecrets(String(err), process.env.TAKEIDA_API_KEY)}\n`);
  process.exit(1);
});
