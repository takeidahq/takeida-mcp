import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { TakeidaClient as ConceptClient } from '../../concept-mcp/src/client/TakeidaClient.js';
import { createLogger } from '../../concept-mcp/src/logger.js';
import { LIST_TOOLS, USE_TOOL } from '../../concept-mcp/src/toolsets.js';
import { TakeidaClient as DesignClient } from '../../design-mcp/src/client/TakeidaClient.js';
import { TakeidaClient as MessageClient } from '../../message-mcp/src/client/TakeidaClient.js';
import { openMessage } from '../../message-mcp/src/crypto.js';
import { localFiles } from '../../message-mcp/src/files.js';
import { loadEnv } from '../src/env.js';
import { buildServer } from '../src/server.js';

/* Concepts, messaging and design on one server: the concept sections, a
 * messages section and the design sections side by side, four tools listed,
 * and any of the eighty run by name. */

const ROOM = '11111111-1111-4111-8111-111111111111';

async function connect(listing: 'deferred' | 'all', features?: Record<string, boolean>) {
  const logger = createLogger({ TAKEIDA_LOG_LEVEL: 'fatal' });
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = (url: string, init: { method: string; body?: string }) => {
    if (init.method === 'POST') posts.push({ path: new URL(url).pathname, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> });
    const message = {
      id: ROOM,
      conversation: { kind: 'room', id: ROOM },
      seq: 1,
      sender: { kind: 'agent', id: ROOM, displayName: 'Scribe' },
      type: 'text',
      encryptedContent: null,
      key: null,
      createdAt: '2026-10-07T10:00:00.000Z',
    };
    return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify(message)) });
  };
  const options = { baseUrl: 'https://takeida.test', apiKey: 'tkd_agent_x', logger, fetchImpl };
  const built = buildServer({
    principal: { type: 'AGENT', id: ROOM, name: 'Scribe', role: null, permissions: [], organization: null, ...(features ? { features } : {}) },
    conceptClient: new ConceptClient(options),
    messageClient: new MessageClient(options),
    designClient: new DesignClient(options),
    env: loadEnv({ TAKEIDA_API_KEY: 'tkd_agent_x', TAKEIDA_SERVER_URL: 'https://takeida.test', TAKEIDA_TOOLS: listing }),
    logger,
    files: localFiles(null, 1024),
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([built.server.connect(a), client.connect(b)]);
  const json = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const first = (res.content as { type: string; text: string }[])[0];
    return { isError: res.isError === true, data: JSON.parse(first?.text ?? '{}') as Record<string, unknown> };
  };
  return { built, client, json, posts };
}

describe('the combined server', () => {
  it('lists the circuit section only with Circuits on (#981)', async () => {
    const off = (await (await connect('deferred')).json(LIST_TOOLS)).data.sections as { name: string }[];
    expect(off.map((s) => s.name)).not.toContain('circuit');
    const on = (await (await connect('deferred', { 'design.circuits': true })).json(LIST_TOOLS)).data.sections as { name: string }[];
    expect(on.map((s) => s.name)).toContain('circuit');
  });

  it('lists its entry tools and holds the rest in sections, messages and design among them', async () => {
    const { built, client, json } = await connect('deferred');
    const listed = (await client.listTools()).tools.map((t) => t.name).sort();
    // The skill tools are listed directly: a skill is read before the task it is for.
    expect(listed).toEqual(
      ['takeida_list_concepts', LIST_TOOLS, USE_TOOL, 'takeida_whoami', 'takeida_list_skills', 'takeida_load_skill', 'takeida_read_skill_resource'].sort(),
    );

    const sections = (await json(LIST_TOOLS)).data.sections as { name: string; tools: string[] }[];
    // `circuit` is listed only when Circuits is on for the account (#981): see the next test.
    expect(sections.map((s) => s.name)).toEqual([
      'orientation',
      'skills',
      'read',
      'drafts',
      'write',
      'review',
      'messages',
      'design',
      'design_read',
      'design_edit',
      'design_review',
      'design_handoff',
      'design_board',
    ]);
    // 33: 30 since #981 (the comment tools merged into design_comment, design_file_versions added), then
    // design_board_vote and design_summon (#1056) and design_delete_draft (#1077).
    expect(sections.filter((s) => s.name.startsWith('design')).flatMap((s) => s.tools)).toHaveLength(33);
    const messages = sections.find((s) => s.name === 'messages')?.tools ?? [];
    // 29: 28 since #981 (the poll tools merged 2 to 1, the event tools 5 to 1, takeida_room_participants added),
    // then takeida_message_action (#1056), then takeida_open_design_share (Circuit L1).
    expect(messages).toHaveLength(30);
    // One takeida_whoami between the two packages, not two.
    const every = sections.flatMap((s) => s.tools);
    expect(every).toHaveLength(new Set(every).size);
    expect(every.filter((n) => n === 'takeida_whoami')).toHaveLength(1);
    // Listed directly rather than deferred: takeida_list_concepts, takeida_whoami and the three skill tools.
    expect(built.deferredTools.length).toBe(every.length - 5);
    expect(client.getInstructions()).toContain('messages');
    expect(client.getInstructions()).toContain('design (start here)');
  });

  it('describes a design section on request', async () => {
    const { json } = await connect('deferred');
    const review = (await json(LIST_TOOLS, { section: 'design_review' })).data.tools as { name: string }[];
    expect(review.map((t) => t.name)).toEqual([
      'design_list_proposals',
      'design_open_proposal',
      'design_review',
      'design_merge',
      'design_comment',
      'design_file_versions',
      'design_summon',
    ]);
  });

  it('describes a message tool in full and runs it by name, sealing as the tool does', async () => {
    const { json, posts } = await connect('deferred');
    const described = await json(LIST_TOOLS, { tool: 'takeida_send_message' });
    expect(described.data).toMatchObject({ name: 'takeida_send_message', call_with: USE_TOOL, arguments: { type: 'object' } });

    const sent = await json(USE_TOOL, { name: 'takeida_send_message', arguments: { kind: 'room', id: ROOM, text: 'hello' } });
    expect(sent.isError, JSON.stringify(sent.data)).toBe(false);
    expect(posts[0]?.path).toBe('/v1/agent/conversations/room/' + ROOM + '/messages');
    const body = posts[0]?.body ?? {};
    expect(openMessage(body.encryptedContent as string, body.perMessageKey as string)).toBe('hello');
  });

  it('lists every tool of both when asked to', async () => {
    const { built, client } = await connect('all');
    const listed = (await client.listTools()).tools.map((t) => t.name);
    expect(listed).toHaveLength(built.listedTools.length);
    expect(listed).toContain('takeida_chat_poll');
    expect(listed).toContain('takeida_open_proposal');
    expect(listed).toContain('design_apply_changes');
    expect(listed).not.toContain(LIST_TOOLS);
  });
});
