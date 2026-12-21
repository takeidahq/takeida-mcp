import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ALL_TOOLS } from '../src/registry.js';
import { MAX_INLINE_ATTACHMENT_BYTES, mimeOf } from '../src/tools/documents.js';

/* Files that travel with takeida_write_document: stored on the document (on the
 * Draft), placed in the body where it says ![[attachment:<filename>]], or added
 * to an existing document without touching its body.
 *
 * Mirrors takeida-connector/everything-connector/test/attachments.test.ts. The server's three steps —
 * register (a signed upload and the file's tag), upload straight to storage,
 * confirm — are answered by a stub client; storage by a stubbed fetch. */

const DOC = '33333333-3333-4333-8333-333333333333';
const ATT = '55555555-5555-4555-8555-555555555555';
const TAG = `![[att:${ATT}]]`;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

function written(body: string, seq: number) {
  return {
    id: DOC,
    path: 'notes/a.md',
    title: 'A',
    body,
    frontmatter: {},
    version: { id: '44444444-4444-4444-8444-444444444444', seq, contentHash: 'abc' },
    provenance: { concept: 'product-knowledge', draft: 'agent/x', isTrunk: false, approvalStatus: 'unapproved' as const, proposal: null, stack: null },
    stats: { wordCount: 1, backlinkCount: 0, outgoingLinkCount: 0, size: { length: body.length, max: 512 * 1024, byteSize: body.length }, lineCount: 1 },
    attachments: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    lineChange: null,
  };
}

type Call = { method: string; path: string; body?: unknown; query?: unknown };

type Reader = (path: string, filename?: string) => Promise<{ filename: string; mimeType: string; bytes: Buffer }>;

function harness(opts: { storageStatus?: number; readAttachment?: Reader } = {}) {
  const calls: Call[] = [];
  const uploads: { url: string; bytes: Buffer; type: string | undefined }[] = [];
  let seq = 1;
  const respond = (method: string) => async (path: string, _schema: unknown, o: { body?: Record<string, unknown>; query?: unknown } = {}) => {
    calls.push({ method, path, body: o.body, query: o.query });
    if (path.endsWith('/attachments')) return { attachmentId: ATT, tag: TAG, uploadUrl: 'https://r2.test/upload', expiresIn: 900 };
    if (path.endsWith('/confirm')) return { id: ATT };
    if (method === 'get') return written('existing body', 7);
    seq += 1;
    return written(typeof o.body?.body === 'string' ? o.body.body : '', seq);
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { headers: Record<string, string>; body: Uint8Array }) => {
      uploads.push({ url, bytes: Buffer.from(init.body), type: init.headers['content-type'] });
      return { status: opts.storageStatus ?? 200 } as Response;
    }),
  );
  const ctx = {
    client: { post: respond('post'), put: respond('put'), get: respond('get') },
    defaultConcept: 'product-knowledge',
    defaultDraft: 'agent/x',
    ...(opts.readAttachment ? { readAttachment: opts.readAttachment } : {}),
  } as unknown as Parameters<(typeof ALL_TOOLS)[number]['execute']>[1];
  const write = ALL_TOOLS.find((t) => t.name === 'takeida_write_document')!;
  const run = (args: Record<string, unknown>) => write.execute(args, ctx) as Promise<Record<string, unknown>>;
  return { calls, uploads, run };
}

const png = { filename: 'diagram.png', content_base64: PNG.toString('base64') };

afterEach(() => vi.unstubAllGlobals());

describe('takeida_write_document with attachments', () => {
  it('creates the document, stores the file, then places its tag where the body asked', async () => {
    const h = harness();
    const out = await h.run({ path: 'notes/a.md', body: 'Before\n\n![[attachment:diagram.png]]\n\nAfter', attachments: [png] });

    const [create, register, confirm, place] = h.calls;
    expect(create).toMatchObject({ method: 'post', path: expect.stringMatching(/\/documents$/) });
    // Created without the placeholder: it is not a link to anything.
    expect((create!.body as { body: string }).body).toBe('Before\n\n\n\nAfter');
    expect(register).toMatchObject({
      method: 'post',
      path: expect.stringContaining(`/documents/${DOC}/attachments`),
      query: { draft: 'agent/x' },
      body: { filename: 'diagram.png', mimeType: 'image/png', byteSize: PNG.length, contentHash: createHash('sha256').update(PNG).digest('hex') },
    });
    expect(h.uploads).toEqual([{ url: 'https://r2.test/upload', bytes: PNG, type: 'image/png' }]);
    expect(confirm).toMatchObject({ method: 'post', path: expect.stringContaining(`/attachments/${ATT}/confirm`) });
    // The placeholder becomes the file's real tag, guarded by the version just made.
    expect(place).toMatchObject({ method: 'put', body: { body: `Before\n\n${TAG}\n\nAfter`, expectedVersion: 2 } });
    expect(out.stored_files).toEqual([{ filename: 'diagram.png', attachmentId: ATT, tag: TAG, mimeType: 'image/png', byteSize: PNG.length, embedded: true }]);
    expect(String(out.note)).toContain('1 file stored on the document, 1 shown in the body');
  });

  it('adds files to an existing document without touching its body', async () => {
    const h = harness();
    const out = await h.run({ documentId: DOC, attachments: [png] });
    expect(h.calls.map((c) => c.method)).toEqual(['post', 'post', 'get']);
    expect(h.calls.some((c) => c.method === 'put')).toBe(false);
    expect(out).toMatchObject({ id: DOC, stored_files: [{ tag: TAG, embedded: false }] });
    expect(String(out.note)).toMatch(/body is unchanged.*place the others with their `tag`/);
  });

  it('replaces a body with the tags of the files sent beside it, files first', async () => {
    const h = harness();
    await h.run({ documentId: DOC, body: 'See ![[attachment:diagram.png]]', expectedVersion: 7, attachments: [png] });
    const put = h.calls.find((c) => c.method === 'put');
    expect(h.calls.indexOf(put!)).toBe(2);
    expect(put!.body).toMatchObject({ body: `See ${TAG}`, expectedVersion: 7 });
  });

  it('checks every file before writing anything', async () => {
    const h = harness();
    await expect(h.run({ path: 'n.md', body: '![[attachment:missing.png]]', attachments: [png] })).rejects.toThrow(/missing\.png.*not among/);
    await expect(h.run({ path: 'n.md', body: 'x', attachments: [png, png] })).rejects.toThrow(/Two files are named/);
    await expect(h.run({ path: 'n.md', body: 'x', attachments: [{ filename: 'a.txt', content_base64: 'not base64!!' }] })).rejects.toThrow(/not base64/);
    const big = Buffer.alloc(MAX_INLINE_ATTACHMENT_BYTES + 1).toString('base64');
    await expect(h.run({ path: 'n.md', body: 'x', attachments: [{ filename: 'big.bin', content_base64: big }] })).rejects.toThrow(/at most/);
    await expect(h.run({ documentId: DOC })).rejects.toThrow(/Nothing to write/);
    expect(h.calls).toEqual([]);
  });

  it('stops, unconfirmed, when storage refuses the bytes', async () => {
    const h = harness({ storageStatus: 403 });
    await expect(h.run({ documentId: DOC, attachments: [png] })).rejects.toThrow(/Storage refused "diagram.png" \(403\)/);
    expect(h.calls.some((c) => c.path.endsWith('/confirm'))).toBe(false);
  });

  it('writes as it always did when no files are sent', async () => {
    const h = harness();
    await h.run({ documentId: DOC, body: 'plain', expectedVersion: 3 });
    expect(h.calls).toEqual([{ method: 'put', path: expect.stringContaining(`/documents/${DOC}`), body: { body: 'plain', expectedVersion: 3 }, query: { draft: 'agent/x' } }]);
  });

  it('reads a file by path from the files folder, where the connection has one', async () => {
    const reads: string[] = [];
    const h = harness({
      readAttachment: async (p) => {
        reads.push(p);
        return { filename: 'diagram.png', mimeType: 'image/png', bytes: PNG };
      },
    });
    const out = await h.run({ documentId: DOC, body: 'See ![[attachment:diagram.png]]', attachments: [{ path: 'shots/diagram.png' }] });
    expect(reads).toEqual(['shots/diagram.png']);
    expect(h.uploads[0]?.bytes).toEqual(PNG);
    expect(h.calls.find((c) => c.method === 'put')!.body).toMatchObject({ body: `See ${TAG}` });
    expect(out.stored_files).toEqual([expect.objectContaining({ filename: 'diagram.png', embedded: true })]);
  });

  it('refuses a path where there is no disk, and says to send the bytes', async () => {
    const h = harness();
    await expect(h.run({ documentId: DOC, attachments: [{ path: 'shots/diagram.png' }] })).rejects.toThrow(/no disk.*content_base64/);
    expect(h.calls).toEqual([]);
  });

  it('takes a file as path or as content_base64, not both, and names an inline one', () => {
    const write = ALL_TOOLS.find((t) => t.name === 'takeida_write_document')!;
    const ok = (a: unknown) => write.inputSchema.safeParse({ documentId: DOC, attachments: [a] }).success;
    expect(ok({ path: 'a.png' })).toBe(true);
    expect(ok({ filename: 'a.png', content_base64: 'AAAA' })).toBe(true);
    expect(ok({ path: 'a.png', content_base64: 'AAAA', filename: 'a.png' })).toBe(false);
    expect(ok({ content_base64: 'AAAA' })).toBe(false);
    expect(ok({})).toBe(false);
  });

  it('keys a write by what its files hold, so a changed file read by path is a new write', async () => {
    let bytes = PNG;
    // For its stubbed storage; this test brings its own client.
    harness();
    const keys: unknown[] = [];
    const write = ALL_TOOLS.find((t) => t.name === 'takeida_write_document')!;
    const ctx = {
      client: {
        post: async (path: string, _s: unknown, o: { idempotencyKey?: string } = {}) => {
          if (path.endsWith('/documents')) keys.push(o.idempotencyKey);
          if (path.endsWith('/attachments')) return { attachmentId: ATT, tag: TAG, uploadUrl: 'https://r2.test/upload' };
          if (path.endsWith('/confirm')) return { id: ATT };
          return written('x', 2);
        },
        put: async () => written('x', 3),
      },
      defaultConcept: 'product-knowledge',
      defaultDraft: 'agent/x',
      readAttachment: async () => ({ filename: 'diagram.png', mimeType: 'image/png', bytes }),
    } as unknown as Parameters<(typeof ALL_TOOLS)[number]['execute']>[1];
    const args = { path: 'notes/a.md', body: 'x', attachments: [{ path: 'diagram.png' }] };
    await write.execute(args, ctx);
    bytes = Buffer.concat([PNG, Buffer.from([9])]);
    await write.execute(args, ctx);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toEqual(keys[1]);
  });

  it('works out a file’s type from its extension', () => {
    expect(mimeOf('a.PNG')).toBe('image/png');
    expect(mimeOf('report.pdf')).toBe('application/pdf');
    expect(mimeOf('noext')).toBe('application/octet-stream');
  });
});
