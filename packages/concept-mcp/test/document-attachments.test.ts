import { describe, expect, it } from 'vitest';

import { ALL_TOOLS } from '../src/registry.js';
import { safeFilename } from '../src/shaping/filename.js';

/* takeida_get_document_attachments, ported from the agent harness: list a document's attachments, or fetch one. Where the host can save a
 * file (`saveDownload`), the answer is its path; where it can't, the
 * short-lived link. The download itself (retries, the deadline, the folder
 * fence) is the host's and is tested there. These are the cases every host
 * shares, from the harness's own tests. */

const DOC = '11111111-1111-4111-8111-111111111111';
const ATT = '33333333-3333-4333-8333-333333333333';
const BIG = '44444444-4444-4444-8444-444444444444';
const LINK = 'https://storage.test/signed/sheet01.jpg?sig=abc';

type Call = { path: string; query?: unknown };
type Saver = (url: string, attachmentId: string, filename: string) => Promise<{ path: string; byteSize: number }>;

function harness(saveDownload?: Saver) {
  const calls: Call[] = [];
  const get = async (path: string, _schema: unknown, o: { query?: unknown } = {}) => {
    calls.push({ path, query: o.query });
    if (path.endsWith('/attachments')) {
      return {
        items: [
          { id: ATT, documentId: DOC, filename: '../../etc/sheet 01.png', mimeType: 'image/png', byteSize: 11, width: 2, height: 2 },
          { id: BIG, documentId: DOC, filename: 'ref.mp4', mimeType: 'video/mp4', byteSize: 30 * 1024 * 1024, width: null, height: null },
        ],
      };
    }
    if (path.endsWith(`/attachments/${ATT}`)) return { url: LINK, expiresIn: 900 };
    throw new Error(`unexpected ${path}`);
  };
  const ctx = {
    client: { get },
    defaultConcept: 'wusu',
    defaultDraft: null,
    ...(saveDownload ? { saveDownload } : {}),
  } as unknown as Parameters<(typeof ALL_TOOLS)[number]['execute']>[1];
  const tool = ALL_TOOLS.find((t) => t.name === 'takeida_get_document_attachments')!;
  const run = (args: Record<string, unknown>) => tool.execute(args, ctx) as Promise<Record<string, any>>;
  return { calls, run };
}

describe('takeida_get_document_attachments', () => {
  it('lists a document\'s attachments, on the Draft asked for', async () => {
    const h = harness();
    const out = await h.run({ documentId: DOC, draft: 'agent/x' });
    expect(out.file).toBeNull();
    expect(out.attachments.map((a: { id: string }) => a.id)).toEqual([ATT, BIG]);
    expect(h.calls).toEqual([{ path: expect.stringMatching(new RegExp(`/documents/${DOC}/attachments$`)), query: { draft: 'agent/x' } }]);
  });

  it('hands back the link where the host has nowhere to save', async () => {
    const out = await harness().run({ documentId: DOC, attachmentId: ATT });
    expect(out.file).toMatchObject({ id: ATT, path: null, downloadUrl: LINK });
  });

  it('saves through the host where it can, and answers the path', async () => {
    const saved: unknown[] = [];
    const h = harness(async (url, id, filename) => {
      saved.push([url, id, filename]);
      return { path: `/media/s/takeida/${id}-sheet_01.png`, byteSize: 11 };
    });
    const out = await h.run({ documentId: DOC, attachmentId: ATT });
    expect(saved).toEqual([[LINK, ATT, '../../etc/sheet 01.png']]);
    expect(out.file).toMatchObject({ path: `/media/s/takeida/${ATT}-sheet_01.png`, downloadUrl: null, byteSize: 11 });
  });

  it('refuses a file over 20 MB before asking for its link', async () => {
    const h = harness();
    await expect(h.run({ documentId: DOC, attachmentId: BIG })).rejects.toThrow(/ref\.mp4 is 31457280 bytes/);
    expect(h.calls).toHaveLength(1);
  });

  it('names the attachments it has when asked for one it does not', async () => {
    const err = await harness()
      .run({ documentId: DOC, attachmentId: '55555555-5555-4555-8555-555555555555' })
      .catch((e: Error) => e);
    expect(String(err)).toContain(`${ATT} (sheet_01.png)`);
    expect(String(err)).toContain('pass that `draft`');
  });
});

describe('safeFilename', () => {
  it('drops folders, odd characters and leading dots', () => {
    expect(safeFilename('../../etc/passwd')).toBe('passwd');
    expect(safeFilename('C:\\x\\shot 1 (final).png')).toBe('shot_1_final_.png');
    expect(safeFilename('.bashrc')).toBe('bashrc');
    expect(safeFilename('...')).toBe('attachment');
    expect(safeFilename('')).toBe('attachment');
  });

  it('keeps the extension when it shortens a long name', () => {
    const name = safeFilename(`${'a'.repeat(300)}.jpeg`);
    expect(name).toHaveLength(120);
    expect(name.endsWith('.jpeg')).toBe(true);
  });
});
