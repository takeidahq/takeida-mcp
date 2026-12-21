// GENERATED from the shared tool definitions; do not edit.

import { createHash } from 'node:crypto';
import { CONCEPT_ARG } from './defineTool.js';
import { z } from 'zod';
import {
  Document,
  FrontmatterInput,
  WrittenDocument,
  LinkRewriteResult,
  MoveResult,
  PropertyValueInput,
} from '../schemas/document.js';
import { WritableDocumentPath } from '../schemas/primitives.js';
import { assertProvenance } from '../shaping/provenance.js';
import { SavedDocument, toSaved } from '../shaping/saved.js';
import { deriveIdempotencyKey } from '../client/TakeidaClient.js';
import { TakeidaApiError } from '../client/errors.js';
import { MissingDraftError } from './drafts.js';
import {
  conceptPath,
  defineTool,
  draftOf,
  requireConcept,
  type ToolContext,
  type ToolDefinition,
} from './defineTool.js';

/// Writing. Every tool here needs a Draft, and every one of them refuses rather
/// than silently addressing the trunk — a write that appears to succeed against
/// read-only content is the worst failure this adapter could produce.

/// Every write resolves its Draft the same way and fails the same way when there
/// is none. Written once because a tool that skipped the check would send
/// `draft=undefined` and get an unhelpful refusal from the far end.
function writeDraft(
  input: { draft?: string | undefined },
  ctx: ToolContext,
  tool: string,
): string {
  const draft = draftOf(input, ctx);
  if (draft === undefined) throw new MissingDraftError(tool);
  return draft;
}

const target = {
  concept: z.string().optional().describe(CONCEPT_ARG),
  draft: z
    .string()
    .optional()
    .describe('The Draft to write to. Required — the trunk is read-only.'),
  message: z
    .string()
    .max(1000)
    .optional()
    .describe('Why this save exists, in your own words. A reviewer reads it.'),
};

/// Opt back in to the full saved body. Off by default — see shaping/saved.ts.
const includeBody = z
  .boolean()
  .optional()
  .describe(
    'Also return the full saved body. Leave off: you already know what you sent, and the ' +
      'response carries `version.seq`, the changed range and, for partial edits, the ' +
      'changed lines.',
  );

/// The input an idempotency key is derived from. `includeBody` shapes only the
/// answer, not the write — two calls differing in it alone are the same save,
/// and must not both be applied when one is a retry of the other.
function writeKey<T extends { includeBody?: boolean | undefined }>(input: T): Omit<T, 'includeBody'> {
  const copy = { ...input };
  delete copy.includeBody;
  return copy;
}

// ── Files that travel with a write ───────────────────────────────────

/// The largest file sent inline. The connector takes a request of at most
/// 4 MB and base64 is a third larger than what it carries.
export const MAX_INLINE_ATTACHMENT_BYTES = 2_500_000;
const MAX_ATTACHMENTS_PER_WRITE = 10;

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  zip: 'application/zip',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function mimeOf(filename: string): string {
  const ext = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase();
  return (ext && MIME_BY_EXTENSION[ext]) ?? 'application/octet-stream';
}

/// One file to store: on this machine by `path` (a local adapter or the
/// plugin, inside the files folder), or as its bytes (`content_base64` — the
/// only way on the connector, which has no disk).
const AttachmentInput = z
  .object({
    path: z
      .string()
      .min(1)
      .max(1024)
      .optional()
      .describe('A file on this machine, inside the files folder (TAKEIDA_FILES_ROOT). Not on the remote connector: send content_base64 there.'),
    content_base64: z
      .string()
      .min(1)
      .max(Math.ceil((MAX_INLINE_ATTACHMENT_BYTES * 4) / 3) + 16)
      .optional()
      .describe(`The file’s bytes, base64, at most ${MAX_INLINE_ATTACHMENT_BYTES / 1_000_000} MB. Use this or \`path\`.`),
    filename: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional()
      .describe('The file’s name, with its extension: "diagram.png". Required with content_base64; a `path`’s own name otherwise.'),
    mimeType: z.string().min(1).max(200).optional().describe('Its type; worked out from the extension when absent.'),
  })
  .strict()
  .refine((a) => (a.path === undefined) !== (a.content_base64 === undefined), { message: 'Give each file as `path` or as `content_base64`, not both.' })
  .refine((a) => a.content_base64 === undefined || a.filename !== undefined, { message: 'A file sent as content_base64 needs a `filename`.' });
type AttachmentInput = z.infer<typeof AttachmentInput>;

/// A file read or decoded, ready to store.
interface LoadedAttachment {
  filename: string;
  mimeType: string;
  bytes: Buffer;
}

/// `![[attachment:<filename>]]` in a body: where a file sent with the write
/// goes. Replaced by the file's real tag once it is stored.
const PLACEHOLDER = /!\[\[attachment:([^\]|]+)\]\]/g;

const placeholdersIn = (body: string | undefined): string[] =>
  body ? [...body.matchAll(PLACEHOLDER)].map((m) => (m[1] as string).trim()) : [];

export const AttachedFile = z.object({
  filename: z.string(),
  attachmentId: z.string(),
  /// The tag that shows the file in the body, e.g. `![[att:<uuid>]]`.
  tag: z.string(),
  mimeType: z.string(),
  byteSize: z.number().int(),
  /// Whether the body now shows it (it had a placeholder for it).
  embedded: z.boolean(),
});
type AttachedFile = z.infer<typeof AttachedFile>;

const Presigned = z.object({ attachmentId: z.string(), tag: z.string(), uploadUrl: z.string() }).passthrough();
const Confirmed = z.object({ id: z.string() }).passthrough();

function decodeInline(file: AttachmentInput & { content_base64: string; filename: string }): LoadedAttachment {
  const clean = file.content_base64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    throw new Error(`"${file.filename}": content_base64 is not base64.`);
  }
  const bytes = Buffer.from(clean, 'base64');
  if (bytes.length === 0) throw new Error(`"${file.filename}" is empty.`);
  if (bytes.length > MAX_INLINE_ATTACHMENT_BYTES) {
    throw new Error(`"${file.filename}" is ${bytes.length} bytes; a file sent inline is at most ${MAX_INLINE_ATTACHMENT_BYTES}.`);
  }
  return { filename: file.filename, mimeType: file.mimeType ?? mimeOf(file.filename), bytes };
}

/// Reads (from the files folder) or decodes every file, and checks them all,
/// before anything is written — so a bad one never leaves a half-done write.
async function loadAttachments(files: readonly AttachmentInput[], body: string | undefined, ctx: ToolContext): Promise<LoadedAttachment[]> {
  if (files.length > MAX_ATTACHMENTS_PER_WRITE) throw new Error(`At most ${MAX_ATTACHMENTS_PER_WRITE} files go with one write.`);
  const loaded: LoadedAttachment[] = [];
  for (const file of files) {
    if (file.content_base64 !== undefined) {
      loaded.push(decodeInline({ ...file, content_base64: file.content_base64, filename: file.filename as string }));
      continue;
    }
    if (!ctx.readAttachment) {
      throw new Error(
        `"${file.path}": this connection has no disk, so a file cannot be read by path. Send its bytes as content_base64 with a filename.`,
      );
    }
    const read = await ctx.readAttachment(file.path as string, file.filename);
    loaded.push({ ...read, mimeType: file.mimeType ?? read.mimeType });
  }
  const names = new Set<string>();
  for (const f of loaded) {
    if (names.has(f.filename)) throw new Error(`Two files are named "${f.filename}". Give each its own name.`);
    names.add(f.filename);
  }
  const missing = placeholdersIn(body).filter((n) => !names.has(n));
  if (missing.length > 0) {
    throw new Error(
      `The body places ${missing.map((n) => `"${n}"`).join(', ')}, which ${missing.length === 1 ? 'is' : 'are'} not among \`attachments\`. ` +
        'A placeholder ![[attachment:<filename>]] names a file sent with this write.',
    );
  }
  return loaded;
}

/// Each file stored on the document: registered (which signs an upload and
/// hands back its tag), uploaded straight to storage, then confirmed — the
/// server checks the stored bytes against the hash declared at registration.
async function storeAttachments(
  ctx: ToolContext,
  base: string,
  documentId: string,
  draft: string,
  files: readonly LoadedAttachment[],
  body: string | undefined,
): Promise<AttachedFile[]> {
  const placed = new Set(placeholdersIn(body));
  const doc = `${base}/documents/${encodeURIComponent(documentId)}/attachments`;
  const out: AttachedFile[] = [];
  for (const file of files) {
    const { bytes, mimeType } = file;
    const reserved = await ctx.client.post(doc, Presigned, {
      query: { draft },
      body: { contentHash: createHash('sha256').update(bytes).digest('hex'), filename: file.filename, mimeType, byteSize: bytes.length },
    });
    const put = await fetch(reserved.uploadUrl, { method: 'PUT', headers: { 'content-type': mimeType }, body: new Uint8Array(bytes) });
    if (put.status < 200 || put.status >= 300) {
      throw new Error(`Storage refused "${file.filename}" (${put.status}). It is not attached; send the write again.`);
    }
    await ctx.client.post(`${doc}/${encodeURIComponent(reserved.attachmentId)}/confirm`, Confirmed);
    out.push({ filename: file.filename, attachmentId: reserved.attachmentId, tag: reserved.tag, mimeType, byteSize: bytes.length, embedded: placed.has(file.filename) });
  }
  return out;
}

/// The body with every placeholder replaced by its file's tag.
const placeTags = (body: string, files: readonly AttachedFile[]): string =>
  body.replace(PLACEHOLDER, (whole, name: string) => files.find((f) => f.filename === name.trim())?.tag ?? whole);

const SAVED_NOTE =
  'Returns what changed, not the document: the body is left out (pass `includeBody` for ' +
  'it), and `note` says what happened and which `version.seq` to pass as ' +
  '`expectedVersion` next.';

const writeDocument = defineTool({
  name: 'takeida_write_document',
  title: 'Write a document',
  description: [
    'Creates a document at `path`, or replaces one wholesale when `documentId` is',
    'given.',
    '',
    SAVED_NOTE,
    '',
    'PREFER takeida_patch_document WHEN THE DOCUMENT ALREADY EXISTS. A small diff gets',
    'reviewed properly; a wholesale replacement gets skimmed, and everything wrong in',
    'it enters the knowledge base unchallenged.',
    '',
    'Search first with takeida_search_concept — writing a near-duplicate of an existing',
    'document is the commonest way to make a knowledge base worse. Check',
    'takeida_list_tags and takeida_list_properties before inventing frontmatter: a',
    'property name has one type across the whole Concept, and a mismatch is refused.',
    '',
    'Pass `expectedVersion` from a prior read when replacing. A mismatch answers 409',
    'rather than overwriting, which is how a concurrent edit is caught instead of lost.',
    '',
    'LINK AS YOU WRITE. A document nothing points at is findable only by search, and',
    'the graph is what makes a Concept navigable rather than a pile of notes. Write',
    '`[[Some Note]]` to link by name, or `[[folder/Some Note.md]]` by path — a target',
    'with a slash or a file extension is read as a path, anything else as a name',
    'resolved against the documents visible on this draft. `[[Some Note|see the notes]]`',
    'sets the words the reader sees. `[[Some Note#Findings]]` reaches a heading and',
    '`[[Some Note#^a1b2c3]]` a block; both work with no target — `[[#Findings]]` — to',
    'point inside the document you are writing.',
    '',
    'Standard Markdown works too: `[see the notes](folder/Some Note.md)` is a graph',
    'edge exactly like a wikilink. A link to `https://...` is not — external URLs are',
    'left alone.',
    '',
    'A LEADING `!` EMBEDS INSTEAD OF LINKING. `![[Some Note]]` renders that document',
    'in place and still counts as an edge. `![[att:<uuid>]]` is different: it shows a',
    'FILE belonging to this document, and is deliberately never a graph edge. Use the',
    'exact tag the upload handed back — a hand-typed one with a wrong prefix becomes a',
    'link to a document nobody named.',
    '',
    'A MENTION NAMES SOMEBODY, NOT A DOCUMENT: `![[mention:user:<uuid>|Ada Okonkwo]]`,',
    'or `concept:` / `agent:` in place of `user:`. Never an edge. Always an id, never a',
    'username or handle, which can be renamed; a read returns each one with its current',
    'name in `mentions`.',
    '',
    'Link to a document that does not exist yet and the link is simply broken until it',
    'does; takeida_find_broken_links reports them. That is a normal way to work, not an',
    'error — but search first, because linking to a name that is nearly right misses',
    'the document that is actually there.',
    '',
    'FILES GO WITH THE WRITE. Send them in `attachments` — each { path } for a file on this',
    'machine inside the files folder (TAKEIDA_FILES_ROOT; a local adapter or the plugin), or',
    '{ filename, content_base64 } for its bytes (the only way on the remote connector), with',
    'an optional mimeType — and they are stored on this document, on this Draft. Place one in the',
    'body with `![[attachment:<filename>]]`; it becomes the file\'s real `![[att:<uuid>]]`',
    'tag once stored. A file with no placeholder is attached but not shown in the body.',
    'To ADD FILES TO AN EXISTING DOCUMENT without rewriting it, pass `documentId` and',
    '`attachments` and leave out `body`: the body is untouched, and the answer lists each',
    'file\'s tag (in `stored_files`) for you to place later with takeida_patch_document or',
    'takeida_append_document.',
    'Every file is checked before anything is written.',
    '',
    'TO REMOVE FILES, pass `documentId` and `remove_attachments` (their ids). On your Draft each file is',
    'marked removed and its `![[att:…]]` tag taken out of the text; the file itself goes only when the',
    'Proposal is merged, so a reviewer sees the removal like any other change.',
  ].join('\n'),
  requires: ['document:write'],
  inputSchema: z.object({
    ...target,
    documentId: z
      .guid()
      .optional()
      .describe('Replace this document (or, with `attachments` and no `body`, add files to it). Omit to create a new one at `path`.'),
    path: WritableDocumentPath.optional().describe(
      'Required when creating. Relative to the Concept root. At most 10 folders deep, folder names at most 40 characters, the document name at most 50 (not counting .md).',
    ),
    body: z
      .string()
      .max(4 * 1024 * 1024)
      .optional()
      .describe('The Markdown body, without frontmatter. Required, except when only adding `attachments` to an existing document.'),
    frontmatter: FrontmatterInput.optional(),
    expectedVersion: z
      .number()
      .int()
      .optional()
      .describe('Replacement only. The `version.seq` you read.'),
    attachments: z
      .array(AttachmentInput)
      .max(MAX_ATTACHMENTS_PER_WRITE)
      .optional()
      .describe('Files to store on the document. Show one in the body with ![[attachment:<filename>]].'),
    remove_attachments: z
      .array(z.guid())
      .min(1)
      .max(MAX_ATTACHMENTS_PER_WRITE)
      .optional()
      .describe('Files to remove from the document, by attachment id (takeida_get_document_attachments). Needs `documentId`. Their `![[att:…]]` tags are taken out of the text too.'),
    includeBody,
  }),
  // `stored_files`, not `attachments`: a document already answers with its
  // `attachments`, every file it holds; these are the ones this write stored.
  outputSchema: SavedDocument.extend({ stored_files: z.array(AttachedFile).optional() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = writeDraft(input, ctx, 'takeida_write_document');
    const base = conceptPath(ctx, concept);
    const files = await loadAttachments(input.attachments ?? [], input.body, ctx);
    // A write with files is keyed by what the files ARE, not how they were
    // named: a `path` read again after the file changed is a different write.
    const keyed = {
      ...writeKey(input),
      attachments: files.map((f) => ({ filename: f.filename, sha256: createHash('sha256').update(f.bytes).digest('hex') })),
    };
    const withFiles = (doc: WrittenDocument, attached: AttachedFile[], note?: string) => {
      const out = toSaved(assertProvenance(doc, 'takeida_write_document'), 'write', input.includeBody);
      if (attached.length === 0) return note === undefined ? out : { ...out, note };
      const shown = attached.filter((f) => f.embedded).length;
      const filesNote =
        ` ${attached.length} file${attached.length === 1 ? '' : 's'} stored on the document` +
        (shown > 0 ? `, ${shown} shown in the body` : '') +
        (shown < attached.length ? '; place the others with their `tag`.' : '.');
      return { ...out, note: `${note ?? out.note}${filesNote}`, stored_files: attached };
    };
    const replace = (documentId: string, body: string, expectedVersion: number | undefined, key: string) =>
      ctx.client.put(`${base}/documents/${encodeURIComponent(documentId)}`, WrittenDocument, {
        query: { draft },
        body: {
          body,
          ...(input.frontmatter === undefined ? {} : { frontmatter: input.frontmatter }),
          ...(expectedVersion === undefined ? {} : { expectedVersion }),
          ...(input.message === undefined ? {} : { message: input.message }),
        },
        // A write with files is two writes when it creates; each gets its own
        // key. A write without files keeps the key it always had.
        idempotencyKey: deriveIdempotencyKey('takeida_write_document', files.length > 0 ? { ...keyed, step: key } : writeKey(input)),
      });

    const removing = input.remove_attachments ?? [];
    if (removing.length > 0 && !input.documentId) throw new Error('Removing files needs the `documentId` of the document that holds them.');

    if (input.documentId) {
      const docPath = `${base}/documents/${encodeURIComponent(input.documentId)}`;
      // Removed first, on this Draft: a tombstone each, published with the Draft.
      // A tombstone can't be taken back through the API, so every id is checked
      // against the document's files before any goes; one that still fails
      // partway is reported with what was already removed (#981).
      if (removing.length > 0) {
        const held = await ctx.client.get(`${docPath}/attachments`, z.object({ items: z.array(z.object({ id: z.string() }).passthrough()) }).passthrough(), {
          query: { draft },
        });
        const ids = new Set(held.items.map((a) => a.id.toLowerCase()));
        const strangers = removing.filter((id) => !ids.has(id.toLowerCase()));
        if (strangers.length > 0) {
          throw new Error(
            `Nothing was removed: ${strangers.join(', ')} ${strangers.length === 1 ? 'is' : 'are'} not a file of this document on this Draft. ` +
              'List its files with takeida_get_document_attachments.',
          );
        }
      }
      const removed: string[] = [];
      for (const id of removing) {
        try {
          await ctx.client.delete(`${docPath}/attachments/${encodeURIComponent(id)}`, z.unknown(), { query: { draft } });
        } catch (err) {
          if (removed.length > 0 && err instanceof Error) {
            err.message = `${err.message} (removing ${id}; already removed on this Draft: ${removed.join(', ')}; their tags are still in the text)`;
          }
          throw err;
        }
        removed.push(id);
      }
      // As the server reads a tag: any case, spaces inside the brackets, and an
      // optional `|size` (packages/markdown's ATTACHMENT_TAG).
      const tagOf = (id: string) => new RegExp(`!\\[\\[\\s*att:\\s*${id.replace(/[^0-9a-f-]/gi, '')}\\s*(?:\\|[^\\]\\n]*)?\\]\\]`, 'gi');
      const untagged = (body: string) => removing.reduce((text, id) => text.replace(tagOf(id), ''), body);
      // Files first: their tags are what the body places.
      const attached = await storeAttachments(ctx, base, input.documentId, draft, files, input.body);
      if (input.body === undefined && removing.length > 0) {
        // The server leaves a removed file's tag in the text; it is taken out
        // here, in the same Draft, so the page doesn't show a broken file.
        const current = await ctx.client.get(docPath, Document, { query: { draft, include: 'body' } });
        const text = current.body ?? '';
        const kept = untagged(text);
        const note = `${removing.length} file${removing.length === 1 ? '' : 's'} removed on the Draft; they go when its Proposal is merged.`;
        if (kept === text) return withFiles({ ...current, lineChange: null }, attached, note);
        const doc = await replace(input.documentId, kept, current.version.seq, 'untag');
        return withFiles(doc, attached, `${note} Their tags were taken out of the text.`);
      }
      if (input.body === undefined) {
        if (attached.length === 0) {
          throw new Error('Nothing to write: send `body`, `attachments` to add files, or `remove_attachments` to remove them.');
        }
        // The body is untouched; the document is read back for the answer.
        const doc = await ctx.client.get(`${base}/documents/${encodeURIComponent(input.documentId)}`, Document, { query: { draft } });
        return withFiles({ ...doc, lineChange: null }, attached, 'Files added; the body is unchanged.');
      }
      const doc = await replace(input.documentId, untagged(placeTags(input.body, attached)), input.expectedVersion, 'replace');
      return withFiles(doc, attached);
    }

    if (!input.path) {
      throw new Error('Creating a document needs a `path`. Pass `documentId` to replace one.');
    }
    if (input.body === undefined) throw new Error('Creating a document needs a `body`.');

    // A file belongs to a document, so a new one is made first. Its body
    // leaves the placeholders out until the files' tags exist, then takes them.
    const placed = placeholdersIn(input.body).length > 0;
    const created = await ctx.client.post(`${base}/documents`, WrittenDocument, {
      query: { draft },
      body: {
        path: input.path,
        body: placed ? input.body.replace(PLACEHOLDER, '') : input.body,
        ...(input.frontmatter === undefined ? {} : { frontmatter: input.frontmatter }),
        ...(input.message === undefined ? {} : { message: input.message }),
      },
      idempotencyKey: deriveIdempotencyKey('takeida_write_document', files.length > 0 ? keyed : writeKey(input)),
    });
    const attached = await storeAttachments(ctx, base, created.id, draft, files, input.body);
    if (!placed) return withFiles(created, attached);
    const doc = await replace(created.id, placeTags(input.body, attached), created.version.seq, 'place');
    return withFiles(doc, attached);
  },
});

const patchDocument = defineTool({
  name: 'takeida_patch_document',
  title: 'Patch a document',
  description: [
    'Edits one part of a document in place — a heading section, a block, or a single',
    'frontmatter key — leaving everything else untouched.',
    '',
    SAVED_NOTE,
    '`excerpt` shows the changed lines, numbered, with 3 lines either side.',
    '',
    'THIS IS THE PREFERRED WAY TO CHANGE AN EXISTING DOCUMENT. It produces a diff a',
    'reviewer can actually read, and it cannot accidentally drop content elsewhere in',
    'the file the way a full replacement can.',
    '',
    'Find the target first with takeida_get_document_map: it returns the exact',
    'heading text, block ids and line numbers without spending tokens on the body.',
    '',
    'PREFER A HEADING OR A BLOCK OVER A LINE RANGE. A heading keeps its identity',
    'when text above it grows; line 40 does not. Aim at `lines` when what you are',
    'changing has no heading or block of its own - a stray paragraph, a table row,',
    'a line inside a code fence - and at the named targets otherwise.',
    '',
    'A LINE RANGE REQUIRES `expectedVersion`, and is refused without it. Pass the',
    '`version.seq` you read the lines at: a line number only means anything against',
    'one version of the text, and without it an edit made in between would be',
    'overwritten silently. `from` and `to` are 1-indexed and inclusive, matching',
    'takeida_read_lines. Set `to` to `from - 1` to INSERT at a point without',
    'replacing anything.',
    '',
    '`operation` is replace, append or prepend, applied within the target. Pass',
    '`expectedVersion` from your read so a concurrent edit is caught rather than lost.',
    '',
    'REMOVING TEXT REMOVES ITS LINKS. A replace that drops a paragraph drops whatever',
    'it pointed at, and the graph changes accordingly — check takeida_get_backlinks if',
    'you are unsure what leans on the part you are rewriting.',
  ].join('\n'),
  requires: ['document:write'],
  inputSchema: z.object({
    ...target,
    documentId: z.guid(),
    target: z
      .discriminatedUnion('kind', [
        z.object({
          kind: z.literal('heading'),
          value: z.string().min(1).max(512).describe('The heading text, as written.'),
        }),
        z.object({
          kind: z.literal('block'),
          value: z.string().min(1).max(70).describe('The block id, without the caret. At most 70 characters.'),
        }),
        z.object({
          kind: z.literal('frontmatter'),
          value: z.string().min(1).max(200).describe('The property name.'),
        }),
        z.object({
          kind: z.literal('lines'),
          from: z.number().int().min(1).describe('First line to replace, 1-indexed.'),
          to: z
            .number()
            .int()
            .min(0)
            .describe('Last line, inclusive. Use from-1 to insert without replacing anything.'),
        }),
      ])
      .describe(
        'What to edit. Get headings and block ids from takeida_get_document_map, and line numbers from that or takeida_read_lines.',
      ),
    operation: z.enum(['replace', 'append', 'prepend']),
    content: z.string().max(1024 * 1024),
    expectedVersion: z.number().int().optional(),
    includeBody,
  }),
  outputSchema: SavedDocument,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = writeDraft(input, ctx, 'takeida_patch_document');
    const doc = await ctx.client.post(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/patch`,
      WrittenDocument,
      {
        query: { draft },
        body: {
          target: input.target,
          operation: input.operation,
          content: input.content,
          ...(input.expectedVersion === undefined
            ? {}
            : { expectedVersion: input.expectedVersion }),
          ...(input.message === undefined ? {} : { message: input.message }),
        },
        idempotencyKey: deriveIdempotencyKey('takeida_patch_document', writeKey(input)),
      },
    );
    // A frontmatter target changes no body line; show its result the way
    // takeida_manage_frontmatter does rather than an empty excerpt.
    const kind = input.target.kind === 'frontmatter' ? 'frontmatter' : 'patch';
    return toSaved(assertProvenance(doc, 'takeida_patch_document'), kind, input.includeBody);
  },
});

/// Adding to a document without sending it back.
///
/// **The reason these exist on the Agent surface and nowhere else.** A person
/// editing in a browser already holds the whole text, so an append buys them
/// nothing — GitHub's own web UI has no such button. An agent adding one line
/// to a large document would otherwise read it, hold it, concatenate, and send
/// the whole thing back, which is three chances to lose somebody else's edit
/// and a great deal of traffic for one line.
const appendish = (
  name: 'takeida_append_document' | 'takeida_prepend_document',
  where: 'end' | 'beginning',
) =>
  defineTool({
    name,
    title: where === 'end' ? 'Append to a document' : 'Prepend to a document',
    description: [
      `Adds text to the ${where} of a document without sending the rest of it back.`,
      '',
      'PREFER THIS TO REWRITING THE WHOLE DOCUMENT. takeida_write_document replaces the',
      'body, so using it to add a line means holding the entire document and sending it',
      'again — which loses any edit somebody else made in between, and the loss is',
      'silent.',
      '',
      where === 'end'
        ? 'Good for a log, a changelog entry, a new section on the end of a reference.'
        : 'Good for a summary, a warning, or a note that belongs before what is there.',
      '',
      'The text is added as written. Include your own blank line or heading if the',
      'result needs one — nothing is inserted for you.',
      '',
      'What you add is parsed for links, so it can carry them: `[[Some Note]]` links by',
      'name, `[[folder/Some Note.md]]` by path, `[[Some Note|see the notes]]` sets the',
      'display words, and `[[Some Note#Findings]]` reaches a heading.',
      '`[see the notes](folder/Some Note.md)` is an edge as well; an external URL is',
      'not. A leading `!` embeds, and `![[att:<uuid>]]` shows a file belonging to this',
      'document — use the tag the upload returned rather than building one.',
      '`![[mention:user:<uuid>|Name]]` mentions a person (or `agent:`, `concept:`) by id',
      'and is never a link.',
      '',
      'Writes to a Draft, like every other change. The trunk is read-only.',
      '',
      SAVED_NOTE,
      '`excerpt` shows the added lines, numbered, with 3 lines of what was already there.',
    ].join('\n'),
    requires: ['document:write'],
    inputSchema: z.object({
      ...target,
      // **A uuid, not a path.** The route is `/documents/:id/{append,prepend}`
      // and `:id` is validated as a uuid, so sending a path 400s every time —
      // which it did, on every call, until this was corrected.
      documentId: z.guid().describe('The document to add to, by id.'),
      text: z.string().min(1).max(500_000).describe(`The text to add at the ${where}.`),
      includeBody,
    }),
    outputSchema: SavedDocument,
    async execute(input, ctx) {
      const concept = requireConcept(input, ctx);
      const draft = draftOf(input, ctx);
      if (draft === undefined) throw new MissingDraftError(name);

      const verb = where === 'end' ? 'append' : 'prepend';
      const doc = await ctx.client.post(
        `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/${verb}`,
        WrittenDocument,
        {
          query: { draft },
          // **`content` on the wire, `text` in the tool.** The route validates
          // `AppendBody`, whose field is `content`; sending `text` failed
          // validation on every call. The tool keeps `text` as its own argument
          // name — that is the agent-facing contract — and translates here.
          body: {
            content: input.text,
            ...(input.message === undefined ? {} : { message: input.message }),
          },
          idempotencyKey: deriveIdempotencyKey(name, writeKey(input)),
        },
      );
      return toSaved(assertProvenance(doc, name), verb, input.includeBody);
    },
  });

const appendDocument = appendish('takeida_append_document', 'end');
const prependDocument = appendish('takeida_prepend_document', 'beginning');

const moveDocument = defineTool({
  name: 'takeida_move_document',
  title: 'Move or rename a document',
  description: [
    'Changes a document\'s path. Renaming and moving are the same operation here — a',
    'path carries both the folder and the name.',
    '',
    'A move BREAKS the links that named the old path, and this tool tells you which.',
    'The response carries `affected` — how many documents and how many links — and,',
    'when something broke, an `updateToken`. Pass that token to takeida_rewrite_links',
    'to repoint them all. The token lasts three minutes and is good once.',
    '',
    'Rewriting is deliberately a SECOND call, not automatic. Renaming away and',
    'creating a new document to claim the old name is a legitimate thing to do, and',
    'a move that silently repointed every reference would defeat it.',
    '',
    'A bare `[[Tensors]]` addresses a document in the Concept ROOT. Moving a root',
    'document into a folder therefore breaks every bare link to it, and the rewrite',
    'turns them into `[[Folder/Tensors]]`.',
    '',
    'CALL takeida_get_backlinks FIRST. Every link that points at the old path is a link',
    'that may break, and in a knowledge base a scatter of broken links usually costs',
    'more than the tidier path was worth. When the Proposal is open,',
    'takeida_get_proposal reports the link impact of merging it.',
    '',
    'The move is recorded as a rename rather than as a delete plus an add, which is',
    'what keeps the document\'s history intact across it.',
  ].join('\n'),
  requires: ['document:write'],
  inputSchema: z.object({
    ...target,
    documentId: z.guid(),
    path: WritableDocumentPath.describe(
      'The new path, relative to the Concept root. At most 10 folders deep, folder names at most 40 characters, the document name at most 50 (not counting .md).',
    ),
    expectedVersion: z.number().int().optional(),
  }),
  outputSchema: MoveResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = writeDraft(input, ctx, 'takeida_move_document');
    const result = await ctx.client.post(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/move`,
      MoveResult,
      {
        query: { draft },
        body: {
          path: input.path,
          ...(input.expectedVersion === undefined
            ? {}
            : { expectedVersion: input.expectedVersion }),
          ...(input.message === undefined ? {} : { message: input.message }),
        },
        idempotencyKey: deriveIdempotencyKey('takeida_move_document', input),
      },
    );
    // The provenance check moves to the nested document — the move's own answer
    // carries none, and a caller still must not read content without it.
    assertProvenance(result.document, 'takeida_move_document');
    return result;
  },
});

const rewriteLinks = defineTool({
  name: 'takeida_rewrite_links',
  title: 'Repoint the links a move broke',
  description: [
    'Takes the `updateToken` that takeida_move_document returned and rewrites every',
    'link that named the old path, in one atomic pass.',
    '',
    'Call this ONLY when you mean the links to follow the document. A rename may be',
    'intended to break them — somebody renaming away to free a name for a new',
    'document wants the old links broken — so this is a separate decision rather',
    'than something the move does for you.',
    '',
    'The token is good once and expires three minutes after the move. If it has',
    'expired, move the document again to get a fresh one.',
    '',
    'Only link TARGETS change. A mention of the same words in a sentence is prose,',
    'not a link, and is left exactly as written.',
    '',
    '`updated` counts what changed. `skipped` names links that were already gone —',
    'somebody edited or deleted them between the move and this call — which is not',
    'an error, because they already stopped pointing at the old path.',
  ].join('\n'),
  requires: ['document:write'],
  inputSchema: z.object({
    ...target,
    updateToken: z.guid().describe('The token takeida_move_document returned.'),
  }),
  outputSchema: LinkRewriteResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = writeDraft(input, ctx, 'takeida_rewrite_links');
    return ctx.client.post(`${conceptPath(ctx, concept)}/links/rewrite`, LinkRewriteResult, {
      query: { draft },
      body: { updateToken: input.updateToken },
      idempotencyKey: deriveIdempotencyKey('takeida_rewrite_links', input),
    });
  },
});

const deleteDocument = defineTool({
  name: 'takeida_delete_document',
  title: 'Delete a document',
  description: [
    'Removes a document on a Draft. The deletion is itself a change to be reviewed —',
    'nothing leaves the approved knowledge base until the Proposal merges.',
    '',
    'CALL takeida_get_backlinks FIRST, without exception. Deleting a document that others',
    'link to breaks every one of those links, and the documents that pointed at it are',
    'usually the ones whose authors most needed it to exist.',
    '',
    'Consider whether the document should be merged into another rather than removed.',
    'A knowledge base loses more to deletions that discarded the one written record of',
    'something than it gains from being tidy.',
  ].join('\n'),
  requires: ['document:delete'],
  destructive: true,
  // `message` is absent from this input on purpose: the delete endpoint takes no
  // body, so offering one would advertise a field the server discards.
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z
      .string()
      .optional()
      .describe('The Draft to delete on. Required — the trunk is read-only.'),
    documentId: z.guid(),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = writeDraft(input, ctx, 'takeida_delete_document');
    return ctx.client.delete(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}`,
      z.object({ ok: z.boolean() }),
      { query: { draft } },
    );
  },
});

/// Tags live in frontmatter under the `tags` key, so managing them IS managing
/// frontmatter — there is no separate tag endpoint to call, and a separate tool
/// would have been a second name for one operation.
const manageFrontmatter = defineTool({
  name: 'takeida_manage_frontmatter',
  title: 'Manage frontmatter and tags',
  description: [
    'Sets, adds to or removes frontmatter properties on a document, one key at a time.',
    'TAGS ARE FRONTMATTER — use the `tags` property to manage them; there is no',
    'separate tag operation.',
    '',
    'Pass a `value` to set the key, or omit it to remove the key entirely. The value is',
    'stored exactly as you send it: the string "02134" stays a string, 42 stays a number.',
    '',
    'To ADD tags without resending the list, pass `mode: "add"` with the new tag or a',
    'list of them — they are appended to what is there. The default, `mode: "set"`,',
    'replaces the whole value, so setting `tags` needs the full list you want.',
    '',
    'CHECK takeida_list_properties BEFORE SETTING AN UNFAMILIAR KEY. A property name has',
    'one type across the entire Concept, and writing a string to a name registered as',
    'a number is refused rather than coerced. Check takeida_list_tags before tagging, and',
    'reuse the established spelling — near-miss tags are how a knowledge base rots.',
    '',
    SAVED_NOTE,
    '`frontmatter` holds every property as it now stands.',
  ].join('\n'),
  requires: ['document:write'],
  inputSchema: z.object({
    ...target,
    documentId: z.guid(),
    key: z.string().min(1).max(200).describe('The property name. Use "tags" for tags.'),
    value: PropertyValueInput.optional().describe(
      'The value, stored exactly as sent. Omit to remove the key.',
    ),
    mode: z
      .enum(['set', 'add'])
      .optional()
      .describe('"set" (default) replaces the value; "add" appends to a list such as tags.'),
    expectedVersion: z.number().int().optional(),
    includeBody,
  }),
  outputSchema: SavedDocument,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = writeDraft(input, ctx, 'takeida_manage_frontmatter');

    // **The typed `value`, sent as itself.** The route used to take frontmatter
    // only as text and guess its type, which stored a JSON-encoded string with
    // its quotes, turned "02134" into a number, and could not delete a key at
    // all — an empty string was stored instead. It now takes `value` as typed
    // and a `remove` operation, so this sends exactly what the agent gave.
    // A ZodError, so the agent is told `invalid_arguments` — its input was
    // wrong — rather than `unexpected_error`, which reads as a server fault.
    if (input.value === undefined && input.mode === 'add') {
      throw new z.ZodError([
        {
          code: 'custom',
          path: ['value'],
          message: '`mode: "add"` needs a `value` to add. Omit `mode` and `value` to remove the key.',
        },
      ]);
    }
    const operation =
      input.value === undefined ? 'remove' : input.mode === 'add' ? 'append' : 'replace';

    const doc = await ctx.client.post(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/patch`,
      WrittenDocument,
      {
        query: { draft },
        body: {
          target: { kind: 'frontmatter', value: input.key },
          operation,
          ...(input.value === undefined ? {} : { value: input.value }),
          ...(input.expectedVersion === undefined
            ? {}
            : { expectedVersion: input.expectedVersion }),
          ...(input.message === undefined ? {} : { message: input.message }),
        },
        idempotencyKey: deriveIdempotencyKey('takeida_manage_frontmatter', writeKey(input)),
      },
    );
    return toSaved(assertProvenance(doc, 'takeida_manage_frontmatter'), 'frontmatter', input.includeBody);
  },
});

/// Puts one document back as it stood at an earlier trunk commit, on a Draft.
///
/// The server has no "revert one document" route: `POST …/history/{seq}/revert`
/// reverses a whole commit, every document in it. So this reads the document as
/// it was at that commit (`GET …/documents/{id}?at=`, which also reads a document
/// since deleted) and writes that body and frontmatter onto the Draft, where a
/// person reviews it like any other change.
/// Any file tag, as the server reads one (packages/markdown's ATTACHMENT_TAG).
const ANY_ATTACHMENT_TAG = /!\[\[\s*att:[^\]\n|]+?\s*(?:\|[^\]\n]*)?\]\]/gi;

const revertDocument = defineTool({
  name: 'takeida_revert_document',
  title: 'Revert a document to an earlier version',
  description: [
    'Puts one document back the way it was at an earlier point in the trunk\'s',
    'history, to undo a bad edit. The old text is written onto your Draft, so the',
    'revert goes through review like any other change; nothing on the trunk moves',
    'until its Proposal is merged.',
    '',
    '`at` is a trunk commit number: the `seq` of an entry from takeida_get_activity',
    '(view "entries"). The document is restored as it stood at that commit. That',
    'also brings back a document deleted since, at its old path.',
    '',
    'Check takeida_get_document_history first to be sure which version you want. To',
    'undo a whole merged change across every document it touched, open a Proposal',
    'from a Draft instead: this tool works on one document.',
  ].join('\n'),
  requires: ['document:write'],
  inputSchema: z.object({
    ...target,
    documentId: z.guid().describe('The document to put back.'),
    at: z.number().int().positive().describe('The trunk commit to restore it to: an entry `seq` from takeida_get_activity.'),
    includeBody,
  }),
  outputSchema: SavedDocument,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = writeDraft(input, ctx, 'takeida_revert_document');
    const base = conceptPath(ctx, concept);
    const doc = `${base}/documents/${encodeURIComponent(input.documentId)}`;
    const old = await ctx.client.get(doc, Document, { query: { at: input.at, include: 'body', frontmatter: true } });
    if (old.body === null) throw new Error('The server sent no body for that version, so nothing was written.');
    const message = input.message ?? `Revert to the version at trunk commit ${input.at}`;
    const body = { body: old.body, frontmatter: old.frontmatter, message };
    const key = deriveIdempotencyKey('takeida_revert_document', { concept, draft, documentId: input.documentId, at: input.at });
    let saved: WrittenDocument;
    try {
      saved = await ctx.client.put(doc, WrittenDocument, { query: { draft }, body, idempotencyKey: key });
    } catch (err) {
      if (!(err instanceof TakeidaApiError) || err.status !== 404) throw err;
      // A 404 is the document, deleted since, or the Draft itself not being
      // there: only the first is brought back (#981).
      try {
        await ctx.client.get(`${base}/drafts/${encodeURIComponent(draft)}`, z.unknown());
      } catch (missing) {
        if (missing instanceof TakeidaApiError && missing.status === 404) {
          throw new Error(`There is no Draft "${draft}" here, so nothing was written. Make it with takeida_create_draft, or name one from takeida_list_drafts.`);
        }
        throw missing;
      }
      // Deleted since: brought back at the path it had then, as a new
      // document. Its files went with the old one, so their tags would show
      // as broken: they are taken out, and the answer says how many.
      const tags = old.body.match(ANY_ATTACHMENT_TAG) ?? [];
      const created = await ctx.client.post(`${base}/documents`, WrittenDocument, {
        query: { draft },
        body: { path: old.path, ...body, body: old.body.replace(ANY_ATTACHMENT_TAG, '') },
        idempotencyKey: `${key}:create`,
      });
      const out = toSaved(assertProvenance(created, 'takeida_revert_document'), 'write', input.includeBody);
      const files =
        tags.length === 0
          ? ''
          : ` ${tags.length} file tag${tags.length === 1 ? ' was' : 's were'} taken out: those files went with the deleted document; add them again with takeida_write_document.`;
      return { ...out, note: `${out.note} It had been deleted, so it came back as a new document, id ${created.id}.${files}` };
    }
    return toSaved(assertProvenance(saved, 'takeida_revert_document'), 'write', input.includeBody);
  },
});

export const DOCUMENT_TOOLS: readonly ToolDefinition[] = [
  revertDocument,
  appendDocument,
  prependDocument,
  writeDocument,
  patchDocument,
  moveDocument,
  rewriteLinks,
  deleteDocument,
  manageFrontmatter,
];
