import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';

import type { TakeidaClient } from '../src/client/TakeidaClient.js';
import { writeVault } from '../src/export/writeVault.js';

/* The LICENSE a vault carries at its root (licences spec §3.4): written from
 * the manifest's text, never over a document of the Concept's own. */

const LICENSE_TEXT = 'Notes\n\nLicensed under CC BY 4.0 (SPDX: CC-BY-4.0).\n\nSPDX-License-Identifier: CC-BY-4.0\n';

function manifest(paths: string[], withLicence = true) {
  return {
    exportId: 'e1',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    concept: { identifier: 'abcdefgh', name: 'Notes', description: null, about: null },
    paths,
    documentCount: paths.length,
    danglingLinks: [],
    attachments: [],
    ...(withLicence
      ? { licence: { id: 'CC-BY-4.0', name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', file: { path: 'LICENSE', text: LICENSE_TEXT } } }
      : {}),
    documents: paths.map((path) => ({ path, title: path, body: `# ${path}\n`, frontmatter: {}, contentHash: 'h' })),
    cursor: null,
  };
}

/// A client that answers the open with `body` and is never asked for a page.
const clientFor = (body: unknown) =>
  ({
    post: async (_path: string, schema: z.ZodTypeAny) => schema.parse(body),
    get: async () => {
      throw new Error('no page expected');
    },
  }) as unknown as TakeidaClient;

let root: string | null = null;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = null;
});

async function vault(body: unknown) {
  root = await mkdtemp(join(tmpdir(), 'vault-'));
  await writeVault({ client: clientFor(body), root, into: 'out', conceptPath: '/c/abcdefgh' });
  return join(root, 'out', 'Notes');
}

describe('the vault’s LICENSE', () => {
  it('is written at the root from the manifest, and named in takeida.json', async () => {
    const dir = await vault(manifest(['README.md']));
    expect(await readFile(join(dir, 'LICENSE'), 'utf8')).toBe(LICENSE_TEXT);
    const meta = JSON.parse(await readFile(join(dir, 'takeida.json'), 'utf8'));
    expect(meta.licence).toEqual({ id: 'CC-BY-4.0', name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', file: 'LICENSE' });
  });

  it('never overwrites the Concept’s own LICENSE document: ours goes beside it', async () => {
    const dir = await vault(manifest(['LICENSE', 'README.md']));
    expect(await readFile(join(dir, 'LICENSE'), 'utf8')).toBe('# LICENSE\n');
    expect(await readFile(join(dir, 'LICENSE.takeida'), 'utf8')).toBe(LICENSE_TEXT);
  });

  it('writes none when an older server sends no licence', async () => {
    const dir = await vault(manifest(['README.md'], false));
    await expect(readFile(join(dir, 'LICENSE'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
