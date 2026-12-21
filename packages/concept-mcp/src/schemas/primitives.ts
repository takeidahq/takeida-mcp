// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';

/// Wire primitives, mirrored from `@takeida/contracts`.
///
/// This package keeps its own copy rather than importing the contracts package,
/// because the MCP adapter ships as a standalone binary an agent host installs
/// and must not drag the server's workspace in behind it. The mitigation for
/// hand-kept copies is that `TakeidaClient` parses every response against them in
/// production too, so drift surfaces as a loud error at the boundary rather than
/// as `undefined` three steps into a model's reasoning.

export const Uuid = z.guid();
export const Iso = z.string().datetime();

export const Slug = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and single hyphens');

/// `<namespace>/<slug>` — the name of a Draft, unique within a Concept.
export const DraftName = z
  .string()
  .min(3)
  .max(200)
  .regex(
    /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)+$/,
    'draft names are <namespace>/<slug>, lowercase',
  );

/// What a NEW Draft may be called: 3–120, as the server now requires.
/// `DraftName` keeps 200 because it also parses Drafts that already exist, and
/// a tool must never fail on a name the server once accepted.
export const NewDraftName = DraftName.max(120, 'Draft names are 3–120 characters');

/// A Concept-root-relative path. No traversal, no leading slash.
export const DocumentPath = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.startsWith('/'), 'must be relative to the Concept root')
  .refine((p) => !p.split('/').includes('..'), 'must not traverse upwards')
  .refine((p) => !p.includes('\\'), 'use forward slashes')
  .refine((p) => !p.includes('\0'), 'must not contain a null byte');

/// A path being WRITTEN, as the server requires of a create or a move: at most
/// 10 folders deep, each folder name at most 40 characters, and the document's
/// name at most 50 characters not counting `.md`. Input only — `DocumentPath`
/// still parses paths stored before the server enforced this.
export const WritableDocumentPath = DocumentPath.refine(
  (p) => p.split('/').length - 1 <= 10,
  'a document may sit at most 10 folders deep',
)
  .refine(
    (p) => p.split('/').slice(0, -1).every((f) => f.length <= 40),
    'a folder name may be at most 40 characters',
  )
  .refine(
    (p) => (p.split('/').pop() ?? '').replace(/.md$/i, '').length <= 50,
    'a document name may be at most 50 characters, not counting .md',
  );

export const Role = z.enum(['OWNER', 'EDITOR', 'WRITER', 'READER']);
export type Role = z.infer<typeof Role>;

/// `AGENT` is a first-class actor rather than a flavour of `API_KEY`: an Agent
/// outlives every credential ever issued to it, so history that named the key
/// would lose the actor the moment the key was rotated.
export const ActorType = z.enum(['USER', 'API_KEY', 'AGENT', 'SYSTEM']);
export type ActorType = z.infer<typeof ActorType>;

export const UserAvatar = z.enum([
  'beaver',
  'otter',
  'bear',
  'racoon',
  'sloth',
  'badger',
  'capibara',
  'man',
  'woman',
  'boy',
  'girl',
  'none',
]);

export const ActorRef = z.object({
  type: ActorType,
  id: Uuid,
  name: z.string(),
  username: z.string().nullable().optional(),
  avatar: UserAvatar.nullable().optional(),
  /// The Agent's handle, when software wrote this. Null for a person, for
  /// SYSTEM, and for an Account key — a client reads which of `username` and
  /// this is set to tell a bot from a colleague.
  agentSlug: Slug.nullable().optional(),
});
export type ActorRef = z.infer<typeof ActorRef>;

/// The product promise, in three words. `approved` — on the trunk.
/// `proposed` — on a Draft with an open Proposal. `unapproved` — on a Draft
/// nobody has proposed yet.
export const ApprovalStatus = z.enum(['approved', 'proposed', 'unapproved']);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

export const ProposalState = z.enum([
  'draft',
  'open',
  'changes_requested',
  'approved',
  'conflicted',
  'published',
  'closed',
]);
export type ProposalState = z.infer<typeof ProposalState>;

/// Carried by every document from every door. Not an expansion, not a verbose
/// mode — an agent must never be able to mistake an unreviewed assertion for a
/// verified one.
export const Provenance = z.object({
  concept: Slug,
  draft: z.string(),
  isTrunk: z.boolean(),
  approvalStatus: ApprovalStatus,
  proposal: z.object({ number: z.number().int(), state: ProposalState }).nullable(),
  stack: z
    .object({ number: z.number().int(), layer: z.number().int(), of: z.number().int() })
    .nullable(),
});
export type Provenance = z.infer<typeof Provenance>;

/// Cursor pagination only. Offsets shift under agents writing concurrently.
export function page<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
    /// How far behind the derived index is, in seconds. Reads never block on
    /// background indexing; they report the lag instead.
    indexLagSeconds: z.number().nonnegative().optional(),
  });
}
