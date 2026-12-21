// GENERATED from the shared tool definitions; do not edit.

import { CONCEPT_ARG } from './defineTool.js';
import { z } from 'zod';
import { DocumentRefs, UnresolvedLinks } from '../schemas/draft.js';
import { conceptPath, defineTool, requireConcept, type ToolDefinition } from './defineTool.js';

/// The shape of the graph, and where it is broken.
///
/// **In a knowledge base the graph IS the artifact.** A code review tool can
/// tell you a file changed; it cannot tell you that a merge breaks thirty-one
/// backlinks and orphans four documents. These three questions are the ones a
/// wiki quietly gets wrong over time, and none of them is visible by reading
/// any single document.
///
/// Three tools rather than one with a `kind` parameter, because an agent picks
/// a tool by its name: three names are three questions, where one name plus an
/// enum makes the agent choose twice and hides two of the questions inside a
/// parameter it has to guess.
///
/// All three are draft-scoped. Ask them on the Draft you are writing in to see
/// what your own work has broken BEFORE proposing it — which is the moment they
/// are worth something, rather than after somebody has reviewed it.

const findBrokenLinks = defineTool({
  name: 'takeida_find_broken_links',
  title: 'Find broken links',
  description: [
    'Returns every link that points at nothing: the document it is written in, the',
    'text as the author typed it, and THE LINE NUMBER.',
    '',
    'The line is what makes this worth calling. A count of broken links says a Concept',
    'has a problem; a path and a line say where to go, so this is a task list rather',
    'than a report.',
    '',
    'CALL THIS BEFORE OPENING A PROPOSAL, on the Draft you wrote in. A link you broke',
    'is far cheaper to fix while the work is still yours than after a reviewer finds',
    'it. Renaming or moving a document is the commonest way to break several at once —',
    'run this after either.',
    '',
    '`raw` is what the author actually wrote, like "[[Field Notes]]", rather than a',
    'resolved path they never typed. `targetName` is null when the link named a path',
    'instead of a name.',
    '',
    'Next: fix each one with takeida_patch_document, or create the missing document.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Omit to ask the trunk, the approved state.'),
      limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
}),
  outputSchema: UnresolvedLinks,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(`${conceptPath(ctx, concept)}/links/unresolved`, UnresolvedLinks, {
      query: {
        ...(input.draft === undefined ? {} : { draft: input.draft }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      },
    });
  },
});

const findOrphans = defineTool({
  name: 'takeida_find_orphans',
  title: 'Find unreachable documents',
  description: [
    'Returns documents that NOTHING links to — reachable only by knowing they exist.',
    '',
    'An orphan is not broken, and this is not a list of mistakes. It is a list of work',
    'nobody will find by browsing, which in a knowledge base is close to work that is',
    'not there. A document written and never linked from anywhere is the commonest way',
    'good writing gets lost.',
    '',
    'Use it to decide where a new document should be linked FROM, not only what it',
    'should link to. Adding a document without linking to it from somewhere is how the',
    'next orphan gets made.',
    '',
    'Some orphans are correct: an index, a landing page, a document meant to be found',
    'by search. Read before acting.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Omit to ask the trunk, the approved state.'),
      limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
}),
  outputSchema: DocumentRefs,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(`${conceptPath(ctx, concept)}/links/orphans`, DocumentRefs, {
      query: {
        ...(input.draft === undefined ? {} : { draft: input.draft }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      },
    });
  },
});

const findDeadEnds = defineTool({
  name: 'takeida_find_dead_ends',
  title: 'Find documents that link nowhere',
  description: [
    'Returns documents containing no outgoing links at all.',
    '',
    'The mirror of takeida_find_orphans: those cannot be reached, these lead nowhere. A',
    'dead end is often a stub somebody meant to expand, or a page whose context lives',
    "in somebody's head rather than in the graph.",
    '',
    'Useful when you are asked to improve a Concept and have no obvious starting',
    'point: a dead end is usually the cheapest document to make more useful, because',
    'the missing links are the work.',
    '',
    'A short reference note that genuinely has nothing to link to is a legitimate dead',
    'end. This finds candidates, not defects.',
  ].join('\n'),
  requires: ['document:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Omit to ask the trunk, the approved state.'),
      limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
}),
  outputSchema: DocumentRefs,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(`${conceptPath(ctx, concept)}/links/deadends`, DocumentRefs, {
      query: {
        ...(input.draft === undefined ? {} : { draft: input.draft }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      },
    });
  },
});

export const LINK_TOOLS: readonly ToolDefinition[] = [findBrokenLinks, findOrphans, findDeadEnds];
