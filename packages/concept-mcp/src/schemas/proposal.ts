// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { ActorRef, DocumentPath, Iso, ProposalState, Uuid } from './primitives.js';

export const ReviewVerdict = z.enum(['comment', 'approve', 'request_changes']);
export type ReviewVerdict = z.infer<typeof ReviewVerdict>;

/// **`stale` is why a verdict is not a permanent grant.** An approval names the
/// head it was given against; a later save invalidates it, so an approved
/// Proposal that keeps moving does not merge on the strength of a review nobody
/// gave to what is now there.
export const Review = z.object({
  id: Uuid,
  verdict: ReviewVerdict,
  body: z.string().nullable(),
  headVersionHash: z.string(),
  stale: z.boolean(),
  reviewer: ActorRef,
  createdAt: Iso,
});
export type Review = z.infer<typeof Review>;

export const Comment = z.object({
  id: Uuid,
  parentId: Uuid.nullable(),
  documentId: Uuid.nullable(),
  line: z.number().int().nullable(),
  body: z.string(),
  resolved: z.boolean(),
  author: ActorRef,
  createdAt: Iso,
});
export type Comment = z.infer<typeof Comment>;

export const ConflictKind = z.enum(['body', 'frontmatter_key', 'path', 'delete_edit', 'add_add']);

/// All three sides are recorded so a conflict can be resolved without guessing
/// what the merge base contained.
export const Conflict = z.object({
  id: Uuid,
  documentId: Uuid,
  path: DocumentPath,
  kind: ConflictKind,
  frontmatterKey: z.string().nullable(),
  base: z.string().nullable(),
  theirs: z.string().nullable(),
  mine: z.string().nullable(),
  resolved: z.boolean(),
});
export type Conflict = z.infer<typeof Conflict>;

/// **`blockedBy` is the field to read, not `mergeable`.** A false with no reason
/// leaves an agent guessing and retrying; the list names what to fix.
export const Proposal = z.object({
  number: z.number().int(),
  title: z.string(),
  description: z.string().nullable(),
  state: ProposalState,
  draft: z.string(),
  baseBranch: z.string(),
  author: ActorRef,
  approvals: z.number().int(),
  requiredApprovals: z.number().int(),
  changesRequested: z.number().int(),
  documentsChanged: z.number().int(),
  conflicts: z.number().int(),
  mergeable: z.boolean(),
  blockedBy: z.array(z.string()),
  stack: z
    .object({ number: z.number().int(), layer: z.number().int(), of: z.number().int() })
    .nullable(),
  createdAt: Iso,
  updatedAt: Iso,
  publishedAt: Iso.nullable(),
  entrySeq: z.number().int().nullable(),
});
export type Proposal = z.infer<typeof Proposal>;

/// `draft` names the Draft this Proposal publishes from. `asDraft` says the
/// Proposal itself should open in the DRAFT state — not yet up for review.
///
/// The two senses of the word are unavoidable and both correct: a Draft is where
/// you write, and a draft Proposal is one nobody has been asked to look at yet.
export const CreateProposalBody = z.object({
  draft: z.string().min(1).max(200),
  title: z.string().min(1).max(256),
  description: z.string().max(20000).optional(),
  asDraft: z.boolean().optional(),
});

export const CreateReviewBody = z.object({
  verdict: ReviewVerdict,
  body: z.string().max(20000).optional(),
});

export const CreateCommentBody = z.object({
  body: z.string().min(1).max(20000),
  parentId: Uuid.optional(),
  documentId: Uuid.optional(),
  line: z.number().int().nonnegative().optional(),
});

/// `deleteBranch` is the server's wire name for "delete the source Draft on
/// merge", and is kept verbatim for the same reason `baseBranch` is.
export const MergeBody = z.object({
  message: z.string().max(1000).optional(),
  deleteBranch: z.boolean().optional(),
});

export const ResolveConflictBody = z.object({
  resolution: z.enum(['mine', 'theirs', 'manual']),
  content: z.string().max(4 * 1024 * 1024).optional(),
});

/// **`merged: false` with a populated `conflicts` is a normal answer, not an
/// error.** The merge was attempted, the overlap was real, and nothing was
/// discarded — resolve each conflict and ask again.
export const MergeResult = z.object({
  merged: z.boolean(),
  trunkSeq: z.number().int().nullable(),
  documentsMerged: z.number().int(),
  conflicts: z.array(Conflict),
});
export type MergeResult = z.infer<typeof MergeResult>;

export const ResolveConflictResult = z.object({
  resolved: z.boolean(),
  remaining: z.number().int(),
});

/// What a merge does to the graph — the review affordance a code-review tool
/// cannot offer, because in a knowledge base the graph is the artifact.
export const LinkImpact = z.object({
  linksCreated: z.number().int(),
  linksBroken: z.number().int(),
  linksUnresolvedAfter: z.array(
    z.object({ fromDocumentId: Uuid, fromPath: DocumentPath, raw: z.string() }),
  ),
  documentsGainingBacklinks: z.array(
    z.object({ documentId: Uuid, path: DocumentPath, delta: z.number().int() }),
  ),
  documentsLosingBacklinks: z.array(
    z.object({ documentId: Uuid, path: DocumentPath, delta: z.number().int() }),
  ),
  documentsOrphanedAfter: z.array(z.object({ documentId: Uuid, path: DocumentPath })),
});
export type LinkImpact = z.infer<typeof LinkImpact>;

/// One save inside a Proposal's Draft — the closest thing this system has to a
/// commit, and NOT the same as a trunk entry. A trunk entry is written once, when
/// the Proposal merges; these are the thirty saves that got it there.
export const ProposalEntry = z.object({
  versionId: Uuid,
  documentId: Uuid,
  /// The path AS OF THIS SAVE. A later rename does not rewrite it, which is what
  /// makes a rename legible in the list rather than invisible.
  path: DocumentPath,
  title: z.string(),
  /// Position in this document's own chain, not in the Proposal. Two documents
  /// each edited twice both run 1, 2 — `createdAt` orders the Proposal.
  seq: z.number().int(),
  contentHash: z.string(),
  message: z.string().nullable(),
  isDeletion: z.boolean(),
  byteSize: z.number().int(),
  wordCount: z.number().int(),
  author: ActorRef,
  createdAt: Iso,
});

export const ProposalEntries = z.object({
  /// Newest first, across every document the Proposal touches — one timeline
  /// rather than a list per document.
  items: z.array(ProposalEntry),
  /// How many documents these entries span. Distinct from `items.length`: five
  /// entries may be five saves to one document.
  /// **Counted over the WHOLE Proposal, never the page.** A narrowed value
  /// would not be a smaller truth — "125 entries across 118 documents" becomes
  /// a confidently wrong sentence. The rule `DraftDiff.totals` follows.
  documentsTouched: z.number().int(),
  /// Pass back as `cursor` for the next page; null at the end.
  nextCursor: z.string().nullable(),
});
