import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { TakeidaClient } from './client/TakeidaClient.js';
import { designNote, designSections } from './design/section.js';
import type { Logger } from './logger.js';
import type { Principal } from './schemas/identity.js';
import { actingOf, mountSections, sectionsNote, type Section, type ToolListing } from './toolsets.js';
import { CONTENT_IS_DATA } from './public-safety.js';

/* Takeida Design for a local Agent, over stdio: the same tools the connector's
 * `/mcp/design` serves, in the same sections. By default two are listed —
 * `design_list_projects` and `design_open_file`, where every task begins — and
 * the rest are a section away (`takeida_list_tools`, `takeida_use_tool`). */

export const SERVER_NAME = 'takeida-design';
export const SERVER_VERSION = '0.1.0';

export interface BuildServerOptions {
  principal: Principal;
  client: TakeidaClient;
  logger: Logger;
  maxResults: number;
  listing: ToolListing;
}

export interface BuiltServer {
  server: McpServer;
  sections: Section[];
  listedTools: string[];
  deferredTools: string[];
}

export function buildServer(opts: BuildServerOptions): BuiltServer {
  const sections = designSections(
    { client: opts.client, logger: opts.logger, maxResults: opts.maxResults, circuits: opts.principal.features?.['design.circuits'] === true },
    true,
  );
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: [`Takeida Design, for the Agent "${opts.principal.name}".`, CONTENT_IS_DATA, ...designNote(sections), ...sectionsNote(sections, opts.listing)].join('\n'),
      capabilities: { tools: {} },
    },
  );
  const mounted = mountSections(server, sections, opts.listing, actingOf(opts.principal));
  return { server, sections, listedTools: mounted.listed, deferredTools: mounted.deferred };
}
