// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { ActorRef, ApprovalStatus, DocumentPath, Iso, NewDraftName, Uuid } from './primitives.js';
import { ConflictKind } from './proposal.js';

/// Where writing happens. The trunk is the one Draft nobody writes to directly.
///
/// **`baseBranch` is the server's wire name and is kept verbatim.** It names the
/// Draft this one was cut from. Renaming it here would produce a request the
/// server silently ignores, which is a worse outcome than a field whose name
/// lags the vocabulary.
export const Draft = z.object({
  id: Uuid,
  name: z.string(),
  baseBranch: z.string().nullable(),
  isTrunk: z.boolean(),
  depth: z.number().int(),
  /// Documents this Draft has changed — the size of its overlay, not of the
  /// Concept.
  changedDocuments: z.number().int(),
  /// True when the base has advanced past this Draft's merge base. Update it
  /// with `takeida_update_draft_from_base` before proposing.
  stale: z.boolean(),
  /// How many trunk entries have landed since this Draft's merge base — the
  /// count `stale` only gestures at. Always 0 for the trunk itself.
  behindBy: z.number().int().nonnegative(),
  approvalStatus: ApprovalStatus,
  proposalNumber: z.number().int().nullable(),
  pinned: z.boolean(),
  /// Whether a Proposal or stack layer publishing to trunk automatically
  /// re-merges this Draft against the new state. Flip it with
  /// takeida_set_draft_auto_update. Turning it back on does not retroactively
  /// replay a backlog — takeida_update_draft_from_base still does that in one
  /// call.
  autoUpdate: z.boolean(),
  owner: ActorRef,
  createdAt: Iso,
  publishedAt: Iso.nullable(),
});
export type Draft = z.infer<typeof Draft>;

/// The body `POST .../drafts` takes. `base` names any Draft — the trunk is
/// simply the terminal one — and defaults to the trunk when omitted.
export const CreateDraftBody = z.object({
  name: NewDraftName,
  base: z.string().max(200).optional(),
  pinned: z.boolean().optional(),
});

/// The body `PATCH .../drafts/:id/settings` takes.
export const UpdateDraftSettingsBody = z.object({
  autoUpdate: z.boolean(),
});

export const ChangeKind = z.enum(['added', 'modified', 'deleted', 'renamed']);

/// **Frontmatter is diffed key-wise, not as text.** A reordered YAML block is
/// not a change, and a line diff that claimed it was would bury the one key
/// that actually moved.
export const DocumentDiff = z.object({
  documentId: Uuid,
  kind: ChangeKind,
  path: DocumentPath,
  previousPath: DocumentPath.nullable(),
  title: z.string(),
  bodyDiff: z.string(),
  frontmatterDiff: z.array(
    z.object({
      key: z.string(),
      before: z.unknown().nullable(),
      after: z.unknown().nullable(),
    }),
  ),
  additions: z.number().int(),
  deletions: z.number().int(),
});

export const DraftDiff = z.object({
  base: z.string(),
  head: z.string(),
  documents: z.array(DocumentDiff),
  /// **The whole draft, not this page.** A reader needs the real size on the
  /// first request to decide how to read the rest.
  totals: z.object({
    documents: z.number().int(),
    additions: z.number().int(),
    deletions: z.number().int(),
  }),
  /// Pass back as `cursor` for the next page; null at the end.
  nextCursor: z.string().nullable(),
});
export type DraftDiff = z.infer<typeof DraftDiff>;

/// Per-document outcome of merging a Draft against its base's current
/// state. Three disjoint meanings, each its own value.
export const UpdateFromBaseDocumentStatus = z.enum(['updated', 'unchanged', 'conflicted']);

/// All three sides of an unresolved collision, so the caller can act on it
/// without re-running the merge to find out what happened.
export const UpdateFromBaseConflict = z.object({
  /// Stored, so it can be answered with takeida_resolve_draft_conflict and read
  /// back later with takeida_list_draft_conflicts.
  id: Uuid,
  documentId: Uuid,
  path: DocumentPath,
  kind: ConflictKind,
  frontmatterKey: z.string().nullable(),
  base: z.string().nullable(),
  theirs: z.string().nullable(),
  mine: z.string().nullable(),
});

/// What re-merging against the base did. Documents that merged cleanly are
/// applied even when others in the same Draft conflict — one collision never
/// withholds the rest. A non-empty `conflicts` means the Draft now needs a
/// person for those specific documents; `updated` above zero at the same
/// time is a legitimate partial outcome, not a contradiction.
export const UpdateFromBaseResult = z.object({
  updated: z.number().int(),
  documents: z.array(z.object({ documentId: Uuid, status: UpdateFromBaseDocumentStatus })),
  conflicts: z.array(UpdateFromBaseConflict),
});

/// Answering one of a Draft's catch-up conflicts. `resolved` and `remaining`
/// match the Proposal resolver; `caughtUp` is true when that was the last one
/// and the Draft is no longer behind.
export const ResolvedDraftConflictResult = z.object({
  resolved: z.boolean(),
  remaining: z.number().int(),
  caughtUp: z.boolean(),
});

/// A link that points at nothing.
///
/// **`line` is what makes this actionable.** A count of broken links tells you
/// a Concept has a problem; a path and a line number tell you where to go and
/// fix it, which is the difference between a report and a task.
///
/// `raw` is what the author actually typed — `[[Field Notes]]` — rather than a
/// resolved path they never wrote. `targetName` is null when the link named a
/// path instead of a name; a wikilink carries only a name, which is why the
/// server cannot simply filter on a target path column.
export const UnresolvedLink = z.object({
  fromDocumentId: Uuid,
  fromPath: DocumentPath,
  raw: z.string(),
  targetName: z.string().nullable(),
  line: z.number().int(),
});
export type UnresolvedLink = z.infer<typeof UnresolvedLink>;

/// A document named by one of the graph-shape questions.
export const DocumentRef = z.object({
  documentId: Uuid,
  path: DocumentPath,
  title: z.string().optional(),
});
export type DocumentRef = z.infer<typeof DocumentRef>;

export const UnresolvedLinks = z.object({
  items: z.array(UnresolvedLink),
  nextCursor: z.string().nullable(),
});
export type UnresolvedLinks = z.infer<typeof UnresolvedLinks>;

export const DocumentRefs = z.object({
  items: z.array(DocumentRef),
  nextCursor: z.string().nullable(),
});
export type DocumentRefs = z.infer<typeof DocumentRefs>;
