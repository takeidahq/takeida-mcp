import { describe, expect, it } from 'vitest';

import { TakeidaClient, type FetchLike } from '../src/client/TakeidaClient.js';
import { ALL_TOOLS } from '../src/registry.js';
import { WrittenDocument } from '../src/schemas/document.js';
import { SavedDocument, buildExcerpt, toSaved } from '../src/shaping/saved.js';
import type { ToolContext } from '../src/tools/defineTool.js';
import { env, principal, provenance, stubFetch, testLogger } from './helpers/fixtures.js';

/* The write tools answer like an editor's save: what changed, not the document.
 *
 * The server returns the whole saved body on every write; an agent appending
 * one line to a 500 KB document would otherwise get all of it back. These pin
 * that the body is gone, that what replaces it is the part the agent did NOT
 * already know, and that line numbers agree with takeida_read_lines.
 */

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

type Change = { startLine: number; endLine: number; linesAdded: number; linesRemoved: number };

function written(body: string, lineChange: Change | null, seq = 4, frontmatter: Record<string, unknown> = {}) {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    path: 'notes/a.md',
    title: 'A',
    body,
    frontmatter,
    version: { id: '44444444-4444-4444-8444-444444444444', seq, contentHash: 'abc' },
    provenance: provenance({ draft: 'agent/x', isTrunk: false, approvalStatus: 'unapproved' }),
    stats: {
      wordCount: 1,
      backlinkCount: 0,
      outgoingLinkCount: 0,
      size: { length: body.length, max: 512 * 1024, byteSize: body.length },
      lineCount: body.split('\n').length,
    },
    attachments: [],
    author: { type: 'AGENT', id: '11111111-1111-4111-8111-111111111111', name: 'a' },
    updatedAt: '2026-01-01T00:00:00.000Z',
    lineChange,
  };
}

/// The same fixture, parsed as the client would, for the direct `toSaved` tests.
const doc = (...args: Parameters<typeof written>) => WrittenDocument.parse(written(...args));

function ctx(fetchImpl: FetchLike): ToolContext {
  return {
    client: new TakeidaClient({
      baseUrl: 'https://takeida.test',
      apiKey: 'tkd_test_abc_secret',
      logger: testLogger,
      fetchImpl,
    }),
    principal: principal('EDITOR'),
    logger: testLogger,
    defaultConcept: 'product-knowledge',
    defaultDraft: 'agent/x',
    maxResults: env().TAKEIDA_MCP_MAX_RESULTS,
    exportRoot: null,
  };
}

const tool = (name: string) => {
  const t = ALL_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`no such tool: ${name}`);
  return t;
};

const DOC = '33333333-3333-4333-8333-333333333333';
const lineNumbers = (ex: { lines: { line: number }[] }) => ex.lines.map((l) => l.line);

describe('buildExcerpt', () => {
  it('shows a changed span with three lines either side, numbered like takeida_read_lines', () => {
    const body = numbered(20);
    const ex = buildExcerpt(body, { startLine: 10, endLine: 11, linesAdded: 2, linesRemoved: 1 })!;

    expect(ex.from).toBe(7);
    expect(ex.to).toBe(14);
    expect(lineNumbers(ex)).toEqual([7, 8, 9, 10, 11, 12, 13, 14]);
    // Every number points at the line it claims to.
    for (const l of ex.lines) expect(l.text).toBe(body.split('\n')[l.line - 1]);
    expect(ex.elided).toBeNull();
  });

  it('clamps at the start and end of the document', () => {
    const top = buildExcerpt(numbered(5), { startLine: 1, endLine: 1, linesAdded: 1, linesRemoved: 0 })!;
    const bottom = buildExcerpt(numbered(5), { startLine: 5, endLine: 5, linesAdded: 1, linesRemoved: 0 })!;
    expect(lineNumbers(top)).toEqual([1, 2, 3, 4]);
    expect(lineNumbers(bottom)).toEqual([2, 3, 4, 5]);
  });

  it('shows the lines around a pure deletion, which has no lines of its own', () => {
    // endLine = startLine - 1: two lines were removed where line 6 now is.
    const ex = buildExcerpt(numbered(10), { startLine: 6, endLine: 5, linesAdded: 0, linesRemoved: 2 })!;
    expect(lineNumbers(ex)).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('keeps the head and tail of a long change and says what it left out', () => {
    const ex = buildExcerpt(numbered(200), { startLine: 50, endLine: 149, linesAdded: 100, linesRemoved: 0 })!;
    const nums = lineNumbers(ex);

    expect(nums[0]).toBe(47);
    expect(nums).toContain(69); // last line of the 20-line head
    expect(nums).not.toContain(70);
    expect(nums).not.toContain(144);
    expect(nums).toContain(145); // first line of the 5-line tail
    expect(nums[nums.length - 1]).toBe(152);
    expect(ex.elided).toEqual({ from: 70, to: 144 });
  });

  it('is null when nothing changed', () => {
    expect(buildExcerpt('x', null)).toBeNull();
  });
});

describe('toSaved', () => {
  it('drops the body key entirely rather than nulling it', () => {
    const out = toSaved(doc(numbered(10), { startLine: 10, endLine: 10, linesAdded: 1, linesRemoved: 0 }), 'append');
    expect(out).not.toHaveProperty('body');
    expect(SavedDocument.safeParse(out).success).toBe(true);
  });

  it('keeps the body when asked', () => {
    const out = toSaved(doc('a\nb', null), 'write', true);
    expect(out.body).toBe('a\nb');
    expect(out.note).toContain('included because you asked');
  });

  it('gives a whole-document write no excerpt — the writer sent every line', () => {
    const out = toSaved(doc(numbered(10), { startLine: 3, endLine: 3, linesAdded: 1, linesRemoved: 1 }), 'write');
    expect(out).not.toHaveProperty('excerpt');
    expect(out.note).toContain('lines 3-3 (+1 -1)');
  });

  it('says "created" for a first version, which has no range to report', () => {
    expect(toSaved(doc('# New\n\nbody', null, 1), 'write').note).toMatch(/^Created, 3 lines\./);
  });

  it('says the body is unchanged, not that nothing changed', () => {
    const out = toSaved(doc('same', null, 7), 'patch');
    expect(out.excerpt).toBeNull();
    expect(out.note).toContain('the body is unchanged');
  });

  it('names the version to pass as expectedVersion, and says no read-back is needed', () => {
    const out = toSaved(doc('a', { startLine: 1, endLine: 1, linesAdded: 1, linesRemoved: 1 }, 9), 'patch');
    expect(out.note).toContain('Version 9');
    expect(out.note).toContain('expectedVersion');
    expect(out.note).toContain('do not need to read it back');
  });

  it('points at takeida_read_lines when it left part of a long change out', () => {
    const out = toSaved(
      doc(numbered(200), { startLine: 50, endLine: 149, linesAdded: 100, linesRemoved: 0 }),
      'append',
    );
    expect(out.note).toContain('Lines 70-144');
    expect(out.note).toContain('takeida_read_lines');
  });
});

describe('the five write tools', () => {
  const cases: [string, Record<string, unknown>, 'excerpt' | null][] = [
    ['takeida_write_document', { documentId: DOC, body: 'x' }, null],
    [
      'takeida_patch_document',
      { documentId: DOC, target: { kind: 'heading', value: 'A' }, operation: 'append', content: 'x' },
      'excerpt',
    ],
    ['takeida_append_document', { documentId: DOC, text: 'x' }, 'excerpt'],
    ['takeida_prepend_document', { documentId: DOC, text: 'x' }, 'excerpt'],
    ['takeida_manage_frontmatter', { documentId: DOC, key: 'status', value: 'draft' }, null],
  ];

  for (const [name, args, extra] of cases) {
    it(`${name} returns no body, a note and the version`, async () => {
      const { fetch } = stubFetch([
        {
          body: written(numbered(30), { startLine: 30, endLine: 30, linesAdded: 1, linesRemoved: 0 }, 5, {
            status: 'draft',
          }),
        },
      ]);

      const out = (await tool(name).execute(args, ctx(fetch))) as Record<string, unknown>;

      expect(out).not.toHaveProperty('body');
      expect(out['note']).toEqual(expect.stringContaining('Version 5'));
      expect((out['version'] as { seq: number }).seq).toBe(5);
      expect(out['provenance']).toBeTruthy();
      expect(out['frontmatter']).toEqual({ status: 'draft' });
      if (extra) expect(out[extra]).toBeTruthy();
      else expect(out).not.toHaveProperty('excerpt');
      expect(tool(name).outputSchema.safeParse(out).success).toBe(true);
    });

    it(`${name} returns the body with includeBody`, async () => {
      const { fetch } = stubFetch([{ body: written('kept\ntext', null) }]);
      const out = (await tool(name).execute({ ...args, includeBody: true }, ctx(fetch))) as Record<string, unknown>;
      expect(out['body']).toBe('kept\ntext');
    });
  }

  it('reports a frontmatter patch the way manage_frontmatter does, with no excerpt', async () => {
    const { fetch } = stubFetch([{ body: written('a', null, 5, { status: 'done' }) }]);
    const out = (await tool('takeida_patch_document').execute(
      { documentId: DOC, target: { kind: 'frontmatter', value: 'status' }, operation: 'replace', content: '"done"' },
      ctx(fetch),
    )) as Record<string, unknown>;
    expect(out).not.toHaveProperty('excerpt');
    expect(out['note']).toEqual(expect.stringContaining('Frontmatter saved'));
  });

  it('sends frontmatter as a typed value, removal as `remove`, and add-mode as `append`', async () => {
    // The route used to take only text and guess its type: a JSON-encoded
    // string kept its quotes, "02134" became a number, and "omit value to
    // remove" stored an empty string. It now takes `value` as typed.
    const sent = async (args: Record<string, unknown>) => {
      const { fetch, requests } = stubFetch([{ body: written('a', null) }]);
      await tool('takeida_manage_frontmatter').execute({ documentId: DOC, key: 'k', ...args }, ctx(fetch));
      return JSON.parse(requests[0]!.body!) as Record<string, unknown>;
    };

    expect(await sent({ value: '02134' })).toMatchObject({ operation: 'replace', value: '02134' });
    expect(await sent({ value: 3 })).toMatchObject({ operation: 'replace', value: 3 });
    expect(await sent({ value: ['a', 'b'] })).toMatchObject({ operation: 'replace', value: ['a', 'b'] });
    expect(await sent({ value: 'new-tag', mode: 'add' })).toMatchObject({ operation: 'append', value: 'new-tag' });

    const removal = await sent({});
    expect(removal['operation']).toBe('remove');
    expect(removal).not.toHaveProperty('value');
    expect(removal).not.toHaveProperty('content');
    // No text form at all any more — nothing for the route to guess from.
    expect(await sent({ value: 'x' })).not.toHaveProperty('content');
  });

  it('refuses add-mode with nothing to add, rather than removing the key', async () => {
    const { fetch, requests } = stubFetch([]);
    await expect(
      tool('takeida_manage_frontmatter').execute({ documentId: DOC, key: 'tags', mode: 'add' }, ctx(fetch)),
    ).rejects.toThrow(/needs a `value`/);
    expect(requests).toHaveLength(0);
  });

  it('keeps includeBody out of the idempotency key: it shapes the answer, not the write', async () => {
    // A retry that differs only in includeBody is the same save, and must not
    // be applied twice.
    const a = stubFetch([{ body: written('a', null) }]);
    const b = stubFetch([{ body: written('a', null) }]);
    await tool('takeida_append_document').execute({ documentId: DOC, text: 'x' }, ctx(a.fetch));
    await tool('takeida_append_document').execute({ documentId: DOC, text: 'x', includeBody: true }, ctx(b.fetch));

    const key = a.requests[0]!.headers['idempotency-key'];
    expect(key).toBeTruthy();
    expect(b.requests[0]!.headers['idempotency-key']).toBe(key);
  });
});
