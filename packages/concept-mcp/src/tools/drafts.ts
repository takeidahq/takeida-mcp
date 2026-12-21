// GENERATED from the shared tool definitions; do not edit.

import { CONCEPT_ARG } from './defineTool.js';
import { z } from 'zod';
import {
  Draft,
  DraftDiff,
  ResolvedDraftConflictResult,
  UpdateDraftSettingsBody,
  UpdateFromBaseResult,
} from '../schemas/draft.js';
import { NewDraftName } from '../schemas/primitives.js';
import { Conflict } from '../schemas/proposal.js';
import { deriveIdempotencyKey } from '../client/TakeidaClient.js';
import { conceptPath, defineTool, draftOf, requireConcept, type ToolDefinition } from './defineTool.js';
import { DIFF_VIEW_GUIDE, diffViewInput, readDiff } from './diff-view.js';

/// Drafts — where writing happens.
///
/// **The trunk is not writable, and that is the whole product.** Every change
/// starts by creating a Draft, and reaches the approved knowledge base only
/// through a Proposal somebody merged. These four tools cover the Draft half of
/// that loop: make one, find one, see what it changed, and bring it up to date
/// when the ground moved underneath it.

const createDraft = defineTool({
  name: 'takeida_create_draft',
  title: 'Create a Draft',
  description: [
    'Creates a Draft to write in, and returns it. THIS IS THE FIRST STEP OF EVERY',
    'CHANGE — the trunk is read-only, and a write with no Draft has nowhere to go.',
    '',
    'Name it `<namespace>/<slug>`, lowercase, e.g. "agent/api-docs-refresh". The',
    'namespace is what keeps one writer\'s work legible among everybody else\'s, so use',
    'a stable one rather than a fresh word each time.',
    '',
    '`base` names the Draft to cut from and defaults to the trunk, which is what you',
    'want unless you are deliberately building on unmerged work. Pass `pinned: true`',
    'to keep the Draft alive after its Proposal merges.',
    '',
    'Next: write with takeida_write_document or takeida_patch_document, passing this',
    'Draft\'s name as `draft`, then open a Proposal with takeida_open_proposal.',
  ].join('\n'),
  requires: ['draft:create'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    name: NewDraftName.describe(
      '<namespace>/<slug>, lowercase, at most 120 characters. e.g. "agent/api-docs-refresh".',
    ),
    base: z.string().max(200).optional().describe('The Draft to fork from. Defaults to the trunk.'),
    pinned: z.boolean().optional().describe('Survive the merge of its Proposal.'),
  }),
  outputSchema: Draft,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.post(`${conceptPath(ctx, concept)}/drafts`, Draft, {
      body: {
        name: input.name,
        ...(input.base === undefined ? {} : { base: input.base }),
        ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
      },
    });
  },
});

const listDrafts = defineTool({
  name: 'takeida_list_drafts',
  title: 'List Drafts',
  description: [
    'Lists every Draft in the Concept — the trunk first, then the rest newest first —',
    'with who owns each, how many documents it has changed, whether it is stale, and',
    'the number of any Proposal open on it.',
    '',
    'Call this before creating a Draft, to find work already in flight on the same',
    'subject; and to recover the name of a Draft you created earlier in the session.',
    '',
    '`stale: true` means the base has moved on since this Draft forked. Fix it with',
    'takeida_update_draft_from_base before proposing, or the merge will be contested.',
    '`isTrunk: true` marks the one Draft nobody writes to directly.',
  ].join('\n'),
  requires: ['work:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
  }),
  outputSchema: z.object({ items: z.array(Draft), nextCursor: z.string().nullable() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(
      `${conceptPath(ctx, concept)}/drafts`,
      z.object({ items: z.array(Draft), nextCursor: z.string().nullable() }),
      {
        query: {
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        },
      },
    );
  },
});

const getDraftDiff = defineTool({
  name: 'takeida_get_draft_diff',
  title: 'Diff a Draft against its base',
  description: [
    'Returns what a Draft changed relative to its base: per document a unified body',
    'diff, a key-wise frontmatter diff, the change kind, and line counts.',
    '',
    DIFF_VIEW_GUIDE,
    '',
    'Read this before opening a Proposal, to check the change is what you meant and',
    'nothing was swept in by accident. `kind` distinguishes added, modified, deleted',
    'and renamed — a rename that reads as delete-plus-add usually means the move went',
    'through a write rather than through takeida_move_document.',
    '',
    'Frontmatter is diffed key by key rather than as text, so a reordered YAML block',
    'is correctly reported as no change at all.',
    '',
    'The trunk has no base and diffing it is refused.',
  ].join('\n'),
  requires: ['work:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Defaults to the configured Draft.'),
    ...diffViewInput,
  }),
  outputSchema: DraftDiff,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = draftOf(input, ctx);
    if (draft === undefined) throw new MissingDraftError('takeida_get_draft_diff');
    return readDiff(ctx, `${conceptPath(ctx, concept)}/drafts/${encodeURIComponent(draft)}/diff`, input);
  },
});

const updateDraftFromBase = defineTool({
  name: 'takeida_update_draft_from_base',
  title: 'Update a Draft from its base',
  description: [
    'Re-merges a Draft against the CURRENT state of its base, pulling in everything',
    'that landed since the Draft forked.',
    '',
    'Call this when takeida_list_drafts reports the Draft as `stale`, or when a merge was',
    'refused for being behind. Doing it before review is the courtesy that keeps a',
    'reviewer from approving a diff computed against something that no longer exists.',
    '',
    'The result reports `updated` documents and a `conflicts` array with full detail (id,',
    'path, kind, and all three sides) for whatever collided. Documents that merged cleanly',
    'are applied even when others conflict — one collision never withholds the rest.',
    '',
    'Answer each conflict with takeida_resolve_draft_conflict, using its `id`. The Draft is',
    'caught up once the last one is answered. The conflicts are stored, so if you lose',
    'track of them, takeida_list_draft_conflicts reads them back.',
  ].join('\n'),
  requires: ['document:write'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Defaults to the configured Draft.'),
  }),
  outputSchema: UpdateFromBaseResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = draftOf(input, ctx);
    if (draft === undefined) throw new MissingDraftError('takeida_update_draft_from_base');
    return ctx.client.post(
      `${conceptPath(ctx, concept)}/drafts/${encodeURIComponent(draft)}/update-from-base`,
      UpdateFromBaseResult,
    );
  },
});

const setDraftAutoUpdate = defineTool({
  name: 'takeida_set_draft_auto_update',
  title: 'Turn a Draft\'s auto-update on or off',
  description: [
    'Sets whether this Draft keeps itself current automatically. ON (the default for',
    'every new Draft) means a Proposal or stack layer publishing to trunk re-merges this',
    'Draft against the new state on its own, in the background. OFF means it falls behind',
    'deliberately until somebody catches it up by hand.',
    '',
    'Turning it back ON does not retroactively replay what was missed while it was off —',
    'it only resumes being kept current from that point forward. To catch up a backlog',
    'either way, call takeida_update_draft_from_base; one call applies everything the Draft',
    'missed.',
    '',
    'A background pass that hits a genuine conflict turns this OFF by itself, so the same',
    'collision is not silently re-discovered on every future publish — check `autoUpdate`',
    'on takeida_list_drafts if a Draft seems to have stopped updating on its own.',
  ].join('\n'),
  requires: ['document:write'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Defaults to the configured Draft.'),
    autoUpdate: z.boolean().describe('true to turn auto-update on, false to turn it off.'),
  }),
  outputSchema: Draft,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = draftOf(input, ctx);
    if (draft === undefined) throw new MissingDraftError('takeida_set_draft_auto_update');
    return ctx.client.patch(
      `${conceptPath(ctx, concept)}/drafts/${encodeURIComponent(draft)}/settings`,
      Draft,
      { body: UpdateDraftSettingsBody.parse({ autoUpdate: input.autoUpdate }) },
    );
  },
});

const listDraftConflicts = defineTool({
  name: 'takeida_list_draft_conflicts',
  title: 'List a Draft\'s outstanding conflicts',
  description: [
    'Lists the conflicts takeida_update_draft_from_base found on a Draft and nobody has',
    'answered yet, oldest first. Each carries its `id`, the document and path, the',
    'kind, and all three sides — `base` before either change, `theirs` from the base',
    'Draft, `mine` from this Draft.',
    '',
    'Call this to pick up where a catch-up left off: the conflicts are stored, so they',
    'are still here after the response that found them is gone. An empty list on a',
    'Draft that is still `stale` means there is nothing to answer — run',
    'takeida_update_draft_from_base again.',
    '',
    'These are a DRAFT\'s conflicts. A Proposal\'s are on takeida_get_proposal and are',
    'answered with takeida_resolve_conflict instead.',
  ].join('\n'),
  requires: ['work:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Defaults to the configured Draft.'),
  }),
  outputSchema: z.object({ items: z.array(Conflict) }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = draftOf(input, ctx);
    if (draft === undefined) throw new MissingDraftError('takeida_list_draft_conflicts');
    return ctx.client.get(
      `${conceptPath(ctx, concept)}/drafts/${encodeURIComponent(draft)}/conflicts`,
      z.object({ items: z.array(Conflict) }),
    );
  },
});

const resolveDraftConflict = defineTool({
  name: 'takeida_resolve_draft_conflict',
  title: 'Resolve a Draft conflict',
  description: [
    'Answers one conflict a catch-up (takeida_update_draft_from_base) found on a Draft.',
    'The answer covers the whole document, so any other conflict on the same document',
    'is settled with it.',
    '',
    '`theirs` drops this Draft\'s change and takes the base\'s copy. `mine` keeps this',
    'Draft\'s version. `manual` writes the `content` you supply — the right choice',
    'whenever both sides carried something worth keeping, which in prose is most of',
    'the time.',
    '',
    'TWO DIFFERENT DOCUMENTS AT ONE PATH (kind `add_add`): every answer leaves ONE',
    'document there, the base\'s, so its history and incoming links survive. `mine`',
    'puts this Draft\'s text onto it; identical copies change nothing.',
    '',
    'The result reports `remaining`, and `caughtUp: true` once the last one is',
    'answered — the Draft is then level with the base as it stood when the catch-up',
    'ran. Anything published since still needs another takeida_update_draft_from_base.',
    '',
    'You need write access to the Draft (your own, or one your role lets you edit).',
    'This is for a DRAFT\'s conflicts; a Proposal\'s use takeida_resolve_conflict.',
  ].join('\n'),
  requires: ['document:write'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Defaults to the configured Draft.'),
    conflictId: z.guid().describe('The `id` from the catch-up or the listing.'),
    resolution: z.enum(['mine', 'theirs', 'manual']),
    content: z
      .string()
      .max(4 * 1024 * 1024)
      .optional()
      .describe('The merged content. Used when resolution is "manual".'),
  }),
  outputSchema: ResolvedDraftConflictResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = draftOf(input, ctx);
    if (draft === undefined) throw new MissingDraftError('takeida_resolve_draft_conflict');
    const path =
      `${conceptPath(ctx, concept)}/drafts/${encodeURIComponent(draft)}` +
      `/conflicts/${encodeURIComponent(input.conflictId)}/resolve`;
    return ctx.client.post(path, ResolvedDraftConflictResult, {
      body: {
        resolution: input.resolution,
        ...(input.content === undefined ? {} : { content: input.content }),
      },
      idempotencyKey: deriveIdempotencyKey('takeida_resolve_draft_conflict', input),
    });
  },
});

const clearDraftConflicts = defineTool({
  name: 'takeida_clear_draft_conflicts',
  title: 'Abandon a Draft\'s outstanding conflicts',
  description: [
    'Forgets every unanswered conflict on a Draft WITHOUT deciding any of them.',
    '',
    'Nothing is written and the Draft does not catch up: it stays `stale`, and the next',
    'takeida_update_draft_from_base finds the same conflicts again. Use it to back out of a',
    'catch-up you do not want to finish now — never as a way to make conflicts go away.',
    'To settle them, answer each with takeida_resolve_draft_conflict.',
  ].join('\n'),
  requires: ['document:write'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().optional().describe('Defaults to the configured Draft.'),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const draft = draftOf(input, ctx);
    if (draft === undefined) throw new MissingDraftError('takeida_clear_draft_conflicts');
    // 204 with no body; the client reads an empty response as `{}`.
    await ctx.client.delete(
      `${conceptPath(ctx, concept)}/drafts/${encodeURIComponent(draft)}/conflicts`,
      z.object({}),
    );
    return { ok: true };
  },
});

/// Raised when a tool that must address one specific Draft was given none.
///
/// **Distinct from letting the request go out with no `draft`.** Elsewhere an
/// absent Draft means the trunk and is a valid answer; here the Draft is a path
/// segment, so omitting it addresses a different endpoint entirely and the
/// failure would arrive as a confusing 404.
export class MissingDraftError extends Error {
  readonly code = 'draft_required';
  constructor(tool: string) {
    super(
      // Both ways a default is set, because this file is the same in the
      // local adapter (an environment variable) and the connector (its URL).
      `${tool} needs a Draft, and this connection has no default one. Pass \`draft\` (a Draft's name, e.g. "agent/notes"). ` +
        'Call takeida_list_drafts to see which Drafts exist, or takeida_create_draft to start one. ' +
        '(A default is set with TAKEIDA_DEFAULT_DRAFT for a local adapter, or ?draft= on the connector URL.)',
    );
    this.name = 'MissingDraftError';
  }
}

const deleteDraft = defineTool({
  name: 'takeida_delete_draft',
  title: 'Delete a Draft',
  description: [
    'Deletes a Draft and everything written on it that was never merged.',
    '',
    'THIS DESTROYS UNMERGED WORK AND CANNOT BE UNDONE. Anything merged is already part',
    'of the trunk and is unaffected; anything not merged is gone.',
    '',
    'Use it to clean up after YOURSELF — an abandoned attempt, a Draft you created by',
    'mistake, a branch whose Proposal you closed. Deleting a Draft somebody else is',
    'working on destroys their work, and a Draft with an open Proposal is a request',
    'somebody may be part-way through reviewing.',
    '',
    'PREFER CLOSING THE PROPOSAL to deleting the Draft. Closing withdraws the request',
    'and keeps the work, so it can be reopened; this keeps nothing.',
    '',
    'Check takeida_list_drafts for the owner and any open Proposal before calling.',
  ].join('\n'),
  requires: ['draft:delete'],
  destructive: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().describe('The Draft to delete. Named, never defaulted.'),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.delete(
      `${conceptPath(ctx, concept)}/drafts/${encodeURIComponent(input.draft)}`,
      z.object({ ok: z.boolean() }),
    );
  },
});

export const DRAFT_TOOLS: readonly ToolDefinition[] = [
  deleteDraft,
  createDraft,
  listDrafts,
  getDraftDiff,
  updateDraftFromBase,
  listDraftConflicts,
  resolveDraftConflict,
  clearDraftConflicts,
  setDraftAutoUpdate,
];
