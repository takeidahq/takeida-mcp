// GENERATED from the shared tool definitions; do not edit.

import { CONCEPT_ARG } from './defineTool.js';
import { safeFilename } from '../shaping/filename.js';
import { z } from 'zod';
import {
  Backlink,
  Document,
  DocumentLines,
  DocumentMap,
  DocumentSummary,
  PropertyInfo,
  TagCount,
  TrunkCommitEntry,
  UnlinkedMention,
  VersionEntry,
} from '../schemas/document.js';
import { Concept, WritingHistory } from '../schemas/concept.js';
import { Graph } from '../schemas/search.js';
import { assertProvenance, assertProvenanceAll } from '../shaping/provenance.js';
import { effectiveLimit } from '../shaping/bounds.js';
import {
  conceptPath,
  defineTool,
  draftOf,
  requireConcept,
  type ToolDefinition,
} from './defineTool.js';

/// Reading, which is the majority of what an agent does here and the half that
/// carries the product's central promise: nothing comes back unlabelled. Every
/// document and every map arrives with provenance saying whether it was reviewed,
/// and `assertProvenance` refuses to pass on anything that lost it.

/// Shared by every Concept-scoped read. `draft` is optional everywhere and
/// absent means the trunk — the approved state — which is the right default for
/// a question about what is actually established.
const scope = {
  concept: z
    .string()
    .optional()
    .describe(CONCEPT_ARG),
  draft: z
    .string()
    .optional()
    .describe('Draft name. Omit to read the trunk, which is the approved state.'),
};

const getConcept = defineTool({
  name: 'takeida_get_concept',
  title: 'Get a Concept',
  description: [
    'Returns one Concept: its name, description, the Organization it belongs to,',
    'who owns it, how many documents and published entries it holds, its rating and',
    'follower count, and what YOU may do in it.',
    '',
    'READ `role` BEFORE PLANNING WORK. It is already narrowed to what you actually',
    'have, so a WRITER seeing WRITER cannot merge whatever else it is told. `status`',
    'is ACTIVE unless you own a Concept that has been archived or deleted — anybody',
    'else gets a 404 once it leaves ACTIVE, so seeing anything here means you can',
    'still act on it.',
    '',
    '`agentPolicy` says whose Agents this Concept accepts, and `adaptable` whether a',
    'reader may take a copy — both reported so you know whether to offer an action',
    'rather than discovering the refusal by attempting it.',
    '',
    'THE TRUNK IS NOT NAMED HERE. This response carries no branch name; read it',
    'from takeida_list_drafts, where the trunk is the entry with isTrunk true.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({ concept: scope.concept }),
  outputSchema: Concept,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(conceptPath(ctx, concept), Concept);
  },
});

const listDocuments = defineTool({
  name: 'takeida_list_documents',
  title: 'List documents',
  description: [
    'Lists documents in a Concept in path order, with title, frontmatter, word count',
    'and provenance — but WITHOUT bodies.',
    '',
    'Use `path` as a prefix filter to list one folder rather than a whole Concept.',
    'This is the cheap way to see what exists; call takeida_get_document only for the',
    'few you actually need to read.',
    '',
    'Paginated. When `nextCursor` is non-null there is more, and passing it back',
    'continues from where this stopped.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    path: z.string().optional().describe('Path prefix filter, e.g. "notes/meetings".'),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().optional(),
  }),
  outputSchema: z.object({
    items: z.array(DocumentSummary),
    nextCursor: z.string().nullable(),
  }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const result = await ctx.client.get(
      `${conceptPath(ctx, concept)}/documents`,
      z.object({ items: z.array(DocumentSummary), nextCursor: z.string().nullable() }),
      {
        query: {
          draft: draftOf(input, ctx),
          path: input.path,
          limit: effectiveLimit(input.limit, ctx.maxResults),
          cursor: input.cursor,
        },
      },
    );
    assertProvenanceAll(result.items, 'takeida_list_documents');
    return result;
  },
});

const getDocument = defineTool({
  name: 'takeida_get_document',
  title: 'Get a document',
  description: [
    'Returns one document WITHOUT its body by default: frontmatter, version, link',
    'counts, provenance, and `stats.lineCount` — how many lines the text holds.',
    '',
    'THE BODY IS NOT SENT UNLESS YOU ASK. Reading a twenty-thousand-word document to',
    'answer a question about one paragraph spends your context on text nobody needed.',
    'The cheap path is almost always: this for the shape and the length, then',
    'takeida_get_document_map for the headings, then takeida_read_lines for the part that',
    'matters. Pass `includeBody: true` only when you genuinely need the whole text —',
    'to rewrite it wholesale, or when `lineCount` is small enough that a range would',
    'be the same request.',
    '',
    'READ THE PROVENANCE. `approved` means it was reviewed and merged to the trunk;',
    '`proposed` means somebody is asking for it to become canon; `unapproved` means it',
    'is working state nobody has vouched for. Do not present unapproved content as',
    'established fact.',
    '',
    '`version.seq` is what a later write passes as `expectedVersion` to avoid',
    'clobbering an edit made in between.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    documentId: z.guid().describe('The document id, from a list or a search hit.'),
    includeBody: z
      .boolean()
      .optional()
      .describe('Send the whole body too. Defaults to false — prefer takeida_read_lines.'),
  }),
  outputSchema: Document,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const doc = await ctx.client.get(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}`,
      Document,
      {
        query: {
          draft: draftOf(input, ctx),
          ...(input.includeBody === true ? { include: 'body' } : {}),
        },
      },
    );
    return assertProvenance(doc, 'takeida_get_document');
  },
});

/// The files a document carries (the images its body shows as `![[att:<id>]]`,
/// and anything else attached), listed, or one fetched to look at. Read-only:
/// the list and the link come from the API as this Agent, so it reaches only
/// what the Agent may read. The file itself goes into the session's own
/// downloads folder and comes back as a path for Read; without one, as the link.
const AttachmentItem = z
  .object({
    id: z.string(),
    filename: z.string(),
    mimeType: z.string(),
    byteSize: z.number(),
    width: z.number().nullable().optional(),
    height: z.number().nullable().optional(),
  })
  .passthrough();
const AttachmentList = z.object({ items: z.array(AttachmentItem) }).passthrough();
const AttachmentLink = z.object({ url: z.string() }).passthrough();

/// The most one call fetches, as set for the tool.
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

const getDocumentAttachments = defineTool({
  name: 'takeida_get_document_attachments',
  title: 'List or fetch a document\'s attachments',
  description: [
    'The files attached to one document: the images its body shows as `![[att:<id>]]`,',
    'screenshots in a delivery doc, and any other file. takeida_get_document does not send them.',
    '',
    'Without `attachmentId`: lists them, with id, filename, type and size.',
    'With `attachmentId`: fetches that one. Here it is saved to this session\'s downloads',
    'folder and `path` is where, so open it with Read to see an image. At most',
    `${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB per file. Where nothing can be saved, \`downloadUrl\` is a link that expires in minutes.`,
    '',
    'Pass the same `draft` you read the document on: a Draft\'s files are not on the trunk until it merges.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    documentId: z.guid().describe('The document id, from a list or a search hit.'),
    attachmentId: z
      .guid()
      .optional()
      .describe('One attachment\'s id (from the list, or the uuid in a body\'s `![[att:<id>]]`). Omit to list them all.'),
  }),
  outputSchema: z.object({
    attachments: z.array(AttachmentItem).nullable(),
    file: z
      .object({
        id: z.string(),
        filename: z.string(),
        mimeType: z.string(),
        byteSize: z.number(),
        path: z.string().nullable(),
        downloadUrl: z.string().nullable(),
      })
      .nullable(),
  }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const base = `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/attachments`;
    const query = { draft: draftOf(input, ctx) };
    const list = await ctx.client.get(base, AttachmentList, { query });
    if (input.attachmentId === undefined) return { attachments: list.items, file: null };

    const item = list.items.find((a) => a.id === input.attachmentId);
    if (!item) {
      throw new Error(
        `This document has no attachment ${input.attachmentId}. Its attachments: ` +
          (list.items.map((a) => `${a.id} (${safeFilename(a.filename)})`).join(', ') || 'none') +
          (input.draft === undefined ? '. If it was added on a Draft, pass that `draft`.' : '.'),
      );
    }
    if (item.byteSize > MAX_DOWNLOAD_BYTES) {
      throw new Error(`${safeFilename(item.filename)} is ${item.byteSize} bytes; at most ${MAX_DOWNLOAD_BYTES} are fetched.`);
    }
    const link = await ctx.client.get(`${base}/${encodeURIComponent(item.id)}`, AttachmentLink, { query });
    const meta = { id: item.id, filename: item.filename, mimeType: item.mimeType, byteSize: item.byteSize };
    if (ctx.saveDownload === undefined) return { attachments: null, file: { ...meta, path: null, downloadUrl: link.url } };
    const saved = await ctx.saveDownload(link.url, item.id, item.filename);
    return { attachments: null, file: { ...meta, byteSize: saved.byteSize, path: saved.path, downloadUrl: null } };
  },
});

/// Reading part of a body, by line.
///
/// The other half of `takeida_get_document_map`: the map says a section starts at
/// line 120, and without this the only way to then read it was to fetch the
/// whole document — which is what the map existed to avoid.
const readLines = defineTool({
  name: 'takeida_read_lines',
  title: 'Read lines of a document',
  description: [
    'Returns a range of lines from one document — the text itself, without the rest',
    'of the file.',
    '',
    'THIS IS HOW TO READ A LONG DOCUMENT. Call takeida_get_document_map first: it gives',
    'you the heading and block line numbers for a few hundred tokens, and those are',
    'the numbers to pass here. Reading a whole body to find one section is the',
    'expensive way to learn something these two answer directly.',
    '',
    'Lines are 1-indexed and both ends are inclusive, so from 10 to 20 is eleven',
    'lines. A range past the end of the document is CLAMPED rather than refused, and',
    '`lineCount` always reports the full length — so you can page through a document',
    'you have never seen by asking for the next range until `hasMore` is false.',
    '',
    'Omitting `from` starts at line 1. Omitting `to` reads a page from `from`.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    documentId: z.guid().describe('The document to read from.'),
    from: z.number().int().min(1).optional().describe('First line, 1-indexed. Defaults to 1.'),
    to: z.number().int().min(1).optional().describe('Last line, inclusive.'),
  }),
  outputSchema: DocumentLines,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const slice = await ctx.client.get(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/lines`,
      DocumentLines,
      {
        query: {
          draft: draftOf(input, ctx),
          ...(input.from === undefined ? {} : { from: input.from }),
          ...(input.to === undefined ? {} : { to: input.to }),
        },
      },
    );
    // A partial read is still a read: the same provenance guard applies.
    return assertProvenance(slice, 'takeida_read_lines');
  },
});

const getDocumentHistory = defineTool({
  name: 'takeida_get_document_history',
  title: 'Get a document history',
  description: [
    'Returns every saved version of one document, newest first: who wrote it, when,',
    'the message they left, the size, and the Proposal that merged it if any.',
    '',
    'Use this to answer "when did this change and why" before editing something you',
    'did not write. `mergedByProposal` is non-null for versions that went through',
    'review — a null there on a trunk version means somebody committed directly.',
    '',
    'History belongs to the document rather than to a Draft, so this takes no `draft`.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: scope.concept,
    documentId: z.guid(),
    limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
  }),
  outputSchema: z.object({ items: z.array(VersionEntry), nextCursor: z.string().nullable() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/versions`,
      z.object({ items: z.array(VersionEntry), nextCursor: z.string().nullable() }),
      {
        query: {
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        },
      },
    );
  },
});

const getBacklinks = defineTool({
  name: 'takeida_get_backlinks',
  title: 'Get backlinks',
  description: [
    'Returns every document that links TO this one, with the raw link text and where',
    'in the source it sits.',
    '',
    'CALL THIS BEFORE MOVING, RENAMING OR DELETING A DOCUMENT. Each result is a link',
    'that will break, and a broken link can easily cost more than the change was',
    'worth. An empty result means the document is an orphan — nothing points at it.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    documentId: z.guid(),
    limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
  }),
  outputSchema: z.object({ items: z.array(Backlink), nextCursor: z.string().nullable() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/backlinks`,
      z.object({ items: z.array(Backlink), nextCursor: z.string().nullable() }),
      {
        query: {
          draft: draftOf(input, ctx),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        },
      },
    );
  },
});

const getUnlinkedMentions = defineTool({
  name: 'takeida_get_unlinked_mentions',
  title: 'Get unlinked mentions',
  description: [
    'Returns places where this document title or an alias is written in another',
    'document as plain text, without being linked.',
    '',
    'These are the missing edges of the graph — often the cheapest available',
    'improvement, because the connection was already intended and only the link is',
    'absent. Distinct from takeida_get_backlinks, which reports links that already exist.',
    '',
    'Not every mention should become a link. A word used incidentally is not a',
    'reference, and linking it adds noise to the graph rather than signal.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    documentId: z.guid(),
    limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
  }),
  outputSchema: z.object({ items: z.array(UnlinkedMention), nextCursor: z.string().nullable() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/mentions`,
      z.object({ items: z.array(UnlinkedMention), nextCursor: z.string().nullable() }),
      {
        query: {
          draft: draftOf(input, ctx),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        },
      },
    );
  },
});

/// A document's own structure — headings, blocks, embeds, tags. Never its body.
///
/// Split from the graph tool below, which it used to share a name with under a
/// `documentId` flag. One name doing two jobs makes a model choose twice: once
/// for the tool, once for whether to pass the flag — and the two answer
/// genuinely different questions. This one is bounded by a single document and
/// is always safe to call; the other is bounded by a neighbourhood and needs a
/// starting point.
const getDocumentMap = defineTool({
  name: 'takeida_get_document_map',
  title: 'Map a document',
  description: [
    'Returns the internal structure of a document — its headings, block ids, embeds',
    'and tags — WITHOUT the body.',
    '',
    'THIS IS HOW TO NAVIGATE A LONG DOCUMENT CHEAPLY. A twenty-thousand-word document',
    'costs a few hundred tokens here, and the headings it returns are what you aim',
    'takeida_patch_document at. Reading the whole body to find a section is the',
    'expensive way to learn something this answers directly.',
    '',
    'Pair it with takeida_get_backlinks, which answers the opposite question: this says',
    'what is inside a document, that says what points at it.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    documentId: z.guid().describe('The document to map.'),
  }),
  outputSchema: DocumentMap,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const map = await ctx.client.get(
      `${conceptPath(ctx, concept)}/documents/${encodeURIComponent(input.documentId)}/map`,
      DocumentMap,
      { query: { draft: draftOf(input, ctx) } },
    );
    return assertProvenance(map, 'takeida_get_document_map');
  },
});

/// The neighbourhood around one document, a few hops out.
///
/// **`root` is required, and that is the point.** Without it this returned the
/// whole Concept's graph, capped at a node count — so a large Concept came back
/// truncated, and a truncated graph read as complete produces confident wrong
/// claims about what is unreachable. The tool's own description used to carry a
/// warning about exactly that, which is a sign the shape was wrong rather than
/// the documentation insufficient.
///
/// A whole-Concept map is a HUMAN artefact anyway: a person looks at one and
/// sees clusters and gaps, where a model gets thousands of edges of ambiguous
/// document names. What a model can use is traversal — start somewhere, look a
/// short distance, follow the edge that matters — and requiring a root makes
/// every call exactly that.
const traverseGraph = defineTool({
  name: 'takeida_traverse_graph',
  title: 'Traverse the graph',
  description: [
    'Returns the documents linked to and from `root`, out to `depth` hops, with the',
    'edges between them.',
    '',
    'START SOMEWHERE AND WALK. There is no whole-Concept view here on purpose: on a',
    'large Concept it would arrive truncated, and a truncated graph read as complete',
    'produces confident wrong claims about what is unreachable. Begin at a document',
    'you found with takeida_search_concept or takeida_find_concepts, then follow the edge',
    'that matters.',
    '',
    'Each node carries a `delta` saying how it differs from the base of the Draft, so',
    'a traversal on a Draft shows what your work changed.',
    '',
    'depth 1 is the immediate neighbours and is usually what you want. Raise it only',
    'when a one-hop answer was not enough — each level multiplies what comes back.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    root: z.guid().describe('The document to centre the traversal on.'),
    depth: z.number().int().min(1).max(4).optional().describe('Hops out from root. Defaults to 1.'),
    maxNodes: z.number().int().min(1).max(2000).optional(),
  }),
  outputSchema: Graph,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(`${conceptPath(ctx, concept)}/graph`, Graph, {
      query: {
        draft: draftOf(input, ctx),
        root: input.root,
        depth: input.depth,
        maxNodes: input.maxNodes,
      },
    });
  },
});

const listTags = defineTool({
  name: 'takeida_list_tags',
  title: 'List tags',
  description: [
    'Returns every tag used in the Concept with how many documents carry it.',
    '',
    'Call this before tagging anything. A knowledge base degrades through near-miss',
    'tags — "meeting-notes" beside "meeting_notes" beside "meetings" — and the counts',
    'here show which form is established. Reuse that one rather than inventing a',
    'variant.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    ...scope,
    limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
  }),
  outputSchema: z.object({ items: z.array(TagCount), nextCursor: z.string().nullable() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(
      `${conceptPath(ctx, concept)}/tags`,
      z.object({ items: z.array(TagCount), nextCursor: z.string().nullable() }),
      {
        query: {
          draft: draftOf(input, ctx),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        },
      },
    );
  },
});

const listProperties = defineTool({
  name: 'takeida_list_properties',
  title: 'List frontmatter properties',
  description: [
    'Returns every frontmatter property used in the Concept, with its type and how',
    'many documents set it.',
    '',
    'A property name has ONE type across a whole Concept. Writing a string to a name',
    'already registered as a number is refused, not coerced — so check here before',
    'setting an unfamiliar property with takeida_manage_frontmatter, and match both the',
    'name and the type already in use.',
    '',
    'Takes no `draft`: the type registry belongs to the Concept.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: scope.concept,
    limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
  }),
  outputSchema: z.object({ items: z.array(PropertyInfo), nextCursor: z.string().nullable() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(
      `${conceptPath(ctx, concept)}/properties`,
      z.object({ items: z.array(PropertyInfo), nextCursor: z.string().nullable() }),
      {
        query: {
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        },
      },
    );
  },
});

/// The two readings of the trunk, kept apart the way the server keeps them
/// apart: one lists the publications, the other counts them.
const ActivityResult = z.union([
  z.object({ kind: z.literal('entries'), items: z.array(TrunkCommitEntry) }),
  z.object({ kind: z.literal('daily'), history: WritingHistory }),
]);

const getActivity = defineTool({
  name: 'takeida_get_activity',
  title: 'Get Concept activity',
  description: [
    'What has landed on the trunk, in one of two readings chosen by `view`.',
    '',
    '`view: "entries"` (the default) lists the publications themselves, newest first:',
    'the message, how many documents landed, who did it, and the Proposal it came',
    'through. `bypassedReview` true means somebody committed straight to the trunk',
    'without review — worth noticing, which is why it is reported rather than hidden.',
    '',
    '`view: "daily"` counts those same publications per day over a window, for a sense',
    'of tempo rather than of content. `timezone` is reported back because the same',
    'entries fall on different days depending on it.',
    '',
    'For work still in flight rather than landed, use takeida_list_proposals instead.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: scope.concept,
    view: z.enum(['entries', 'daily']).optional(),
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe('Daily view only. Defaults to 364 days before `to`.'),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe('Daily view only. Defaults to today.'),
    tz: z.string().optional().describe('IANA timezone for bucketing days. Defaults to UTC.'),
  }),
  outputSchema: ActivityResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);

    if (input.view === 'daily') {
      const history = await ctx.client.get(
        `${conceptPath(ctx, concept)}/activity`,
        WritingHistory,
        { query: { from: input.from, to: input.to, tz: input.tz } },
      );
      return { kind: 'daily' as const, history };
    }

    const result = await ctx.client.get(
      `${conceptPath(ctx, concept)}/history`,
      z.object({ items: z.array(TrunkCommitEntry) }),
    );
    return { kind: 'entries' as const, items: result.items };
  },
});

export const READ_TOOLS: readonly ToolDefinition[] = [
  getConcept,
  listDocuments,
  getDocument,
  getDocumentAttachments,
  readLines,
  getDocumentHistory,
  getBacklinks,
  getUnlinkedMentions,
  getDocumentMap,
  traverseGraph,
  listTags,
  listProperties,
  getActivity,
];
