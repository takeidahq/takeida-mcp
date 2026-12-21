// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { DocumentSummary } from './document.js';
import { DocumentPath, Iso, Slug, UserAvatar, Uuid } from './primitives.js';

export const SearchMode = z.enum(['lexical', 'semantic', 'hybrid']);
export type SearchMode = z.infer<typeof SearchMode>;

export const SearchSort = z.enum([
  'relevance',
  'name_asc',
  'name_desc',
  'modified_desc',
  'modified_asc',
  'created_desc',
  'created_asc',
]);

export const SearchBody = z.object({
  query: z.string().max(4000),
  draft: z.string().max(200).optional(),
  mode: SearchMode.prefault('lexical'),
  sort: SearchSort.prefault('relevance'),
  limit: z.number().int().min(1).max(200).prefault(50),
  cursor: z.string().max(512).optional(),
  highlight: z.boolean().prefault(true),
});

export const SearchHit = z.object({
  document: DocumentSummary,
  score: z.number(),
  snippets: z.array(z.string()),
});

export const SearchResults = z.object({
  hits: z.array(SearchHit),
  nextCursor: z.string().nullable(),
  total: z.number().int().nullable(),
  mode: SearchMode,
  indexLagSeconds: z.number().nonnegative().optional(),
});
export type SearchResults = z.infer<typeof SearchResults>;

export const ExplainBody = z.object({ query: z.string().max(4000) });

/// Parse and describe a query without executing it.
///
/// **`ok: false` is the useful case.** A malformed query otherwise returns an
/// empty result set, which reads as "nothing matched" — an agent then rewrites a
/// query that was never the problem. `error.position` names the character.
export const ExplainResult = z.object({
  ok: z.boolean(),
  explanation: z.string(),
  ast: z.unknown(),
  error: z
    .object({ message: z.string(), position: z.number().int(), excerpt: z.string() })
    .nullable(),
});
export type ExplainResult = z.infer<typeof ExplainResult>;

// ── Graph ────────────────────────────────────────────────────────────

export const GraphDelta = z.enum(['unchanged', 'added', 'modified', 'removed']);

export const GraphNode = z.object({
  id: Uuid,
  path: DocumentPath,
  title: z.string(),
  tags: z.array(z.string()),
  inDegree: z.number().int(),
  outDegree: z.number().int(),
  /// How this node differs from the Draft's base.
  delta: GraphDelta,
});

export const GraphEdge = z.object({
  from: Uuid,
  to: Uuid,
  kind: z.enum(['WIKILINK', 'EMBED', 'MARKDOWN']),
  delta: GraphDelta,
});

/// **`truncated` matters more than it looks.** The graph is capped at
/// `maxNodes`, and a truncated graph that is read as complete produces confident
/// wrong conclusions about what is unreachable.
export const Graph = z.object({
  nodes: z.array(GraphNode),
  edges: z.array(GraphEdge),
  truncated: z.boolean(),
  draft: z.string(),
});
export type Graph = z.infer<typeof Graph>;

// ── The two address spaces ───────────────────────────────────────────

/// A Concept as a stranger sees it — reached by identifier rather than by
/// `/o/{org}/c/{slug}`.
export const PublicConcept = z.object({
  identifier: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  organization: z.object({ slug: Slug, name: z.string() }),
  owner: z.object({ username: z.string(), displayName: z.string() }),
  documentCount: z.number().int(),
  createdAt: Iso,
});

export const ProfileSummary = z.object({
  username: z.string(),
  displayName: z.string(),
  avatar: UserAvatar,
  bio: z.string().nullable(),
  followerCount: z.number().int().nonnegative(),
  following: z.boolean(),
});

/// What `GET /search` answers.
///
/// Public Concepts matching a name or an address.
///
/// **Concepts only, and public only.** The session surface answers with people
/// as well, which an Agent has no use for: it cannot follow somebody, and a
/// profile is not something to work on. The narrower shape is the honest one
/// for this surface rather than a subset of a wider answer.
///
/// Finding a Concept is not being given it. What an Agent may then do with a
/// result is a separate question the server answers on the next request: it
/// reads a public Concept it was never granted, and writes only where the owner
/// opened the Concept to outside Agents.
export const ConceptSearchResult = z.object({
  items: z.array(PublicConcept),
});
export type ConceptSearchResult = z.infer<typeof ConceptSearchResult>;
