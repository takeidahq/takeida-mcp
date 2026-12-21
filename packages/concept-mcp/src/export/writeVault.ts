import { writeFile } from 'node:fs/promises';
import { z } from 'zod';

import type { TakeidaClient } from '../client/TakeidaClient.js';
import { assembleDocument, type PlacedAttachment } from './assemble.js';
import {
  attachmentFilename,
  ensureParent,
  prepareRoot,
  safeDocumentPath,
  within,
} from './destination.js';

/* Writing a Concept to disk.
 *
 * **The server ships parts and this assembles them.** An export page returns
 * `path`, `title`, `body` and `frontmatter` separately, and nothing on the wire
 * is a `.md` file — see CR-6.5a in the CLI PRD, which states the same contract
 * for the CLI. Three jobs happen here and nowhere else: joining frontmatter to
 * body, fetching attachments from their presigned URLs, and rewriting the
 * attachment tags to the filenames each was written under.
 *
 * The third is why the split falls where it does. The server does not know
 * where the vault lives or what the files will be called, so it cannot resolve
 * an attachment tag — and a server that joined the frontmatter but left the
 * tags would return something that LOOKS finished and opens with every image
 * broken.
 */

/// What the server sends when an export opens. Only the fields the writer uses:
/// unknown keys are dropped by Zod rather than refused, so a server that adds
/// one does not break an adapter that has not been rebuilt.
const ExportManifest = z.object({
  exportId: z.string(),
  expiresAt: z.string(),
  reopened: z.boolean().optional(),
  concept: z.object({
    identifier: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    about: z.string().nullable(),
  }),
  paths: z.array(z.string()),
  documentCount: z.number().int(),
  danglingLinks: z.array(
    z.object({ fromPath: z.string(), targetPath: z.string(), raw: z.string() }),
  ),
  attachments: z.array(
    z.object({
      id: z.string(),
      documentPath: z.string(),
      filename: z.string(),
      mimeType: z.string(),
      byteSize: z.number().int(),
      contentHash: z.string(),
      downloadUrl: z.string(),
    }),
  ),
  budget: z.object({ remaining: z.number().int(), limit: z.number().int() }).optional(),
  // The Concept's licence, and the LICENSE file to write at the vault's root
  // (licences spec §3.4). Optional so an older server still exports.
  licence: z
    .object({
      id: z.string(),
      name: z.string(),
      url: z.string().nullable(),
      file: z.object({ path: z.literal('LICENSE'), text: z.string() }),
    })
    .optional(),
  // The first page rides along with the manifest, so a small Concept is one
  // request rather than two.
  documents: z.array(
    z.object({
      path: z.string(),
      title: z.string(),
      body: z.string(),
      frontmatter: z.unknown(),
      contentHash: z.string(),
    }),
  ),
  cursor: z.string().nullable(),
});
export type ExportManifest = z.infer<typeof ExportManifest>;

const ExportPage = z.object({
  documents: z.array(
    z.object({
      path: z.string(),
      title: z.string(),
      body: z.string(),
      frontmatter: z.unknown(),
      contentHash: z.string(),
    }),
  ),
  cursor: z.string().nullable(),
  byteSize: z.number().int().optional(),
});

export interface VaultReport {
  readonly directory: string;
  readonly documentsWritten: number;
  readonly attachmentsWritten: number;
  readonly attachmentsFailed: readonly { readonly filename: string; readonly reason: string }[];
  readonly danglingLinks: number;
  readonly pages: number;
  readonly exportId: string;
}

/// Where an attachment lands, relative to the vault root.
///
/// One flat folder rather than mirroring each document's location. A document
/// that moves would otherwise strand its files, and two documents embedding the
/// same image would need it twice — the id prefix already makes each filename
/// unique, so nesting buys nothing.
const ATTACHMENT_DIR = 'attachments';

/// Fetches one attachment from object storage.
///
/// **Not through `TakeidaClient`.** These are presigned URLs pointing at object
/// storage, and the Takeida credential has no business travelling to a third
/// party — the signature IS the authorization. Bytes never pass through the
/// API, which is why an image-heavy Concept costs the server nothing to export.
async function fetchAttachment(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`storage answered ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/// Opens an export, pages it to exhaustion, and writes a vault.
///
/// **One call rather than an open-then-continue pair.** The export id exists so
/// the SERVER can tell one take from forty; a model should not have to
/// orchestrate paging a tool can finish itself. It surfaces in the report only
/// so a failure part-way through can be resumed rather than re-charged.
export async function writeVault(input: {
  readonly client: TakeidaClient;
  readonly root: string;
  readonly into: string;
  readonly conceptPath: string;
  /// A folder or a single document within the Concept. Absent takes everything.
  readonly subPath?: string | undefined;
}): Promise<VaultReport> {
  const root = await prepareRoot(input.root);
  const directory = within(root, input.into);

  const openPath =
    input.subPath === undefined || input.subPath === ''
      ? `${input.conceptPath}/export`
      : `${input.conceptPath}/export/${input.subPath.split('/').map(encodeURIComponent).join('/')}`;

  const manifest = await input.client.post(openPath, ExportManifest, { body: {} });

  // Named for the Concept, inside where the caller pointed. A vault is a thing
  // with a name, and dropping the documents loose into `into` would collide the
  // moment somebody exported a second Concept to the same place.
  const vault = within(directory, safeDocumentPath(manifest.concept.name));

  // ── Attachments first, because the documents reference them ─────────
  //
  // A tag can only be rewritten to a file that exists. Fetching after writing
  // the documents would mean either a second pass over every body or a vault
  // whose tags point at files that arrived later.
  const placed: PlacedAttachment[] = [];
  const attachmentsFailed: { filename: string; reason: string }[] = [];

  for (const a of manifest.attachments) {
    const name = attachmentFilename(a.id, a.filename);
    try {
      const bytes = await fetchAttachment(a.downloadUrl);
      const target = within(vault, ATTACHMENT_DIR, name);
      await ensureParent(target);
      await writeFile(target, bytes);
      // Forward slashes: this string goes INSIDE a document, where a Windows
      // separator would be wrong on every other machine that opens the vault.
      placed.push({ id: a.id, vaultPath: `${ATTACHMENT_DIR}/${name}` });
    } catch (err: unknown) {
      // One unreachable file does not fail the export. The tag for it is left
      // as it is — a reader sees an unresolved reference and can go looking,
      // where a rewrite to a missing file would look repaired and not be.
      attachmentsFailed.push({
        filename: a.filename,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ── Documents, page by page ─────────────────────────────────────────
  let documentsWritten = 0;
  let pages = 0;
  let batch = manifest.documents;
  let cursor = manifest.cursor;

  for (;;) {
    pages += 1;
    for (const doc of batch) {
      const target = within(vault, safeDocumentPath(doc.path));
      await ensureParent(target);
      await writeFile(
        target,
        assembleDocument({ body: doc.body, frontmatter: doc.frontmatter, attachments: placed }),
        'utf8',
      );
      documentsWritten += 1;
    }

    if (cursor === null) break;

    const page = await input.client.get(
      `${input.conceptPath}/export/${encodeURIComponent(manifest.exportId)}`,
      ExportPage,
      { query: { cursor } },
    );

    // A page that returns nothing while still handing back a cursor would loop
    // forever. Treated as the end rather than trusted, because a client that
    // spins is worse than one that stops early and says how much it wrote.
    if (page.documents.length === 0) break;

    batch = page.documents;
    cursor = page.cursor;
  }

  // ── The manifest, written last ──────────────────────────────────────
  //
  // Last because it describes what is on disk, and writing it first would leave
  // an export that failed part-way looking complete.
  //
  // No link graph is written. A graph is a human artefact — a person sees
  // clusters and gaps where a model gets thousands of edges of ambiguous names
  // — and an agent that wants links asks about the document it is working on.
  // The links live in the document text, which is where they live in the
  // product.
  // ── The licence, at the root ────────────────────────────────────────
  //
  // What others may do with this work, beside it. A Concept may hold its own
  // document called LICENSE; that one is the owner's words and is never
  // overwritten, so ours goes beside it under another name.
  let licencePath: string | null = null;
  if (manifest.licence) {
    licencePath = manifest.paths.includes('LICENSE') ? 'LICENSE.takeida' : 'LICENSE';
    const target = within(vault, licencePath);
    await ensureParent(target);
    await writeFile(target, manifest.licence.file.text, 'utf8');
  }

  const takeidaJson = {
    concept: manifest.concept,
    ...(manifest.licence ? { licence: { id: manifest.licence.id, name: manifest.licence.name, url: manifest.licence.url, file: licencePath } } : {}),
    exportedAt: new Date().toISOString(),
    exportId: manifest.exportId,
    documentCount: manifest.documentCount,
    documentsWritten,
    paths: manifest.paths,
    attachments: manifest.attachments.map((a) => ({
      id: a.id,
      documentPath: a.documentPath,
      filename: a.filename,
      mimeType: a.mimeType,
      byteSize: a.byteSize,
      contentHash: a.contentHash,
      vaultPath: placed.find((p) => p.id === a.id)?.vaultPath ?? null,
    })),
    // Links pointing OUTSIDE what was exported. A partial export cuts them by
    // definition, and recording which ones is how somebody knows the vault is a
    // slice rather than the whole.
    danglingLinks: manifest.danglingLinks,
  };

  const manifestPath = within(vault, 'takeida.json');
  await ensureParent(manifestPath);
  await writeFile(manifestPath, `${JSON.stringify(takeidaJson, null, 2)}\n`, 'utf8');

  return {
    directory: vault,
    documentsWritten,
    attachmentsWritten: placed.length,
    attachmentsFailed,
    danglingLinks: manifest.danglingLinks.length,
    pages,
    exportId: manifest.exportId,
  };
}
