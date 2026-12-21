import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { TakeidaClient } from './client/TakeidaClient.js';
import type { Principal } from './schemas/identity.js';
import { PropertyInfo, TagCount } from './schemas/document.js';
import { SEARCH_SYNTAX } from './reference/search-syntax.js';

/// Context an agent needs but should not spend a tool call on.
///
/// Nothing here is cached across reads: stale knowledge about which tags exist
/// is worse than slow knowledge, because it produces confident near-miss tags.
export function registerResources(
  server: McpServer,
  principal: Principal,
  client: TakeidaClient,
  concept: string | null,
): void {
  server.registerResource(
    'me',
    'takeida://me',
    {
      title: 'Current principal',
      description: 'Identity, Organization, role and permissions for this connection.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: 'application/json', text: JSON.stringify(principal, null, 2) },
      ],
    }),
  );

  // Agents write bad queries when they are guessing at syntax, and a bad query
  // returns nothing rather than an error. A resource is a cheaper fix than a
  // bigger system prompt.
  server.registerResource(
    'search-syntax',
    'takeida://search-syntax',
    {
      title: 'Search syntax reference',
      description: 'Every operator the query language supports, including the Takeida-specific ones.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: SEARCH_SYNTAX }],
    }),
  );

  // The remaining two describe one Concept, so they exist only when the
  // connection was pointed at one. Registering them against no Concept would
  // advertise a resource whose every read fails.
  if (concept === null) return;

  // An identifier alone, with no Organization — the same shape `conceptPath`
  // builds for every tool. This file was still building `/o/{org}/c/{concept}`,
  // a route the server stopped serving, so both resources below answered 404
  // whatever the connection was bound to.
  const base = `/c/${encodeURIComponent(concept)}`;

  server.registerResource(
    'tags',
    `takeida://concept/${concept}/tags`,
    {
      title: 'Tags in use',
      description:
        'Every tag in this Concept with its document count. Read before tagging: the ' +
        'counts show which spelling is established, and near-miss tags are how a ' +
        'knowledge base rots.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const tags = await client.get(
        `${base}/tags`,
        z.object({ items: z.array(TagCount) }),
      );
      return {
        contents: [
          { uri: uri.href, mimeType: 'application/json', text: JSON.stringify(tags, null, 2) },
        ],
      };
    },
  );

  server.registerResource(
    'property-types',
    `takeida://concept/${concept}/property-types`,
    {
      title: 'Property type registry',
      description:
        'Every frontmatter property and its type. A name has one type across the whole ' +
        'Concept, so check here before setting an unfamiliar property.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const types = await client.get(
        `${base}/properties`,
        z.object({ items: z.array(PropertyInfo) }),
      );
      return {
        contents: [
          { uri: uri.href, mimeType: 'application/json', text: JSON.stringify(types, null, 2) },
        ],
      };
    },
  );
}
