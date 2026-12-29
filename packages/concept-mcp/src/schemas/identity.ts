// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { Role, Slug, Uuid, ActorType } from './primitives.js';

/// Permission identifiers, mirroring the server's authorization matrix.
///
/// This list exists so the adapter can decide which tools to *register*. It is
/// ergonomics, not security: `authorize` re-checks every call and is the only
/// authority. If these two ever disagree the server wins and the agent gets a
/// 403 — which is exactly what a mistake here should cost.
export const Permission = z.enum([
  'document:read',
  'document:write',
  'document:delete',
  'draft:create',
  'draft:delete',
  'draft:write_other',
  'pp:open',
  'pp:comment',
  'pp:update',
  'pp:close_own',
  'pp:close_other',
  'pp:review',
  'pp:publish',
  'pp:resolve_conflict',
  'pp:revert',
  'stack:create',
  'stack:modify_own',
  'stack:modify_other',
  'stack:restack',
  'stack:publish',
  'trunk:direct_entry',
  'member:invite',
  'member:set_role',
  'member:remove',
  'key:create',
  'key:list_all',
  'key:list_own',
  'key:revoke_any',
  'key:revoke_own',
  'concept:create',
  'concept:settings',
  'concept:import',
  'concept:export',
  'audit:read',
  /// Seeing work in progress: Drafts, Proposals, stacks. WRITER and above; a
  /// READER holds `document:read` alone, which is the trunk.
  'work:read',
  'settings:read',
]);
export type Permission = z.infer<typeof Permission>;

export const OrganizationRef = z.object({ id: Uuid, slug: Slug, name: z.string() });
export type OrganizationRef = z.infer<typeof OrganizationRef>;

/// `GET /me`, optionally `?org={slug}`. Read at startup to decide which tools
/// to register.
///
/// **`organization`, `role` and `permissions` are empty until an Organization is
/// named.** A credential names a principal, not a place, so "who am I" and
/// "what may I do here" are two questions; the server answers the second only
/// when asked about a specific Organization. This is why `TAKEIDA_ORG` is what
/// turns a bare identity into a tool surface.
export const Me = z.object({
  principal: z.object({
    type: ActorType,
    id: Uuid,
    name: z.string(),
    /// Never read here, and never sent for an Agent key: an Agent is not its
    /// owner. Optional, so a server that leaves it out is still understood.
    email: z.string().max(320).nullable().optional(),
  }),
  /// The Agent an Agent key belongs to. `principal.name` is its name too: the
  /// label on the key is never reported. Optional, for a server older than it.
  agent: z
    .object({
      id: Uuid.optional(),
      name: z.string(),
      slug: z.string(),
      description: z.string().nullable(),
      /// The most one file may be, in bytes: the owner's plan limit, at most
      /// 200 MiB; 0 is "take no files". Absent from an older server, and dropped
      /// if malformed, so a bad value never stops the adapter: it falls back to 50 MB.
      maxFileBytes: z.number().int().nonnegative().optional().catch(undefined),
    })
    .nullable()
    .optional(),
  organization: OrganizationRef.nullable(),
  role: Role.nullable(),
  permissions: z.array(Permission),
  /// The feature switches as they stand for the person this Agent works for
  /// (`design.circuits`, `design.boards`…). Optional, for a server older than it.
  /// Never fatal: an entry without a boolean `on`, or a `features` that isn't
  /// an object, counts as off (#981), so a server change there can't
  /// stop a session from starting.
  features: z
    .record(z.string(), z.object({ on: z.boolean().catch(false) }).passthrough().catch({ on: false }))
    .optional()
    .catch(undefined),
});
export type Me = z.infer<typeof Me>;

/// The switches that are on, by key, from `GET /me`: what decides which tools a
/// session lists (a tool behind an off switch would only ever be refused).
export function featuresOn(me: Me): Readonly<Record<string, boolean>> {
  return Object.fromEntries(Object.entries(me.features ?? {}).map(([key, answer]) => [key, answer.on]));
}

/// What `takeida_whoami` tells the model: who it is, and what it may do where
/// the connection names an Organization. Nothing else. No ids, no email, no
/// key type: those are the transport's business (the session reads them from
/// `GET /me` itself), and an Agent's owner's details are never the Agent's.
export const WhoAmI = z.object({
  /// The Agent's name, or the person's for a person's own key.
  name: z.string(),
  /// An Agent's address and what it says it does; absent for a person's key.
  slug: z.string().optional(),
  description: z.string().nullable().optional(),
  /// Present only when the connection names an Organization.
  organization: z.object({ slug: Slug, name: z.string() }).optional(),
  role: Role.optional(),
  permissions: z.array(Permission).optional(),
});
export type WhoAmI = z.infer<typeof WhoAmI>;

/// The answer `GET /me` gives, as the model may see it.
export function whoAmI(me: Me): WhoAmI {
  return {
    name: me.agent?.name ?? me.principal.name,
    ...(me.agent ? { slug: me.agent.slug, description: me.agent.description } : {}),
    ...(me.organization
      ? {
          organization: { slug: me.organization.slug, name: me.organization.name },
          ...(me.role ? { role: me.role } : {}),
          permissions: me.permissions,
        }
      : {}),
  };
}

/// How an Agent reaches one Concept.
///
///   `mode_a`     admitted to the Organization in its own right
///   `mode_b`     working on standing its owner lent it
///   `external`   pointed at somebody else's public Concept
export const AgentConceptVia = z.enum(['mode_a', 'mode_b', 'external']);
export type AgentConceptVia = z.infer<typeof AgentConceptVia>;

/// One row of `GET /me/agent-concepts` — every Concept this key can reach, by
/// whichever of the three routes reaches it, across every Organization.
///
/// **`concept.identifier` is the point of this shape.** It is what every other
/// tool takes, and it addresses a Concept without naming its Organization —
/// which is why a session need not be bound to one.
///
/// `role` is what the grant says on paper; `effectiveRole` is what it currently
/// reaches, and is null when the path is suspended or the owner's own standing
/// has lapsed. A row whose `effectiveRole` is null is visible but not usable.
export const AgentConceptAccess = z.object({
  via: AgentConceptVia,
  concept: z.object({ id: Uuid, identifier: z.string(), slug: Slug, name: z.string() }),
  organization: OrganizationRef,
  role: Role,
  effectiveRole: Role.nullable(),
  since: z.string(),
});
export type AgentConceptAccess = z.infer<typeof AgentConceptAccess>;

/// What the tool layer needs to know about the caller.
///
/// **`organization` and `role` are nullable, because a session is not bound to
/// one Organization.** They were required once, when every Concept path was
/// `/o/{org}/c/{concept}/…` and a principal without an Organization could not
/// address anything. Concept routes are addressed by identifier now and bind
/// their own tenancy per request, so an Organization is something a session may
/// name for a nicer greeting — not something it needs in order to work.
export interface Principal {
  readonly type: z.infer<typeof ActorType>;
  readonly id: string;
  readonly name: string;
  /// The Agent's own id (`/me` agent.id): the same across all its keys, and what
  /// names it as the acting Agent. `id` above is the key's, which a rotation
  /// changes. Absent for a person's own key, or a server that does not send it.
  readonly agentId?: string;
  /// Standing in `organization`, and null when none was named. Not a claim that
  /// the key has no role anywhere — see `AgentConceptAccess` for per-Concept
  /// standing, which is the honest answer across Organizations.
  readonly role: Role | null;
  readonly permissions: readonly Permission[];
  readonly organization: OrganizationRef | null;
  /// The switches that are on, by key (`featuresOn`). Absent: treated as all off.
  readonly features?: Readonly<Record<string, boolean>>;
  /// `agent.maxFileBytes` from `/me`, when the server sent one.
  readonly maxFileBytes?: number;
}
