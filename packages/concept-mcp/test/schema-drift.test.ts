import { describe, expect, it } from 'vitest';

import { Document, DocumentSummary, WrittenDocument } from '../src/schemas/document.js';
import { ALL_TOOLS } from '../src/registry.js';

/* The three bugs an agent hit in production, pinned offline.
 *
 * All three were adapter bugs — the server answered 200 with correct data every
 * time — and none was caught by typecheck, lint or the existing suite, because
 * a hand-copied schema that disagrees with the server is valid TypeScript. The
 * payloads below are real responses from /v1/agent, trimmed.
 */

const LISTING_ROW = {
  id: '11111111-1111-4111-8111-111111111111',
  path: 'Notes/a.md',
  title: 'A',
  frontmatter: {},
  version: { id: '22222222-2222-4222-8222-222222222222', seq: 3, contentHash: 'abc' },
  provenance: {
    concept: 'wusu-development',
    draft: 'main',
    isTrunk: true,
    approvalStatus: 'approved' as const,
    proposal: null,
    stack: null,
  },
  author: { type: 'USER' as const, id: '33333333-3333-4333-8333-333333333333', name: 'Ada' },
  updatedAt: '2026-01-01T00:00:00.000Z',
  wordCount: 12,
  lineCount: 4,
};

describe('a listing row is accepted exactly as the server sends it', () => {
  it('parses without an `attachments` field', () => {
    // THE BUG: DocumentSummary inherited `attachments` as required, while the
    // server omits it from listings on purpose — two hundred rows would mean
    // two hundred visibility queries. Every takeida_list_documents and
    // takeida_search_concept call failed on a response that was entirely correct.
    const parsed = DocumentSummary.safeParse(LISTING_ROW);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('does not demand a body either', () => {
    expect('body' in LISTING_ROW).toBe(false);
    expect(DocumentSummary.safeParse(LISTING_ROW).success).toBe(true);
  });

  it('still requires the fields a listing does carry', () => {
    // Guards the opposite mistake: loosening the schema until it accepts
    // anything would hide the next drift instead of catching it.
    const { lineCount: _drop, ...missingLineCount } = LISTING_ROW;
    expect(DocumentSummary.safeParse(missingLineCount).success).toBe(false);
  });

  it('accepts a full document with a null body, which a bodyless read returns', () => {
    const parsed = Document.safeParse({
      ...LISTING_ROW,
      body: null,
      attachments: [],
      stats: {
        wordCount: 12,
        backlinkCount: 0,
        outgoingLinkCount: 0,
        size: { length: 20, max: 512 * 1024, byteSize: 20 },
        lineCount: 4,
      },
    });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    // A server from before mentions were resolved sends none: an empty list.
    expect(parsed.data?.mentions).toEqual([]);
  });

  it('carries the mentions a document read resolves', () => {
    const mention = {
      kind: 'user' as const,
      id: '44444444-4444-4444-8444-444444444444',
      found: true,
      name: 'Ada Okonkwo',
      handle: 'ada',
      avatar: 'otter',
    };
    const gone = { kind: 'concept' as const, id: 'x', found: false, name: null, handle: null, avatar: null };
    const parsed = Document.safeParse({
      ...LISTING_ROW,
      body: null,
      attachments: [],
      mentions: [mention, gone],
      stats: {
        wordCount: 12,
        backlinkCount: 0,
        outgoingLinkCount: 0,
        size: { length: 20, max: 512 * 1024, byteSize: 20 },
        lineCount: 4,
      },
    });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.mentions).toEqual([mention, gone]);
    // And a listing row, which the server sends without them, still parses.
    expect(DocumentSummary.safeParse(LISTING_ROW).success).toBe(true);
  });
});

describe('append and prepend address a document the way the route does', () => {
  // THE BUG: the route is `/documents/:id/{append,prepend}` and `:id` is
  // validated as a uuid, but the tool sent a PATH — so every call 400'd.
  for (const name of ['takeida_append_document', 'takeida_prepend_document'] as const) {
    it(`${name} takes a documentId, not a path`, () => {
      const tool = ALL_TOOLS.find((t) => t.name === name);
      expect(tool, `${name} is missing from the registry`).toBeDefined();

      const shape = (tool!.inputSchema as unknown as { shape: Record<string, unknown> }).shape;
      expect(Object.keys(shape)).toContain('documentId');
      expect(Object.keys(shape)).not.toContain('path');
    });

    it(`${name} rejects a path where the id goes`, () => {
      const tool = ALL_TOOLS.find((t) => t.name === name)!;
      const result = (tool.inputSchema as unknown as {
        safeParse: (v: unknown) => { success: boolean };
      }).safeParse({ documentId: 'Notes/a.md', text: 'x' });
      expect(result.success).toBe(false);
    });

    // THE SECOND BUG, found by a live sweep: the route validates `AppendBody`,
    // whose field is `content`, and the tool posted `text` — so every call
    // failed validation after the documentId fix above had made it reach the
    // route at all. Asserted on the body actually handed to the client, since
    // no schema in this package describes the request side.
    it(`${name} posts the text as \`content\`, the field the route validates`, async () => {
      const tool = ALL_TOOLS.find((t) => t.name === name)!;
      const posted: { path: string; body: unknown }[] = [];
      const client = {
        post: async (path: string, _schema: unknown, opts: { body: unknown }) => {
          posted.push({ path, body: opts.body });
          // The least a real save answers with. The tools now check provenance
          // and shape the result, so a bare `{}` is no longer a stand-in.
          return {
            body: 'hello',
            provenance: { draft: 'ada/probe', isTrunk: false, approvalStatus: 'unapproved' },
            version: { seq: 2 },
            stats: { lineCount: 1 },
            lineChange: { startLine: 1, endLine: 1, linesAdded: 1, linesRemoved: 0 },
          };
        },
      };
      const ctx = { client, defaultConcept: null, defaultDraft: null } as unknown as Parameters<
        typeof tool.execute
      >[1];

      await tool.execute(
        {
          concept: 'fdkqnv4s',
          draft: 'ada/probe',
          documentId: '00000000-0000-4000-8000-000000000000',
          text: 'hello',
        },
        ctx,
      );

      expect(posted).toHaveLength(1);
      expect(posted[0]!.body).toEqual({ content: 'hello' });
      expect(posted[0]!.body).not.toHaveProperty('text');
    });
  }
});

describe('an Agent’s write response', () => {
  // The server names no author on an Agent's write — the Agent knows it made
  // it — so a write response must parse with `author` absent.
  const WRITTEN = {
    ...LISTING_ROW,
    body: '# Title',
    attachments: [],
    stats: {
      wordCount: 1,
      backlinkCount: 0,
      outgoingLinkCount: 0,
      size: { length: 7, max: 512 * 1024, byteSize: 7 },
      lineCount: 1,
    },
    lineChange: null,
  };

  it('parses without an author', () => {
    const { author: _drop, ...agentWrite } = WRITTEN;
    const parsed = WrittenDocument.safeParse(agentWrite);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.author).toBeUndefined();
  });

  it('and still accepts one when a person wrote it', () => {
    expect(WrittenDocument.safeParse(WRITTEN).success).toBe(true);
  });
});
