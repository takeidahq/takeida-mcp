// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { ActorRef, DocumentPath, Iso, Provenance, Uuid } from './primitives.js';

export const DocumentVersionRef = z.object({
  id: Uuid,
  seq: z.number().int(),
  contentHash: z.string(),
});

/// How much text a document holds, against how much it may.
///
/// **`length` and `max` are the pair to compare, and `byteSize` is not.**
/// `length` counts UTF-16 code units, which is what the server's `.max()`
/// counts when it refuses a write; `byteSize` is UTF-8 bytes as stored, and for
/// non-ASCII text it is the larger number — three thousand characters of
/// Japanese are three thousand units and nine thousand bytes. A model that
/// budgeted an append against `byteSize` would stop writing at a third of the
/// room it actually had.
export const DocumentSize = z.object({
  length: z.number().int(),
  max: z.number().int(),
  byteSize: z.number().int(),
});
export type DocumentSize = z.infer<typeof DocumentSize>;

export const DocumentStats = z.object({
  wordCount: z.number().int(),
  backlinkCount: z.number().int(),
  outgoingLinkCount: z.number().int(),
  size: DocumentSize,
  /// How many lines the body holds.
  ///
  /// **The number that makes a bodyless read useful.** A document of forty
  /// lines is worth reading whole; one of four thousand is worth reading a
  /// range of. Reported whether or not the body came with it.
  ///
  /// Counted the same way `HeadingRef.line` and `BlockRef.lineStart` are, so a
  /// heading at line 120 is always inside a document whose `lineCount` is at
  /// least 120.
  lineCount: z.number().int(),
});

/// A frontmatter value, after YAML parsing and type-registry validation. A
/// property name has one type across a whole Concept, so a value that fits here
/// can still be refused for disagreeing with what the name already means.
export const PropertyValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])),
]);

export const Frontmatter = z.record(z.string(), PropertyValue);
export type Frontmatter = z.infer<typeof Frontmatter>;

/// The most properties one frontmatter write may carry, and values in one list.
export const MAX_INPUT_PROPERTIES = 500;
export const MAX_INPUT_LIST = 1_000;

/// A frontmatter value as a CALLER may send it: `PropertyValue`, with its list
/// bounded. Reads keep the unbounded shape, so a document written some other
/// way still reads.
export const PropertyValueInput = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(MAX_INPUT_LIST),
]);

/// Frontmatter as a caller may send it: at most `MAX_INPUT_PROPERTIES`
/// properties, names of at most 200 characters, each value `PropertyValueInput`.
export const FrontmatterInput = z
  .record(z.string().max(200), PropertyValueInput)
  .refine((r) => Object.keys(r).length <= MAX_INPUT_PROPERTIES, `At most ${MAX_INPUT_PROPERTIES} properties`);

/// One file on this document, as a document read reports it.
///
/// **No `url`.** A presigned link expires in fifteen minutes, so one embedded
/// in a document read would be dead by the time anything used it. A reader
/// mints one on demand from the attachment download endpoint.
///
/// Mirrored from the server's contract. If this shape drifts, Zod strips the
/// fields it does not know and a model is told the document has no files.
export const DocumentAttachment = z.object({
  id: Uuid,
  filename: z.string(),
  mimeType: z.string(),
  byteSize: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
});
export type DocumentAttachment = z.infer<typeof DocumentAttachment>;

/// One subject a document mentions, resolved by the server as of this read.
/// A body carries `![[mention:user:<uuid>|Ada Okonkwo]]` — an id and the name
/// the writer saw; this is who it is now. `found: false` means the subject is
/// gone or not the reader's to learn about: read the tag's display text.
export const DocumentMention = z.object({
  kind: z.enum(['user', 'concept', 'agent']),
  id: z.string(),
  found: z.boolean(),
  name: z.string().nullable(),
  /// `/u/{handle}`, `/a/{handle}` or `/c/{handle}`, by kind.
  handle: z.string().nullable(),
  /// Kept loose: an avatar is a label to show, and a new one on the server
  /// should not make a whole document read fail here.
  avatar: z.string().nullable(),
});
export type DocumentMention = z.infer<typeof DocumentMention>;

export const Document = z.object({
  id: Uuid,
  path: DocumentPath,
  title: z.string(),
  /// The whole body — or `null` when it was not asked for.
  ///
  /// **A read does not send the body unless it is requested.** Reading a
  /// twenty-thousand-word document to answer a question about one paragraph
  /// spends a context window on text nobody needed. `takeida_get_document`
  /// therefore answers `null` here by default; pass `includeBody` for the text,
  /// or better, use `takeida_get_document_map` to find the part that matters and
  /// `takeida_read_lines` to read it.
  ///
  /// The server answers every WRITE with the body it just saved, but the write
  /// tools do not pass it on: they return `SavedDocument` (shaping/saved.ts),
  /// which leaves the `body` key out entirely — never `null`, which would look
  /// like a document that had been emptied — and says so in its `note`.
  body: z.string().nullable(),
  frontmatter: Frontmatter,
  version: DocumentVersionRef,
  provenance: Provenance,
  stats: DocumentStats,
  /// The files this document holds, as the draft being read can see them. A
  /// body carries `![[att:{uuid}]]` — an opaque id — so without this a model
  /// reading a document cannot tell what any of its embeds point at.
  attachments: z.array(DocumentAttachment),
  /// Who and what the body mentions, as of this read. Defaults to empty so a
  /// server from before mentions were resolved still parses.
  mentions: z.array(DocumentMention).prefault([]),
  author: ActorRef,
  updatedAt: Iso,
});
export type Document = z.infer<typeof Document>;

/// Which lines a write touched.
///
/// **A span, not a diff.** It answers "where should a reader look", which is
/// what a review cue needs. Two edits far apart in one save report the range
/// that encloses both; reporting only the first would be a lie of omission.
///
/// 1-indexed and inclusive, measured in the body AFTER the write. A pure
/// deletion leaves nothing new to point at and reports an empty span
/// (`endLine = startLine - 1`) where the text was removed.
export const LineChange = z.object({
  startLine: z.number().int(),
  endLine: z.number().int(),
  linesAdded: z.number().int(),
  linesRemoved: z.number().int(),
});
export type LineChange = z.infer<typeof LineChange>;

/// Part of a document's body, addressed by line.
///
/// **Carries `provenance`, because a partial read is still a read.** Nothing
/// here hands back document text without saying whether it was reviewed;
/// reading forty lines instead of four hundred does not change that.
///
/// `from`/`to` describe what was ACTUALLY returned after clamping, which may be
/// narrower than what was asked for.
export const DocumentLines = z.object({
  id: Uuid,
  path: DocumentPath,
  title: z.string(),
  /// The lines themselves, without their separators. Joining them back up
  /// reconstructs exactly the slice of the body they came from.
  lines: z.array(z.string()),
  from: z.number().int(),
  to: z.number().int(),
  /// The document's full length, so a caller knows what it has not read.
  lineCount: z.number().int(),
  /// Whether anything follows `to` — the cue to ask for another page.
  hasMore: z.boolean(),
  version: DocumentVersionRef,
  provenance: Provenance,
});
export type DocumentLines = z.infer<typeof DocumentLines>;

/// A document, plus what the write that produced it changed.
///
/// `lineChange` is null when nothing moved: a no-op write (the content matched,
/// so no version was written) and a move, which changes a path and leaves every
/// line where it was.
export const WrittenDocument = Document.extend({
  /// Absent on an Agent's write: the server does not name the Agent back to
  /// itself. A read of the same document always names its author.
  author: ActorRef.optional(),
  lineChange: LineChange.nullable(),
});
export type WrittenDocument = z.infer<typeof WrittenDocument>;

/// What a move broke, or what a rewrite fixed. Documents and links are counted
/// separately because one document may carry several links to the same target,
/// and "three links in one file" is a different thing to review than "three
/// files".
export const AffectedLinks = z.object({
  documents: z.number().int(),
  links: z.number().int(),
});
export type AffectedLinks = z.infer<typeof AffectedLinks>;

/// Why one link was left alone.
///
/// `link_gone` is not a failure: the rewrite re-reads the draft rather than
/// trusting what the move saw, so a link deleted in between is simply no longer
/// there — and the outcome its author wanted, that it stop pointing at the old
/// path, already holds.
export const SkipReason = z.enum(['link_gone', 'document_gone', 'excluded']);
export type SkipReason = z.infer<typeof SkipReason>;

export const SkippedLink = z.object({
  documentId: Uuid,
  path: DocumentPath,
  line: z.number().int(),
  raw: z.string(),
  reason: SkipReason,
});
export type SkippedLink = z.infer<typeof SkippedLink>;

/// The result of redeeming a rewrite token.
export const LinkRewriteResult = z.object({
  updated: AffectedLinks,
  skipped: z.array(SkippedLink),
  job: z.object({ id: z.string() }).nullable(),
});
export type LinkRewriteResult = z.infer<typeof LinkRewriteResult>;

/// What a move did, and the links it broke on the way.
///
/// **The document is nested rather than spread, because a move is now two
/// answers.** It moved, and something else became wrong as a result — and the
/// second is the one a caller has to decide about.
///
/// `updateToken` is absent when nothing broke: a move that cost nothing needs
/// no offer.
export const MoveResult = z.object({
  /// A write's document: no `author` when an Agent moved it.
  document: Document.extend({ author: ActorRef.optional() }),
  affected: AffectedLinks,
  updateToken: Uuid.optional(),
  expiresAt: Iso.optional(),
});
export type MoveResult = z.infer<typeof MoveResult>;

/// Derived from `Document` rather than hand-written beside it, which is what
/// stops a field being added to one and forgotten on the other.
/// **`attachments` is omitted, and that omission is load-bearing.**
///
/// The server drops it from a listing deliberately: two hundred rows would
/// otherwise carry two hundred file arrays, each needing a visibility query.
/// Inheriting it here made it REQUIRED on a field the server never sends, so
/// `safeParse` rejected every `takeida_list_documents` and `takeida_search_concept`
/// response — a 200 from the server surfacing to the agent as a schema error.
/// Exactly the drift this hand-copied file is prone to.
export const DocumentSummary = Document.omit({
  body: true,
  stats: true,
  attachments: true,
  // Omitted from listings by the server, for the reason `attachments` is.
  mentions: true,
}).extend({
  wordCount: z.number().int(),
  /// Carried explicitly because this shape drops `stats`. How long a document
  /// is belongs in a listing: it is what decides whether the next call reads
  /// the whole thing or a range of it.
  lineCount: z.number().int(),
});
export type DocumentSummary = z.infer<typeof DocumentSummary>;

export const LinkKind = z.enum(['WIKILINK', 'EMBED', 'MARKDOWN', 'TAG_REF']);

export const LinkRef = z.object({
  kind: LinkKind,
  raw: z.string(),
  targetPath: z.string().nullable(),
  targetName: z.string().nullable(),
  targetHeading: z.string().nullable(),
  targetBlock: z.string().nullable(),
  displayText: z.string().nullable(),
  inFrontmatter: z.boolean(),
  resolvedDocumentId: Uuid.nullable(),
  position: z.object({
    line: z.number().int(),
    column: z.number().int(),
    offset: z.number().int(),
  }),
});

export const Backlink = z.object({
  documentId: Uuid,
  path: DocumentPath,
  title: z.string(),
  link: LinkRef,
  context: z.string(),
});

/// A place the document is named without being linked. The raw material for
/// wiring an orphan into the graph.
export const UnlinkedMention = z.object({
  documentId: Uuid,
  path: DocumentPath,
  title: z.string(),
  term: z.string(),
  isAlias: z.boolean(),
  context: z.string(),
  line: z.number().int(),
});

export const HeadingRef = z.object({
  ordinal: z.number().int(),
  level: z.number().int(),
  text: z.string(),
  slug: z.string(),
  path: z.string(),
  line: z.number().int(),
});

export const BlockRef = z.object({
  blockId: z.string(),
  kind: z.string(),
  lineStart: z.number().int(),
  lineEnd: z.number().int(),
  text: z.string(),
});

/// Headings, blocks and embeds without the body — the cheap way for an agent to
/// decide what to read next in a twenty-thousand-word document.
export const DocumentMap = z.object({
  id: Uuid,
  path: DocumentPath,
  title: z.string(),
  headings: z.array(HeadingRef),
  blocks: z.array(BlockRef),
  embeds: z.array(LinkRef),
  tags: z.array(z.string()),
  frontmatter: Frontmatter,
  wordCount: z.number().int(),
  provenance: Provenance,
});
export type DocumentMap = z.infer<typeof DocumentMap>;

export const VersionEntry = z.object({
  id: Uuid,
  seq: z.number().int(),
  path: DocumentPath,
  title: z.string(),
  contentHash: z.string(),
  byteSize: z.number().int(),
  wordCount: z.number().int(),
  isDeletion: z.boolean(),
  message: z.string().nullable(),
  author: ActorRef,
  createdAt: Iso,
  mergedByProposal: z.number().int().nullable(),
  /// How long the document was at this version. Never null — the server derives
  /// it from the stored body, so every version knows its own length.
  lineCount: z.number().int(),
  /// Which lines this version changed, against the one before it. Null on a
  /// first version, on a move, and on versions predating the feature.
  lineChange: LineChange.nullable(),
});

export const TagCount = z.object({
  tag: z.string(),
  display: z.string(),
  count: z.number().int(),
});

export const PropertyInfo = z.object({
  key: z.string(),
  type: z.string(),
  count: z.number().int(),
});

/// One landing on the trunk. Written when a Proposal merges, or when somebody
/// with `trunk:direct_entry` bypassed review — which `bypassedReview` is there
/// to make visible rather than to hide.
/// What one commit did to one document.
///
/// `created` and `updated` are different rows to a reader, which is why this is
/// not the `isDeletion` boolean a `ProposalEntry` carries.
export const TrunkDocumentChange = z.enum(['created', 'updated', 'moved', 'deleted']);

/// One document, as one trunk commit left it.
///
/// **One per document, not one per save.** A `ProposalEntry` is every save made
/// while drafting; this is what LANDED.
export const TrunkCommitDocument = z.object({
  documentId: Uuid,
  /// The path AFTER the commit, so it addresses the document as it stands.
  path: DocumentPath,
  title: z.string(),
  change: TrunkDocumentChange,
  /// Where it came from, and only on a `moved`.
  previousPath: DocumentPath.nullable(),
});

export const TrunkCommitEntry = z.object({
  seq: z.number().int(),
  message: z.string(),
  documentCount: z.number().int(),
  bypassedReview: z.boolean(),
  proposalNumber: z.number().int().nullable(),
  stackNumber: z.number().int().nullable(),
  actor: ActorRef,
  createdAt: Iso,
  /// What this commit landed. `documentCount` and `documents.length` are the
  /// same rows counted twice.
  documents: z.array(TrunkCommitDocument),
});

// ── Write bodies ─────────────────────────────────────────────────────

export const CreateDocumentBody = z.object({
  path: DocumentPath,
  body: z.string().max(4 * 1024 * 1024),
  frontmatter: Frontmatter.optional(),
  message: z.string().max(1000).optional(),
});

export const ReplaceDocumentBody = z.object({
  body: z.string().max(4 * 1024 * 1024),
  frontmatter: Frontmatter.optional(),
  /// Optimistic concurrency. A mismatch is 409 carrying the current version.
  expectedVersion: z.number().int().optional(),
  message: z.string().max(1000).optional(),
});

/// Surgical edit at a heading, a block reference, or a frontmatter key.
export const PatchBody = z.object({
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('heading'), value: z.string().min(1).max(512) }),
    z.object({ kind: z.literal('block'), value: z.string().min(1).max(70) }),
    z.object({ kind: z.literal('frontmatter'), value: z.string().min(1).max(200) }),
  ]),
  operation: z.enum(['replace', 'append', 'prepend']),
  content: z.string().max(1024 * 1024),
  expectedVersion: z.number().int().optional(),
  message: z.string().max(1000).optional(),
});
export type PatchBody = z.infer<typeof PatchBody>;

export const MoveBody = z.object({
  path: DocumentPath,
  expectedVersion: z.number().int().optional(),
  message: z.string().max(1000).optional(),
});
