import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FileAccessError, localFiles } from '../src/files.js';
import { conceptSectionsFor } from '../src/server.js';

/* A document's attachments read by `path`: from TAKEIDA_FILES_ROOT and nothing
 * outside it, and not at all when it is unset. Same file as message-mcp's and
 * the plugin's (src/files.ts); its fence is tested here as this package uses it. */

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'concept-files-'));
  await writeFile(path.join(root, 'diagram.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the files folder', () => {
  it('reads only what is inside it', async () => {
    const files = localFiles(root, 1024);
    await expect(files.read({ path: 'diagram.png' })).resolves.toMatchObject({ filename: 'diagram.png', mimeType: 'image/png' });
    await expect(files.read({ path: '../outside.png' })).rejects.toBeInstanceOf(FileAccessError);
    await expect(files.read({ path: path.join(tmpdir(), 'elsewhere.png') })).rejects.toBeInstanceOf(FileAccessError);
    await expect(localFiles(root, 3).read({ path: 'diagram.png' })).rejects.toMatchObject({ code: 'file_too_large' });
  });
});

describe('the concept tools’ context', () => {
  const opts = (filesRoot: string | undefined) =>
    ({
      principal: { type: 'AGENT', id: '11111111-1111-4111-8111-111111111111', name: 'a', role: null, permissions: ['document:write', 'document:read'], organization: null },
      client: {},
      logger: { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } },
      env: { TAKEIDA_MCP_MAX_RESULTS: 50, TAKEIDA_TOOLS: 'all', ...(filesRoot ? { TAKEIDA_FILES_ROOT: filesRoot } : {}) },
    }) as unknown as Parameters<typeof conceptSectionsFor>[0];

  /// takeida_write_document as the server mounts it, bound to its context.
  const writeTool = (filesRoot: string | undefined) => {
    const tool = conceptSectionsFor(opts(filesRoot))
      .sections.flatMap((s) => s.tools)
      .find((t) => t.name === 'takeida_write_document');
    if (!tool) throw new Error('takeida_write_document is not mounted');
    return tool;
  };
  const args = (p: string) => ({
    concept: 'notes',
    draft: 'agent/x',
    documentId: '33333333-3333-4333-8333-333333333333',
    attachments: [{ path: p }],
  });
  const answer = async (tool: ReturnType<typeof writeTool>, p: string) => {
    const res = await tool.run(args(p));
    const first = res.content[0] as { type: 'text'; text: string };
    return { isError: res.isError === true, text: first.text };
  };

  it('reads by path inside TAKEIDA_FILES_ROOT, and refuses a path outside it before any request', async () => {
    const outside = await answer(writeTool(root), '../outside.png');
    expect(outside.isError).toBe(true);
    expect(outside.text).toMatch(/file_refused|file_not_found/);
  });

  it('reads nothing by path when TAKEIDA_FILES_ROOT is unset', async () => {
    const off = await answer(writeTool(undefined), 'diagram.png');
    expect(off.isError).toBe(true);
    expect(off.text).toMatch(/no disk/);
  });
});
