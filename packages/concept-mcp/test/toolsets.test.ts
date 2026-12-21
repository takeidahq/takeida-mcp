import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { TakeidaClient } from '../src/client/TakeidaClient.js';
import { createLogger } from '../src/logger.js';
import { buildServer } from '../src/server.js';
import { LIST_TOOLS, USE_TOOL } from '../src/toolsets.js';
import { env, principal } from './helpers/fixtures.js';

/* Sections and deferred listing: a client is shown a few tools, learns the
 * rest by section, and runs any of them by name with the same result a direct
 * call would give. */

async function connect(listing: 'deferred' | 'all') {
  const logger = createLogger({ TAKEIDA_LOG_LEVEL: 'fatal' });
  const requests: string[] = [];
  const takeida = new TakeidaClient({
    baseUrl: 'https://takeida.test',
    apiKey: 'tkd_agent_x',
    logger,
    fetchImpl: (url) => {
      requests.push(new URL(url).pathname);
      return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify({ items: [] })) });
    },
  });
  const built = buildServer({ principal: principal('OWNER'), client: takeida, env: env({ TAKEIDA_TOOLS: listing }), logger });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([built.server.connect(a), client.connect(b)]);
  const json = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const first = (res.content as { type: string; text: string }[])[0];
    return { isError: res.isError === true, data: JSON.parse(first?.text ?? '{}') as Record<string, unknown> };
  };
  return { built, client, json, requests };
}

describe('deferred listing', () => {
  it('lists the orientation tools and the two that reach the rest', async () => {
    const { built, client } = await connect('deferred');
    const listed = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(listed).toEqual(['takeida_list_concepts', 'takeida_list_skills', 'takeida_load_skill', 'takeida_read_skill_resource', LIST_TOOLS, USE_TOOL, 'takeida_whoami'].sort());
    expect(built.listedTools.sort()).toEqual(listed);
    // Everything is still there to be reached.
    expect(built.registeredTools.length).toBeGreaterThan(40);
    expect(client.getInstructions()).toContain('Only a few tools are listed up front');
  });

  it('names six sections, then describes one in full', async () => {
    const { json } = await connect('deferred');
    const overview = await json(LIST_TOOLS);
    const sections = overview.data.sections as { name: string; tools: string[] }[];
    expect(sections.map((s) => s.name)).toEqual(['orientation', 'skills', 'read', 'drafts', 'write', 'review']);
    expect(sections.flatMap((s) => s.tools)).toHaveLength(new Set(sections.flatMap((s) => s.tools)).size);

    const drafts = await json(LIST_TOOLS, { section: 'drafts' });
    const tools = drafts.data.tools as { name: string; call_with?: string; arguments: { type: string; properties: object } }[];
    expect(tools.map((t) => t.name)).toContain('takeida_create_draft');
    expect(tools[0]).toMatchObject({ call_with: USE_TOOL, arguments: { type: 'object' } });

    const one = await json(LIST_TOOLS, { tool: 'takeida_whoami' });
    expect(one.data).toMatchObject({ name: 'takeida_whoami', listed: true });
    expect((await json(LIST_TOOLS, { section: 'nope' })).isError).toBe(true);
  });

  it('runs a tool by name as the tool itself would, and says so when there is none', async () => {
    const { json, requests } = await connect('deferred');
    const ran = await json(USE_TOOL, { name: 'takeida_list_drafts', arguments: { concept: 'field-notes' } });
    expect(requests.some((p) => p.includes('/c/field-notes/'))).toBe(true);
    // The same error shape a direct call gives for bad arguments.
    const bad = await json(USE_TOOL, { name: 'takeida_create_draft', arguments: { concept: 'field-notes' } });
    expect(bad.isError).toBe(true);
    expect(bad.data.error).toBe('invalid_arguments');
    const none = await json(USE_TOOL, { name: 'takeida_nope' });
    expect(none.data).toMatchObject({ error: 'unknown_tool', next_action: { tool: LIST_TOOLS } });
    expect(ran.data).toBeDefined();
  });
});

describe('listing everything', () => {
  it('lists every tool and neither of the two', async () => {
    const { built, client } = await connect('all');
    const listed = (await client.listTools()).tools.map((t) => t.name);
    expect(listed).toHaveLength(built.registeredTools.length);
    expect(listed).not.toContain(LIST_TOOLS);
    expect(client.getInstructions()).not.toContain('Only a few tools are listed up front');
  });
});
