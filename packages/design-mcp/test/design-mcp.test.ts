import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { TakeidaClient } from '../src/client/TakeidaClient.js';
import { buildServer } from '../src/server.js';
import { boardLayout } from '../src/design/tools.js';
import { LIST_TOOLS, USE_TOOL, type ToolListing } from '../src/toolsets.js';

/* The local design adapter: what it lists, how a deferred tool is reached,
 * what an agent is told when the server refuses — and that its tools are the
 * connector's, byte for byte. */

const here = dirname(fileURLToPath(import.meta.url));
const logger = pino({ level: 'silent' });
const AGENT = '11111111-1111-4111-8111-111111111111';

type Answer = { status: number; body: unknown };

async function open(route: (path: string, query: string, body: unknown) => Answer | undefined, listing: ToolListing = 'deferred', circuits = true) {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const fetchImpl = (url: string, init?: { body?: unknown }) => {
    const u = new URL(url);
    const path = u.pathname.replace('/v1/agent', '');
    calls.push(path + u.search);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    bodies.push(body);
    const answer = route(path, u.search, body) ?? { status: 404, body: { status: 404, code: 'not_found', title: 'Not found', detail: 'No such route' } };
    return Promise.resolve({ status: answer.status, text: () => Promise.resolve(JSON.stringify(answer.body)) });
  };
  const client = new TakeidaClient({ baseUrl: 'https://takeida.test', apiKey: 'tkd_agent_x', logger, fetchImpl, retry: { attempts: 1, baseDelayMs: 1, maxDelayMs: 1 } });
  const built = buildServer({
    principal: { type: 'AGENT', id: AGENT, name: 'Painter', role: null, permissions: [], organization: null, features: { 'design.circuits': circuits } },
    client,
    logger,
    maxResults: 50,
    listing,
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: 'test', version: '0' });
  await Promise.all([built.server.connect(a), mcp.connect(b)]);
  const json = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await mcp.callTool({ name, arguments: args });
    const first = (res.content as { type: string; text: string }[])[0];
    return { isError: res.isError === true, data: JSON.parse(first?.text ?? '{}') as Record<string, unknown> };
  };
  return { built, mcp, json, calls, bodies, names: (await mcp.listTools()).tools.map((t) => t.name) };
}

describe('takeida-design-mcp', () => {
  it('lists the two tools every task starts with, and the rest by section', async () => {
    const { names, built, json, mcp } = await open(() => undefined);
    expect(names.sort()).toEqual(['design_list_projects', 'design_open_file', LIST_TOOLS, USE_TOOL].sort());
    expect(built.deferredTools).toHaveLength(32);
    expect(mcp.getInstructions()).toContain('Painter');
    const sections = (await json(LIST_TOOLS)).data.sections as { name: string; tools: string[] }[];
    expect(sections.map((s) => s.name)).toEqual(['design', 'design_read', 'design_edit', 'design_review', 'design_handoff', 'design_board', 'circuit']);
  });

  it('lists every tool when asked to', async () => {
    const { names } = await open(() => undefined, 'all');
    expect(names).toHaveLength(34);
    expect(names).not.toContain(LIST_TOOLS);
  });

  it('with Circuits off, neither lists design_circuit nor names it', async () => {
    const { names, json, mcp } = await open(() => undefined, 'deferred', false);
    expect(names).not.toContain('design_circuit');
    const sections = (await json(LIST_TOOLS)).data.sections as { name: string; tools: string[] }[];
    expect(sections.map((s) => s.name)).not.toContain('circuit');
    expect(mcp.getInstructions()).not.toContain('design_circuit');
    const all = await open(() => undefined, 'all', false);
    expect(all.names).toHaveLength(33);
  });

  it('uploads an image from a file on this machine', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
    const hash = createHash('sha256').update(png).digest('hex');
    const path = join(mkdtempSync(join(tmpdir(), 'takeida-img-')), 'logo.png');
    writeFileSync(path, png);
    // Already there: the server says so, and nothing is uploaded.
    const { json, calls } = await open((p) =>
      p === '/design/projects/brand/assets' ? { status: 200, body: { asset: { hash, status: 'READY', width: 1, height: 1 }, upload: null } } : undefined,
    );
    const out = await json(USE_TOOL, { name: 'design_upload_image', arguments: { project: 'brand', file_path: path } });
    expect(out.isError, JSON.stringify(out.data)).toBe(false);
    expect(out.data).toMatchObject({ image_hash: hash, already_there: true, paint: { imageHash: hash } });
    expect(calls).toEqual(['/design/projects/brand/assets']);
  });

  it('reaches a deferred tool by name', async () => {
    const { json, calls } = await open((path) => (path === '/design/projects/brand/proposals' ? { status: 200, body: { proposals: [] } } : undefined));
    const out = await json(USE_TOOL, { name: 'design_list_proposals', arguments: { project: 'brand', state: 'MERGED' } });
    expect(out.isError, JSON.stringify(out.data)).toBe(false);
    expect(calls[0]).toContain('state=MERGED');
  });

  it('says what to do next when main is protected', async () => {
    const { json } = await open(() => ({
      status: 403,
      body: { status: 403, code: 'design_main_protected', title: 'Forbidden', detail: 'Main is edited through drafts in this project' },
    }));
    const out = await json('design_open_file', { project: 'brand' });
    expect(out.isError).toBe(true);
    expect(out.data).toMatchObject({ error: 'design_main_protected', next_action: { tool: 'design_create_draft' } });
  });

  it('carries the connector’s design tools unchanged', () => {
    const twin = join(here, '../../../takeida-connector/everything-connector/src/design/tools.ts');
    // The connector ships as its own folder; without it there is nothing to compare.
    if (!existsSync(twin)) return;
    expect(readFileSync(join(here, '../src/design/tools.ts'), 'utf8')).toBe(readFileSync(twin, 'utf8'));
  });

  it('draws a board in one batch: items, connections and the board itself, by new: names', async () => {
    const FILE = '22222222-2222-4222-8222-222222222222';
    const LINE = '33333333-3333-4333-8333-333333333333';
    let sent: { changes: { node: string; type: string; props: Record<string, unknown> }[] } | undefined;
    const { json } = await open((p, _q, body) => {
      if (p === `/design/files/${FILE}/sessions`) return { status: 201, body: { session: 7 } };
      if (p === `/design/files/${FILE}/lines/${LINE}/changes`) {
        sent = body as typeof sent;
        return { status: 201, body: { seq: 4, duplicate: false } };
      }
      return undefined;
    });
    const out = await json(USE_TOOL, {
      name: 'design_board_add',
      arguments: {
        file: FILE,
        line: LINE,
        board: 'new:arch',
        new_board: 'Architecture',
        items: [
          { id: 'new:api', type: 'shape', text: 'API', shape: 'rounded_rectangle', x: 0, y: 0 },
          { id: 'new:queue', type: 'shape', text: 'pg-boss', shape: 'queue', x: 320, y: 0 },
          { type: 'sticky', text: 'Retries: 3', color: 'yellow', x: 320, y: 180 },
        ],
        connections: [{ from: 'new:api', to: 'new:queue', label: 'enqueue', to_side: 'left' }],
      },
    });
    expect(out.isError, JSON.stringify(out.data)).toBe(false);
    expect(out.data).toMatchObject({ version: 4, ids: { 'new:arch': '7:1', 'new:api': '7:2', 'new:queue': '7:3' } });
    const [board, api, , sticky, link] = [sent!.changes[0]!, sent!.changes[1]!, sent!.changes[2]!, sent!.changes[3]!, sent!.changes[4]!];
    expect(board).toMatchObject({ node: '7:1', type: 'BOARD', props: { parent: '0:0', name: 'Architecture' } });
    expect(api).toMatchObject({ node: '7:2', type: 'SHAPE_WITH_TEXT', props: { parent: '7:1', text: 'API', shapeType: 'ROUNDED_RECTANGLE', x: 0, y: 0 } });
    expect(sticky).toMatchObject({ type: 'STICKY', props: { parent: '7:1', text: 'Retries: 3', stickyColor: 'YELLOW' } });
    expect(link).toMatchObject({
      type: 'CONNECTOR',
      props: { parent: '7:1', connectorStart: { node: '7:2' }, connectorEnd: { node: '7:3', magnet: 'LEFT' }, connectorLineType: 'ELBOWED', connectorEndCap: 'ARROW_LINES', text: 'enqueue' },
    });
  });

  it('writes board text in ink, or in the colour given, so it is drawn at all', async () => {
    const FILE = '22222222-2222-4222-8222-222222222222';
    const LINE = '33333333-3333-4333-8333-333333333333';
    let sent: { changes: { type: string; props: Record<string, unknown> }[] } | undefined;
    const { json } = await open((p, _q, body) => {
      if (p === `/design/files/${FILE}/sessions`) return { status: 201, body: { session: 7 } };
      if (p === `/design/files/${FILE}/lines/${LINE}/changes`) {
        sent = body as typeof sent;
        return { status: 201, body: { seq: 2, duplicate: false } };
      }
      return undefined;
    });
    const out = await json(USE_TOOL, {
      name: 'design_board_add',
      arguments: { file: FILE, line: LINE, board: '7:1', items: [{ type: 'text', text: 'Ink' }, { type: 'text', text: 'Red', color: '#D93025' }] },
    });
    expect(out.isError, JSON.stringify(out.data)).toBe(false);
    // A text is drawn in its fill: with none it would be invisible (the board phase 1 gate on dev).
    expect(sent!.changes.map((c) => c.props.fills)).toEqual(['#2B2620', '#D93025']);
  });

  it('answers where a write put things, and sizes text by its words (#260)', async () => {
    const FILE = '22222222-2222-4222-8222-222222222222';
    const LINE = '33333333-3333-4333-8333-333333333333';
    const sent: { changes: { node: string; type: string; props: Record<string, unknown> }[]; bounds?: boolean }[] = [];
    const answer = {
      seq: 5,
      duplicate: false,
      bounds: { '7:2': { x: 0, y: 0, width: 200, height: 40, type: 'TEXT', measured: true } },
      boundsTruncated: true,
      overlaps: [{ a: '7:2', b: '7:3', area: 400 }],
      overlapsTruncated: true,
    };
    const { json } = await open((p, _q, body) => {
      if (p === `/design/files/${FILE}/sessions`) return { status: 201, body: { session: 7 } };
      if (p === `/design/files/${FILE}/lines/${LINE}/changes`) {
        sent.push(body as (typeof sent)[number]);
        return { status: 201, body: answer };
      }
      return undefined;
    });
    const out = await json(USE_TOOL, {
      name: 'design_board_add',
      arguments: {
        file: FILE,
        line: LINE,
        board: '7:1',
        items: [
          { type: 'text', text: 'Wraps in 200', width: 200 },
          { type: 'text', text: 'Fixed', width: 100, height: 30 },
          { type: 'text', text: 'Free' },
        ],
      },
    });
    expect(out.isError, JSON.stringify(out.data)).toBe(false);
    expect(out.data).toMatchObject({
      bounds: answer.bounds,
      bounds_truncated: true,
      overlaps: answer.overlaps,
      overlaps_truncated: true,
    });
    // On by default: nothing extra is sent.
    expect(sent[0]).not.toHaveProperty('bounds');
    const [wraps, fixed, free] = sent[0]!.changes;
    // A width alone wraps the words and lets the server measure the height,
    // rather than a square box (#260).
    expect(wraps!.props).toMatchObject({ width: 200, height: 1, textAutoResize: 'HEIGHT' });
    expect(fixed!.props).toMatchObject({ width: 100, height: 30 });
    expect(fixed!.props).not.toHaveProperty('textAutoResize');
    expect(free!.props).not.toHaveProperty('width');
    expect(free!.props).not.toHaveProperty('height');

    // A bulk import turns it off.
    await json(USE_TOOL, {
      name: 'design_apply_changes',
      arguments: { file: FILE, line: LINE, bounds: false, changes: [{ op: 'set', node: '7:2', property: 'name', value: 'x' }] },
    });
    expect(sent[1]).toMatchObject({ bounds: false });
  });

  it('draws a whole board or one section, from design_render or design_board_render', async () => {
    const FILE = '22222222-2222-4222-8222-222222222222';
    const LINE = '33333333-3333-4333-8333-333333333333';
    const asked: { nodeIds: string[]; scale?: number }[] = [];
    const { json } = await open((p, _q, body) => {
      if (p === `/design/files/${FILE}/lines/${LINE}/render`) {
        asked.push(body as (typeof asked)[number]);
        const warnings = { substitutedFonts: [], missingImages: [], missingComponents: [], undrawnItems: [{ id: '7:9', reason: 'unrouted' }], truncated: false };
        return { status: 200, body: { lineId: LINE, seq: 3, contentType: 'image/png', width: 10, height: 10, warnings, base64: 'iVBORw0KGgo=' } };
      }
      return undefined;
    });
    const call = (name: string, args: Record<string, unknown>) => json(USE_TOOL, { name, arguments: { file: FILE, line: LINE, ...args } });

    expect((await call('design_render', { board: '7:1' })).isError).toBe(false);
    expect(asked[0]).toMatchObject({ nodeIds: ['7:1'] });
    expect(asked[0]).not.toHaveProperty('scale');

    const out = await call('design_board_render', { board: '7:1', section: '7:4' });
    expect(out.isError, JSON.stringify(out.data)).toBe(false);
    // A section alone, at the board tool's smaller default scale.
    expect(asked[1]).toMatchObject({ nodeIds: ['7:4'], scale: 0.5 });

    // One target, not two.
    expect((await call('design_render', { board: '7:1', nodes: ['7:2'] })).isError).toBe(true);
    expect((await call('design_render', {})).isError).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it('refuses a new board without a new: name for it', async () => {
    const { json } = await open(() => undefined);
    const out = await json(USE_TOOL, {
      name: 'design_board_add',
      arguments: { file: '22222222-2222-4222-8222-222222222222', line: '33333333-3333-4333-8333-333333333333', board: '7:1', new_board: 'X' },
    });
    expect(out.isError).toBe(true);
  });

  it('lays a connected diagram out in layers, following its connectors', () => {
    const box = { x: 0, y: 0, width: 100, height: 50 };
    const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, box }));
    const placed = boardLayout(items, [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']], { layout: 'flow', gap: 20, direction: 'right', origin: { x: 0, y: 0 } });
    expect(placed.get('a')).toEqual({ x: 0, y: 0 });
    expect(placed.get('b')!.x).toBe(140);
    expect(placed.get('c')).toEqual({ x: 140, y: 70 });
    expect(placed.get('d')!.x).toBe(280);
    // An item no connector touches goes after the diagram, not into its first layer.
    const loose = boardLayout([...items, { id: 'note', box: { x: 0, y: 0, width: 400, height: 200 } }], [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']], {
      layout: 'flow',
      gap: 20,
      direction: 'right',
      origin: { x: 0, y: 0 },
    });
    expect(loose.get('b')!.x).toBe(140);
    expect(loose.get('note')!.x).toBe(420);
    const grid = boardLayout(items, [], { layout: 'grid', gap: 10, columns: 2, direction: 'right', origin: { x: 5, y: 5 } });
    expect([...grid.values()]).toEqual([{ x: 5, y: 5 }, { x: 115, y: 5 }, { x: 5, y: 65 }, { x: 115, y: 65 }]);
  });

  it('gives a card to this Agent when told "me", and lists its cards', async () => {
    const FILE = '22222222-2222-4222-8222-222222222222';
    const LINE = '33333333-3333-4333-8333-333333333333';
    let sent: { changes: { type: string; props: Record<string, unknown> }[] } | undefined;
    const { json, calls } = await open((p, q, body) => {
      // The key is the principal; the Agent is `agent` (GET /me).
      if (p === '/me') return { status: 200, body: { principal: { type: 'API_KEY', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }, agent: { id: AGENT, name: 'Painter' } } };
      if (p === `/design/files/${FILE}/sessions`) return { status: 201, body: { session: 3 } };
      if (p === `/design/files/${FILE}/lines/${LINE}/changes`) {
        sent = body as typeof sent;
        return { status: 201, body: { seq: 2, duplicate: false } };
      }
      if (p === `/design/files/${FILE}/lines/${LINE}/cards`) {
        expect(q).toContain('assignee=me');
        expect(q).toContain('status=TODO%2CIN_PROGRESS');
        return { status: 200, body: { seq: 2, truncated: false, cards: [{ id: '3:1', title: 'Draw it', status: 'TODO', assignee: { kind: 'agent', id: AGENT }, startDate: null, dueDate: '2026-11-06', boardId: '1:1', boardName: 'Plan', section: null, description: null, tags: [] }] } };
      }
      return undefined;
    });
    const out = await json(USE_TOOL, {
      name: 'design_board_add',
      arguments: { file: FILE, line: LINE, board: '1:1', items: [{ type: 'card', text: 'Draw it', status: 'in_progress', assignee: 'me', due_date: '2026-11-06' }] },
    });
    expect(out.isError, JSON.stringify(out.data)).toBe(false);
    expect(sent!.changes[0]).toMatchObject({ type: 'CARD', props: { text: 'Draw it', cardStatus: 'IN_PROGRESS', cardAssignee: { kind: 'agent', id: AGENT }, cardDueDate: '2026-11-06' } });
    const list = await json(USE_TOOL, { name: 'design_board_cards', arguments: { file: FILE, line: LINE, assignee: 'me', status: ['todo', 'in_progress'] } });
    expect(list.isError, JSON.stringify(list.data)).toBe(false);
    expect(list.data).toMatchObject({ cards: [{ id: '3:1', status: 'todo', due_date: '2026-11-06', board: { id: '1:1', name: 'Plan' } }] });
    expect(calls.filter((c) => c === '/me')).toHaveLength(1);
  });

  it('lays a mind map out around its root, branches on both sides, children beside their parent', () => {
    const box = { x: 0, y: 0, width: 100, height: 40 };
    const ids = ['root', 'a', 'b', 'a1', 'a2', 'b1', 'loose'];
    const placed = boardLayout(
      ids.map((id) => ({ id, box })),
      [['root', 'a'], ['root', 'b'], ['a', 'a1'], ['a', 'a2'], ['b', 'b1']],
      { layout: 'mindmap', gap: 20, direction: 'right', origin: { x: 0, y: 0 } },
    );
    expect(placed.get('root')).toEqual({ x: 0, y: 0 });
    const [a, b] = [placed.get('a')!, placed.get('b')!];
    // One branch to each side.
    expect(Math.sign(a.x) * Math.sign(b.x)).toBe(-1);
    // A parent sits level with the middle of its children.
    const [a1, a2] = [placed.get('a1')!, placed.get('a2')!];
    expect(a.y).toBe((a1.y + a2.y) / 2);
    expect(Math.abs(a1.x)).toBeGreaterThan(Math.abs(a.x));
    // What the tree does not reach goes below it.
    expect(placed.get('loose')!.y).toBeGreaterThan(Math.max(a1.y, a2.y, placed.get('b1')!.y));
  });

  it('makes a link card from an address, and refuses a link without one', async () => {
    const FILE = '22222222-2222-4222-8222-222222222222';
    const LINE = '33333333-3333-4333-8333-333333333333';
    let sent: { changes: { type: string; props: Record<string, unknown> }[] } | undefined;
    const { json } = await open((p, _q, body) => {
      if (p === `/design/files/${FILE}/sessions`) return { status: 201, body: { session: 3 } };
      if (p === `/design/files/${FILE}/lines/${LINE}/changes`) {
        sent = body as typeof sent;
        return { status: 201, body: { seq: 2, duplicate: false } };
      }
      return undefined;
    });
    const ok = await json(USE_TOOL, { name: 'design_board_add', arguments: { file: FILE, line: LINE, board: '1:1', items: [{ type: 'link', url: 'https://fonts.google.com/' }] } });
    expect(ok.isError, JSON.stringify(ok.data)).toBe(false);
    expect(sent!.changes[0]).toMatchObject({ type: 'LINK_CARD', props: { linkUrl: 'https://fonts.google.com/' } });
    const bad = await json(USE_TOOL, { name: 'design_board_add', arguments: { file: FILE, line: LINE, board: '1:1', items: [{ type: 'link' }] } });
    expect(bad.isError).toBe(true);
  });
});

describe('voting and summoning (connector 1A)', () => {
  const FILE = '22222222-2222-4222-8222-222222222222';
  const LINE = '33333333-3333-4333-8333-333333333333';
  async function board(route: (path: string, query: string, body: unknown) => Answer | undefined) {
    const opened = await open(route);
    const call = (name: string, args: Record<string, unknown>) => opened.json(USE_TOOL, { name, arguments: { file: FILE, line: LINE, ...args } });
    return { ...opened, call };
  }

  it('runs a board vote in a draft: start, cast, end, and lists them', async () => {
    const seen: { method?: string; path: string; body: unknown }[] = [];
    const { call } = await board((p, _q, body) => {
      if (p.includes('/votes') || p.endsWith('/end') || p.includes('/casts/')) {
        seen.push({ path: p, body });
        return { status: 200, body: { id: 'v1', lineId: LINE, boardId: '7:1', votesPerPerson: 3, anonymous: false, votes: [] } };
      }
      return undefined;
    });
    expect((await call('design_board_vote', { action: 'start', board: '7:1', votes_per_person: 3, duration_ms: 60_000 })).isError).toBe(false);
    expect(seen[0]).toEqual({ path: `/design/files/${FILE}/lines/${LINE}/boards/7%3A1/votes`, body: { votesPerPerson: 3, durationMs: 60_000 } });
    expect((await call('design_board_vote', { action: 'cast', vote: 'v1', item: '7:2', count: 2 })).isError).toBe(false);
    expect(seen[1]).toEqual({ path: '/design/votes/v1/casts/7%3A2', body: { count: 2 } });
    expect((await call('design_board_vote', { action: 'end', vote: 'v1' })).isError).toBe(false);
    expect(seen[2]!.path).toBe('/design/votes/v1/end');
    const list = await call('design_board_vote', { action: 'list', board: '7:1' });
    expect(list.data).toMatchObject({ line: LINE, id: 'v1' });
    // Refused before any request.
    const before = seen.length;
    for (const bad of [
      { action: 'start' },
      { action: 'cast', vote: 'v1', item: '7:2' },
      { action: 'end' },
      { action: 'cast', vote: 'v1', item: '7:2', count: 1, anonymous: true },
      { action: 'start', board: '7:1', votes_per_person: 100 },
    ]) {
      expect((await call('design_board_vote', bad)).isError, JSON.stringify(bad)).toBe(true);
    }
    expect(seen).toHaveLength(before);
  });

  it('summons people to a box on a page of the draft', async () => {
    let sent: unknown;
    const { call } = await board((p, _q, body) => {
      if (p !== `/design/files/${FILE}/lines/${LINE}/summon`) return undefined;
      sent = body;
      return { status: 200, body: { lineId: LINE, page: '0:1', rect: (body as { rect: unknown }).rect, nextAllowedAt: '2026-12-08T15:00:05Z' } };
    });
    const rect = { x: 10, y: 20, width: 300, height: 200 };
    const out = await call('design_summon', { page: '0:1', rect });
    expect(out.isError, JSON.stringify(out.data)).toBe(false);
    expect(sent).toEqual({ page: '0:1', rect });
    expect(out.data).toMatchObject({ nextAllowedAt: '2026-12-08T15:00:05Z' });
    expect((await call('design_summon', { page: '0:1', rect: { ...rect, width: 0 } })).isError).toBe(true);
  });
});
