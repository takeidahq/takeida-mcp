// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { AgentConceptAccess, Me, WhoAmI, whoAmI } from '../schemas/identity.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

/// Where an agent starts. Two tools that answer "who am I" and "what can I
/// reach", and nothing else — every other tool needs at least one of those
/// answers before it can be called sensibly.

const whoami = defineTool({
  name: 'takeida_whoami',
  title: 'Who am I',
  description: [
    'Returns who this connection is — the Agent\'s name, slug and description — and,',
    'when the connection names an Organization, the role and permissions it holds there.',
    '',
    'Call this first when you are unsure whether an action is available to you.',
    '',
    'Permissions are a property of standing in one Organization, so they are reported',
    'only when this connection names one. A connection that names none is not limited:',
    'it reaches every Concept this key can, in any Organization. Use',
    '`takeida_list_concepts` to see them and the role held in each.',
  ].join('\n'),
  requires: [],
  idempotent: true,
  inputSchema: z.object({}),
  outputSchema: WhoAmI,
  async execute(_input, ctx) {
    const org = ctx.principal.organization?.slug;
    return whoAmI(await ctx.client.get('/me', Me, org === undefined ? {} : { query: { org } }));
  },
});

const listConcepts = defineTool({
  name: 'takeida_list_concepts',
  title: 'List Concepts',
  description: [
    'Lists every Concept this key can reach, in every Organization, with the role held',
    'in each and how it is reached.',
    '',
    'Call this first, and whenever a tool refuses with `concept_required` or',
    '`not_found`. The `concept.identifier` of a row here is what every other tool takes',
    'as its `concept` argument — an identifier addresses a Concept on its own, so you',
    'never need to know or name its Organization.',
    '',
    'Three kinds of access appear here, and all three are usable the same way:',
    '  `mode_a`    this Agent was admitted to the Organization in its own right',
    '  `mode_b`    it works on standing its owner lent it',
    '  `external`  it was pointed at somebody else\'s public Concept',
    '',
    'Check `effectiveRole` before relying on a row: it is what the access currently',
    'reaches, and `null` means the grant exists but is suspended or its owner\'s own',
    'standing has lapsed, so writes there will refuse. `role` is only what the grant',
    'says on paper.',
  ].join('\n'),
  requires: [],
  idempotent: true,
  inputSchema: z.object({}),
  outputSchema: z.object({ items: z.array(AgentConceptAccess) }),
  async execute(_input, ctx) {
    // `/me/agent-concepts`, not `/o/{org}/c`.
    //
    // The old path listed one Organization's Concepts, which made this tool
    // wrong in three ways at once: it needed a bound Organization, it reported
    // Mode A only, and it silently omitted every Concept the Agent had been
    // lent or pointed at. This one asks what the KEY can reach, which is the
    // question the tool's name has always promised to answer.
    const items = await ctx.client.get('/me/agent-concepts', z.array(AgentConceptAccess));
    return { items };
  },
});

export const ORIENTATION_TOOLS: readonly ToolDefinition[] = [whoami, listConcepts];
