// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { ActorRef, Iso, Role, Slug, Uuid } from './primitives.js';

export const ConceptVisibility = z.enum(['PUBLIC', 'PRIVATE']);

/// Whose Agents may work on a Concept. Three states rather than a boolean,
/// because a public Concept poses two different trust questions: an owner may
/// trust colleagues they admitted to point their own Agents at the work without
/// extending that to every stranger who can read it.
///
/// Only `OPEN` admits an Agent attached from outside the Organization.
export const AgentPolicy = z.enum(['OPEN', 'MEMBERS_ONLY', 'NONE']);

/// A Concept's global address: 7–10 characters from an alphabet that omits the
/// characters people confuse reading an address off a screen. `slug` is unique
/// only within one Organization; this is unique everywhere.
export const ConceptIdentifier = z
  .string()
  .min(7)
  .max(10)
  .regex(/^[23456789abcdefghjkmnpqrstuvwxyz]+$/, 'a generated Concept identifier');

/// **The count is not optional, and that is the point.** A 5.0 from one rater is
/// not a 5.0 from two hundred, and an average alone cannot tell them apart.
export const RatingSummary = z.object({
  average: z.number().nullable(),
  count: z.number().int().nonnegative(),
  mine: z.number().int().nullable(),
});

export const ConceptOwnerRef = z.object({
  username: z.string(),
  displayName: z.string(),
});

/// **`trunkBranch` is the server's wire name for the trunk Draft's name.** Kept
/// verbatim; it is the string to pass as `draft` when a tool should read what
/// has actually been approved.
/// Where a Concept sits in its lifecycle. Only ever ARCHIVED or DELETED for its
/// owner — everybody else 404s once it leaves ACTIVE.
export const ConceptLifecycleStatus = z.enum(['ACTIVE', 'ARCHIVED', 'DELETED']);
export type ConceptLifecycleStatus = z.infer<typeof ConceptLifecycleStatus>;

/// One Concept, as `GET /c/{identifier}` actually answers it.
///
/// **This mirrors the server's `PublicConceptDetail`, NOT its `Concept`.** The
/// two are different shapes and this endpoint has always returned the former;
/// the latter is what archive/restore/delete and PATCH return. Parsing this
/// response with the wrong one demanded six fields the server never sends
/// (`id`, `slug`, `visibility`, `trunkBranch`, `branchCount`, `openProposals`)
/// and ignored seven it does — so `takeida_get_concept` failed on EVERY call,
/// the same way the listing tools did before `attachments` was corrected.
///
/// **`trunkBranch` is absent and its loss is worth noting.** The old shape
/// promised it, which is why the tool description told a model to read it
/// before naming the trunk. It is not in this response, so that advice was
/// unfollowable; a caller that needs the trunk's name reads it from a Draft
/// listing instead.
export const Concept = z.object({
  identifier: ConceptIdentifier,
  name: z.string(),
  description: z.string().nullable(),
  about: z.string().nullable(),
  organization: z.object({ slug: Slug, name: z.string() }),
  owner: ConceptOwnerRef,
  documentCount: z.number().int(),
  /// Published entries — how much has actually landed on the trunk.
  entryCount: z.number().int(),
  adaptable: z.boolean(),
  adaptedFrom: ConceptIdentifier.nullable(),
  adaptationCount: z.number().int().nonnegative(),
  /// How often this has been carried out to a disk. A count, never a list.
  exportCount: z.number().int().nonnegative(),
  agentPolicy: AgentPolicy,
  /// Already narrowed to min(organization role, concept role) — never the raw
  /// grant, which would promise authority the server then refuses.
  role: Role,
  rating: RatingSummary,
  followerCount: z.number().int().nonnegative(),
  following: z.boolean(),
  archived: z.boolean(),
  status: ConceptLifecycleStatus,
  /// Set only while `status` is DELETED. Null otherwise.
  purgeAfter: Iso.nullable(),
  createdAt: Iso,
});
export type Concept = z.infer<typeof Concept>;

/// One row of the Concept's audit log. `before`/`after` are unconstrained
/// because what a change looked like depends on what changed.
export const ConceptLogEntry = z.object({
  id: z.string(),
  actor: ActorRef,
  /// The Agent that carried out the action, if any. Present in both modes: an
  /// Agent acting in its own right is also the `actor`, while an Agent acting
  /// for somebody is named here and not there.
  agent: z.object({ id: Uuid, name: z.string() }).nullable(),
  /// True when a person worked through their own Agent. The row names the
  /// person; this says an instrument was used.
  viaAgent: z.boolean(),
  roleInEffect: Role.nullable(),
  action: z.string(),
  resourceType: z.string().nullable(),
  resourceId: Uuid.nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  requestId: z.string().nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: Iso,
});
export type ConceptLogEntry = z.infer<typeof ConceptLogEntry>;

export const LogQuery = z.object({
  action: z.string().max(200).optional(),
  actorId: Uuid.optional(),
  since: Iso.optional(),
  until: Iso.optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(200).prefault(50),
});

export const WritingDay = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  entries: z.number().int().nonnegative(),
  /// Two different measures of a day's work: ten entries touching one document
  /// is not the same as one entry touching ten.
  documents: z.number().int().nonnegative(),
});

/// A year of writing, one square per day — counts of what landed on the trunk.
///
/// **`timezone` is reported because the same entries fall on different days
/// depending on it**, so a client cannot interpret the squares without knowing
/// which one was used.
export const WritingHistory = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string(),
  days: z.array(WritingDay),
  totalEntries: z.number().int().nonnegative(),
  totalDocuments: z.number().int().nonnegative(),
});
export type WritingHistory = z.infer<typeof WritingHistory>;
