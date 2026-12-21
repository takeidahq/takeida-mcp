// GENERATED from the shared tool definitions; do not edit.

import { CONCEPT_ARG } from './defineTool.js';
import { z } from 'zod';
import {
  ExplainResult,
  ConceptSearchResult,
  SearchMode,
  SearchResults,
  SearchSort,
} from '../schemas/search.js';
import { effectiveLimit } from '../shaping/bounds.js';
import {
  conceptPath,
  defineTool,
  draftOf,
  requireConcept,
  type ToolDefinition,
} from './defineTool.js';

/// Finding things, which comes in two flavours that are easy to confuse and are
/// not interchangeable: finding WHICH CONCEPT to work in, and searching the
/// CONTENT inside one you already have. The descriptions below lead with the
/// distinction because picking the wrong one returns an empty result rather
/// than an error, and an empty result reads as "nothing exists".

const findConcepts = defineTool({
  name: 'takeida_find_concepts',
  title: 'Find a Concept',
  description: [
    'Finds PUBLIC Concepts by name or by address, and returns what matched.',
    '',
    'THIS FINDS CONCEPTS. IT DOES NOT SEARCH INSIDE ONE. To search the documents of a',
    'Concept you already have, use takeida_search_concept — this answers the earlier',
    'question of which Concept to work in at all.',
    '',
    'Both ways of naming one work, and the name is the one you are more likely to',
    'have. A Concept identifier is generated — eight characters like "fdkqnv4s" — so',
    'it is exactly what nobody remembers, while "Field Notes" is what a person would',
    'actually tell you. Partial names match, words from the middle of a name match,',
    'and a small typo still matches.',
    '',
    'An address ranks above a name, because a partial identifier is not a guess:',
    'nobody types five characters of a generated address by accident.',
    '',
    'AN EMPTY RESULT MEANS NOTHING MATCHED, not that nothing exists. Results are never',
    'padded to fill the list, so a near-miss is absent rather than shown as a weak',
    'match — try different words rather than assuming the Concept is not there.',
    '',
    'Finding a Concept is not being given it. On a public Concept you were never',
    'granted you can read, and you can write only where its owner opened it to outside',
    'Agents; anything else is refused on the next call.',
  ].join('\n'),
  requires: [],
  idempotent: true,
  inputSchema: z.object({
    query: z
      .string()
      .min(1)
      .max(2048)
      .describe('A name, part of a name, or a Concept identifier.'),
  }),
  outputSchema: ConceptSearchResult,
  async execute(input, ctx) {
    return ctx.client.get('/c/search', ConceptSearchResult, { query: { q: input.query } });
  },
});

const searchConcept = defineTool({
  name: 'takeida_search_concept',
  title: 'Search within a Concept',
  description: [
    'Full-text search over the documents of one Concept, returning ranked hits with',
    'highlighted snippets and full provenance on each.',
    '',
    'THIS IS THE FIRST THING TO CALL BEFORE WRITING ANYTHING. Adding a document that',
    'duplicates one already present is the commonest way an agent makes a knowledge',
    'base worse, and it is only avoidable by looking first.',
    '',
    '`mode` picks how matching works: "lexical" matches the words as written and is',
    'the default; "semantic" matches meaning and finds documents that use different',
    'vocabulary for the same idea; "hybrid" runs both. Reach for semantic when a',
    'lexical search returned nothing but you believe the subject is covered.',
    '',
    'Pass `draft` to search a Draft instead of the trunk — useful for checking what',
    'your own in-progress work already contains. If a query returns nothing and you',
    'suspect the syntax rather than the corpus, call takeida_explain_query.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Omit to search the trunk, the approved state.'),
    query: z.string().min(1).max(4000),
    mode: SearchMode.optional(),
    sort: SearchSort.optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().optional(),
    highlight: z.boolean().optional().describe('Return snippets. On by default.'),
  }),
  outputSchema: SearchResults,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = draftOf(input, ctx);
    return ctx.client.post(`${conceptPath(ctx, concept)}/search`, SearchResults, {
      body: {
        query: input.query,
        ...(draft === undefined ? {} : { draft }),
        ...(input.mode === undefined ? {} : { mode: input.mode }),
        ...(input.sort === undefined ? {} : { sort: input.sort }),
        ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        ...(input.highlight === undefined ? {} : { highlight: input.highlight }),
        limit: effectiveLimit(input.limit, ctx.maxResults),
      },
      // A search changes nothing, so a retried one costs a round trip and
      // nothing else. POST rather than GET only because a query can be long.
      idempotent: true,
    });
  },
});

const explainQuery = defineTool({
  name: 'takeida_explain_query',
  title: 'Explain a query',
  description: [
    'Parses a search query and describes in plain language what it would match,',
    'WITHOUT running it.',
    '',
    'Call this when takeida_search_concept returned nothing and you are not sure whether',
    'the corpus is empty or the query is malformed. A malformed query returns zero',
    'hits rather than an error, which reads exactly like "nothing matched" — so an',
    'agent that skips this step rewrites a query that was never the problem.',
    '',
    '`ok: false` means the query is broken and `error.position` names the offending',
    'character. `ok: true` with an explanation that does not match your intent means',
    'the query parses but asks for something other than what you meant.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    query: z.string().min(1).max(4000),
  }),
  outputSchema: ExplainResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.post(`${conceptPath(ctx, concept)}/search/explain`, ExplainResult, {
      body: { query: input.query },
      idempotent: true,
    });
  },
});

/// One document found by its name (server `DocumentFindResult`).
const FoundDocument = z.object({
  concept: z.object({ identifier: z.string(), name: z.string() }),
  document: z.object({ id: z.string(), path: z.string(), title: z.string() }),
  /// Where it matches: `trunk: false` means only on drafts you can read.
  on: z.object({ trunk: z.boolean(), drafts: z.array(z.string()) }),
  score: z.number(),
});

const findDocument = defineTool({
  name: 'takeida_find_document',
  title: 'Find a document by name',
  description: [
    'Finds a document by its name or path when you know roughly what it is called',
    'but not its id: "roadmap", "Meeting notes 3 Dec", "specs/billing".',
    '',
    'Pass `concept` to look in one Concept. Leave it out (on a connection with no',
    'default Concept) to look in every Concept you can reach. Each hit gives the',
    'Concept, the document id, and whether it matches on the trunk or only on drafts.',
    '',
    'This matches NAMES, not content. To find documents about a subject, use',
    'takeida_search_concept. Type at least 2 characters.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG + ' Omit to look in every Concept you can reach.'),
    name: z.string().trim().min(2).max(100).describe('All or part of the document\'s name or path.'),
    limit: z.number().int().min(1).max(50).optional().describe('At most this many hits (default 20).'),
  }),
  outputSchema: z.object({ results: z.array(FoundDocument) }),
  async execute(input, ctx) {
    const concept = input.concept ?? ctx.defaultConcept;
    const query = { q: input.name, ...(input.limit === undefined ? {} : { limit: input.limit }) };
    const path = concept ? `${conceptPath(ctx, concept)}/documents/find` : '/me/concepts/documents';
    return ctx.client.get(path, z.object({ results: z.array(FoundDocument) }), { query });
  },
});

export const SEARCH_TOOLS: readonly ToolDefinition[] = [findConcepts, searchConcept, explainQuery, findDocument];
