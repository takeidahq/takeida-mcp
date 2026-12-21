import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { TakeidaClient as ConceptClient } from '../../concept-mcp/src/client/TakeidaClient.js';
import type { Logger } from '../../concept-mcp/src/logger.js';
import type { Principal } from '../../concept-mcp/src/schemas/identity.js';
import { buildInstructions as conceptInstructions, conceptSectionsFor } from '../../concept-mcp/src/server.js';
import { actingOf, mountSections, sectionsNote, type Section } from '../../concept-mcp/src/toolsets.js';
import type { TakeidaClient as DesignClient } from '../../design-mcp/src/client/TakeidaClient.js';
import { designNote, designSections } from '../../design-mcp/src/design/section.js';
import type { TakeidaClient as MessageClient } from '../../message-mcp/src/client/TakeidaClient.js';
import type { FileAccess } from '../../message-mcp/src/files.js';
import { MESSAGING_NOTE, messageSection } from '../../message-mcp/src/server.js';
import type { StorageFetch } from '../../message-mcp/src/tools/defineTool.js';
import type { Env } from './env.js';

/* Concepts, messaging and design on one server.
 *
 * NOTHING HERE IS A SECOND COPY. The concept tools belong to concept-mcp, the
 * message tools to message-mcp and the design tools to design-mcp, imported
 * from their source and bundled; this file only lays them side by side in
 * sections and lists them. So a fix to a tool is made once, in the package
 * that owns it.
 *
 * A hundred and twenty tools is the case deferred listing exists for: by
 * default four are listed and the rest are a section away (toolsets.ts) —
 * design's seven sections among them, none of design listed up front.
 */

export const SERVER_NAME = 'takeida';
export const SERVER_VERSION = '0.1.0';

export interface BuildServerOptions {
  principal: Principal;
  /// One client per package: the two classes are the same code, copied, and a
  /// class with private fields is not interchangeable with a copy of itself.
  conceptClient: ConceptClient;
  messageClient: MessageClient;
  designClient: DesignClient;
  env: Env;
  logger: Logger;
  files: FileAccess;
  storage?: StorageFetch;
}

export interface BuiltServer {
  server: McpServer;
  sections: Section[];
  listedTools: string[];
  deferredTools: string[];
}

export function buildServer(opts: BuildServerOptions): BuiltServer {
  const { principal, env, logger } = opts;
  const concept = conceptSectionsFor({ principal, client: opts.conceptClient, env, logger });
  const messages = messageSection(
    {
      principal,
      client: opts.messageClient,
      logger,
      serverUrl: env.TAKEIDA_SERVER_URL,
      maxResults: env.TAKEIDA_MCP_MAX_RESULTS,
      files: opts.files,
      ...(opts.storage ? { storage: opts.storage } : {}),
    },
    // One takeida_whoami, the concept one: it is listed up front either way.
    new Set(['takeida_whoami']),
  );
  const designs = designSections({
    client: opts.designClient,
    logger,
    maxResults: env.TAKEIDA_MCP_MAX_RESULTS,
    circuits: principal.features?.['design.circuits'] === true,
  });
  const sections: Section[] = [...concept.sections, messages, ...designs];
  const listing = env.TAKEIDA_TOOLS;

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: [conceptInstructions(principal), ...MESSAGING_NOTE, ...designNote(sections), ...sectionsNote(sections, listing)].join('\n'),
      capabilities: { tools: {}, resources: {}, prompts: {} },
    },
  );
  const mounted = mountSections(server, sections, listing, actingOf(principal));
  return { server, sections, listedTools: mounted.listed, deferredTools: mounted.deferred };
}
