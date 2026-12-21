// GENERATED from the shared tool definitions; do not edit.

import { CONCEPT_ARG } from './defineTool.js';
import { z } from 'zod';
import {
  Comment,
  Conflict,
  LinkImpact,
  MergeResult,
  Proposal,
  ResolveConflictResult,
  Review,
  ReviewVerdict,
} from '../schemas/proposal.js';
import { DraftDiff } from '../schemas/draft.js';
import { ProposalState } from '../schemas/primitives.js';
import { deriveIdempotencyKey } from '../client/TakeidaClient.js';
import { conceptPath, defineTool, requireConcept, type ToolDefinition } from './defineTool.js';
import { DIFF_VIEW_GUIDE, diffViewInput, readDiff } from './diff-view.js';

/// Proposals — the gate between somebody's working state and the approved
/// knowledge base. A Draft is private working state until a Proposal asks for it
/// to become canon, and merging is the only way anything reaches the trunk.

const listProposals = defineTool({
  name: 'takeida_list_proposals',
  title: 'List Proposals',
  description: [
    'Lists Proposals in the Concept, newest number first, with state, approval counts,',
    'conflict count, and whether each is mergeable.',
    '',
    'Filter with `state` to find work waiting on you: "open" for anything up for',
    'review, "approved" for what is cleared to merge, "conflicted" for what is stuck.',
    '',
    'Call this before starting work, to see whether somebody is already changing what',
    'you were about to change. Two Proposals editing the same documents produce a',
    'conflict that one of them has to resolve by hand.',
  ].join('\n'),
  requires: ['work:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    state: ProposalState.optional().describe('Filter by state. Omit for all.'),
      limit: z.number().int().min(1).max(200).optional().describe('Rows per page.'),
    cursor: z.string().optional().describe('The nextCursor from the previous page.'),
}),
  outputSchema: z.object({ items: z.array(Proposal), nextCursor: z.string().nullable() }),
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.get(
      `${conceptPath(ctx, concept)}/proposals`,
      z.object({ items: z.array(Proposal), nextCursor: z.string().nullable() }),
      {
        query: {
          state: input.state,
          ...(input.limit === undefined ? {} : { limit: input.limit }),
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        },
      },
    );
  },
});

const openProposal = defineTool({
  name: 'takeida_open_proposal',
  title: 'Open a Proposal',
  description: [
    'Asks for a Draft to be reviewed and merged into its base. This is the last step',
    'of a change and the only route to the approved knowledge base.',
    '',
    'WRITE A REAL DESCRIPTION. The reviewer cannot see your reasoning and is deciding',
    'whether to make your assertions canon. Say what changed, why, and what you were',
    'uncertain about — the last of those is worth more than the other two.',
    '',
    'Read takeida_get_draft_diff first and check the change is what you meant. If the',
    'Draft is stale, run takeida_update_draft_from_base before opening, so the reviewer',
    'is not reading a diff against something that has moved.',
    '',
    'Pass `asDraft: true` to open it unfinished, not yet asking for review; promote it',
    'later by opening it properly. Note the two senses of the word: `draft` names the',
    'Draft you wrote in, `asDraft` describes the state of the Proposal itself.',
  ].join('\n'),
  requires: ['pp:open'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    draft: z.string().min(1).max(200).describe('The Draft to publish from.'),
    title: z.string().min(1).max(256).describe('At most 256 characters.'),
    description: z
      .string()
      .max(20000)
      .optional()
      .describe('What changed and why. The reviewer reads only this.'),
    asDraft: z.boolean().optional().describe('Open in the draft state, not yet up for review.'),
  }),
  outputSchema: Proposal,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.post(`${conceptPath(ctx, concept)}/proposals`, Proposal, {
      body: {
        draft: input.draft,
        title: input.title,
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.asDraft === undefined ? {} : { asDraft: input.asDraft }),
      },
      idempotencyKey: deriveIdempotencyKey('takeida_open_proposal', input),
    });
  },
});

/// Everything a reviewer needs about one Proposal, fetched together.
///
/// **Four requests behind one tool, because reviewing on the summary alone is
/// the failure this is meant to prevent.** The counts say a Proposal is
/// mergeable; the diff says what it does; the link impact says what it does to
/// the graph, which nothing else reports. An agent given only the first of those
/// approves confidently and wrongly.
const ProposalDetail = z.object({
  proposal: Proposal,
  diff: DraftDiff,
  linkImpact: LinkImpact,
  conflicts: z.array(Conflict),
});

const getProposal = defineTool({
  name: 'takeida_get_proposal',
  title: 'Get a Proposal',
  description: [
    'Returns one Proposal in full: its state and approval counts, the complete diff,',
    'the impact merging it would have on the link graph, and any unresolved conflicts.',
    '',
    'READ `linkImpact` BEFORE APPROVING OR MERGING. It reports how many links this',
    'breaks and which documents it orphans — the thing a code-review tool cannot tell',
    'you, and in a knowledge base the graph is the artifact. A change that reads',
    'perfectly and orphans four documents is a change that needs a conversation.',
    '',
    'When `mergeable` is false, `blockedBy` names the reasons. Fix those rather than',
    'retrying the merge, which will keep refusing for the same cause.',
    '',
    'THE DIFF COMES BACK AS A SUMMARY BY DEFAULT — every changed document with its',
    'kind and add/delete counts, and no patch text. Opening a Proposal should not',
    'cost a context window, and a large one carries more patch than any reader holds.',
    'Pass `diff: "full"` when you actually need every patch, or leave it and read',
    'the ones that matter with takeida_get_proposal_diff — one document at a time, by',
    'id or path, or a page at a time.',
  ].join('\n'),
  requires: ['work:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    number: z.number().int().positive().describe('The Proposal number.'),
    diff: z
      .enum(['summary', 'full'])
      .optional()
      .describe('summary (the default) omits every patch and keeps the counts.'),
  }),
  outputSchema: ProposalDetail,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const base = `${conceptPath(ctx, concept)}/proposals/${input.number}`;

    const [proposal, diff, linkImpact, conflicts] = await Promise.all([
      ctx.client.get(base, Proposal),
      // **Summary unless asked otherwise.** This call is not optional — opening
      // a Proposal fetches it — so defaulting to the full patch made every
      // large Proposal unreadable whether or not the caller wanted the text.
      ctx.client.get(`${base}/diff`, DraftDiff, {
        query: { view: input.diff === 'full' ? 'full' : 'summary' },
      }),
      ctx.client.get(`${base}/link-impact`, LinkImpact),
      ctx.client.get(`${base}/conflicts`, z.object({ items: z.array(Conflict) })),
    ]);

    return { proposal, diff, linkImpact, conflicts: conflicts.items };
  },
});

/// A Proposal's diff, read any of the four ways.
///
/// **Its own tool rather than takeida_get_draft_diff**, because a Proposal outlives
/// the question "which Draft?": the caller knows a number, not a draft name, and
/// a published Proposal's Draft may be gone while its diff is still the record
/// of what it changed.
const getProposalDiff = defineTool({
  name: 'takeida_get_proposal_diff',
  title: "Read a Proposal's diff",
  description: [
    'Returns what a Proposal changes: per document a unified body diff, a key-wise',
    'frontmatter diff, the change kind, and line counts.',
    '',
    DIFF_VIEW_GUIDE,
    '',
    'takeida_get_proposal already returns the summary alongside the approvals, link',
    'impact and conflicts. Use this to read the patches that summary points you at.',
  ].join('\n'),
  requires: ['work:read'],
  idempotent: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    number: z.number().int().positive().describe('The Proposal number.'),
    ...diffViewInput,
  }),
  outputSchema: DraftDiff,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return readDiff(ctx, `${conceptPath(ctx, concept)}/proposals/${input.number}/diff`, input);
  },
});

const commentOnProposal = defineTool({
  name: 'takeida_comment_on_proposal',
  title: 'Comment on a Proposal',
  description: [
    'Leaves a comment on a Proposal — on the whole thing, on one document, or on one',
    'line of one document.',
    '',
    'Use this for a question or an observation that is not a verdict. A comment does',
    'not gate the merge; takeida_review_proposal does. Reach for a comment when you want',
    'the author to know something and do not want to block them on it.',
    '',
    'Pass `parentId` to reply within an existing thread rather than starting a new one,',
    'and `documentId` with `line` to anchor the comment where it applies.',
  ].join('\n'),
  requires: ['pp:comment'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    number: z.number().int().positive(),
    body: z.string().min(1).max(20000),
    parentId: z.guid().optional().describe('Reply within this thread.'),
    documentId: z.guid().optional().describe('Anchor to one document.'),
    line: z.number().int().nonnegative().optional().describe('Anchor to one line.'),
  }),
  outputSchema: Comment,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.post(
      `${conceptPath(ctx, concept)}/proposals/${input.number}/comments`,
      Comment,
      {
        body: {
          body: input.body,
          ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
          ...(input.documentId === undefined ? {} : { documentId: input.documentId }),
          ...(input.line === undefined ? {} : { line: input.line }),
        },
        idempotencyKey: deriveIdempotencyKey('takeida_comment_on_proposal', input),
      },
    );
  },
});

const reviewProposal = defineTool({
  name: 'takeida_review_proposal',
  title: 'Review a Proposal',
  description: [
    'Records a verdict on a Proposal: `approve`, `request_changes`, or `comment`.',
    '',
    'READ takeida_get_proposal FIRST — the diff AND the link impact. Approving on the',
    'summary counts alone is the failure this whole review step exists to prevent.',
    '',
    'A verdict is recorded against the head it was given on. A later save to the Draft',
    'marks the review stale, so an approval is not a standing permission and work that',
    'keeps moving does not merge on the strength of a review nobody gave to it.',
    '',
    'Use `request_changes` with a body saying specifically what would need to change.',
    'A refusal with no route forward is worse for the author than no review at all.',
  ].join('\n'),
  requires: ['pp:review'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    number: z.number().int().positive(),
    verdict: ReviewVerdict,
    body: z
      .string()
      .max(20000)
      .optional()
      .describe('Your reasoning. Required in practice for request_changes.'),
  }),
  outputSchema: Review,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.post(
      `${conceptPath(ctx, concept)}/proposals/${input.number}/reviews`,
      Review,
      {
        body: {
          verdict: input.verdict,
          ...(input.body === undefined ? {} : { body: input.body }),
        },
        idempotencyKey: deriveIdempotencyKey('takeida_review_proposal', input),
      },
    );
  },
});

const mergeProposal = defineTool({
  name: 'takeida_merge_proposal',
  title: 'Merge a Proposal',
  description: [
    'Merges a Proposal into its base. On the trunk this is the moment the change',
    'becomes approved knowledge, so it is the one action here that is hard to undo.',
    '',
    'Check `mergeable` and `blockedBy` with takeida_get_proposal first. A merge refused',
    'for an unmet requirement will keep being refused until the requirement is met, so',
    'retrying is never the fix.',
    '',
    'A result with `merged: false` and a populated `conflicts` list is a NORMAL',
    'answer, not an error: the overlap is real, nothing was discarded and nothing was',
    'guessed. Resolve each with takeida_resolve_conflict, then merge again.',
    '',
    '`deleteBranch: true` removes the source Draft after merging, unless it is pinned.',
  ].join('\n'),
  requires: ['pp:publish'],
  destructive: true,
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    number: z.number().int().positive(),
    message: z.string().max(1000).optional().describe('The trunk entry message.'),
    deleteBranch: z.boolean().optional().describe('Delete the source Draft unless pinned.'),
  }),
  outputSchema: MergeResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.post(
      `${conceptPath(ctx, concept)}/proposals/${input.number}/merge`,
      MergeResult,
      {
        body: {
          ...(input.message === undefined ? {} : { message: input.message }),
          ...(input.deleteBranch === undefined ? {} : { deleteBranch: input.deleteBranch }),
        },
        idempotencyKey: deriveIdempotencyKey('takeida_merge_proposal', input),
      },
    );
  },
});

const closeProposal = defineTool({
  name: 'takeida_close_proposal',
  title: 'Close a Proposal',
  description: [
    'Closes a Proposal without merging it. The work is not deleted: the Draft survives',
    'and the Proposal can be reopened, so this withdraws a request rather than',
    'destroying anything.',
    '',
    'CLOSE YOUR OWN PROPOSAL WHEN IT IS WRONG. An agent that opens a Proposal, finds a',
    'better approach and opens a second one has left a reviewer two requests and no',
    'signal about which to read. Closing the first says which.',
    '',
    'Good reasons: you superseded it, the need went away, or a review showed the',
    'approach was wrong. A bad reason is that it will not merge — a refused merge',
    'names what is blocking it, and that is usually fixable.',
    '',
    'Next: takeida_reopen_proposal if you change your mind, or leave the Draft and open',
    'a fresh Proposal when the work is ready.',
  ].join('\n'),
  requires: ['pp:open'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    number: z.number().int().positive(),
  }),
  outputSchema: Proposal,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.post(
      `${conceptPath(ctx, concept)}/proposals/${input.number}/close`,
      Proposal,
      { idempotencyKey: deriveIdempotencyKey('takeida_close_proposal', input) },
    );
  },
});

const reopenProposal = defineTool({
  name: 'takeida_reopen_proposal',
  title: 'Reopen a Proposal',
  description: [
    'Reopens a closed Proposal, putting it back in front of reviewers with its',
    'comments and reviews intact.',
    '',
    'Prefer this to opening a replacement when the work is the same work. A new',
    'Proposal starts an empty conversation, so every objection already raised and',
    'answered has to be raised and answered again.',
    '',
    'The Draft must still exist. If it was deleted the work is gone, and a new Draft',
    'and a new Proposal are the only way forward.',
  ].join('\n'),
  requires: ['pp:open'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    number: z.number().int().positive(),
  }),
  outputSchema: Proposal,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.post(
      `${conceptPath(ctx, concept)}/proposals/${input.number}/reopen`,
      Proposal,
      { idempotencyKey: deriveIdempotencyKey('takeida_reopen_proposal', input) },
    );
  },
});

const resolveConflict = defineTool({
  name: 'takeida_resolve_conflict',
  title: 'Resolve a conflict',
  description: [
    'Settles one merge conflict by choosing a side or supplying merged content.',
    '',
    'Get the conflicts from takeida_get_proposal. Each records all three sides — `base`',
    'as it was before either change, `theirs` from the base Draft, `mine` from the',
    'Draft — so a resolution can be reasoned about rather than guessed.',
    '',
    '`mine` and `theirs` take one side wholesale. `manual` takes the `content` you',
    'supply, which is the right choice whenever both sides carried something worth',
    'keeping — and in prose that is most of the time, because two people editing the',
    'same paragraph were usually each adding something real.',
    '',
    'The result reports how many conflicts remain. Merge again once it reaches zero.',
  ].join('\n'),
  requires: ['pp:resolve_conflict'],
  inputSchema: z.object({
    concept: z.string().optional().describe(CONCEPT_ARG),
    number: z.number().int().positive(),
    conflictId: z.guid(),
    resolution: z.enum(['mine', 'theirs', 'manual']),
    content: z
      .string()
      .max(4 * 1024 * 1024)
      .optional()
      .describe('The merged content. Required when resolution is "manual".'),
  }),
  outputSchema: ResolveConflictResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    const path =
      `${conceptPath(ctx, concept)}/proposals/${input.number}` +
      `/conflicts/${encodeURIComponent(input.conflictId)}/resolve`;
    return ctx.client.post(path, ResolveConflictResult, {
      body: {
        resolution: input.resolution,
        ...(input.content === undefined ? {} : { content: input.content }),
      },
      idempotencyKey: deriveIdempotencyKey('takeida_resolve_conflict', input),
    });
  },
});

const updateProposal = defineTool({
  name: 'takeida_update_proposal',
  title: 'Update a Proposal',
  description: [
    'Edits a Proposal\'s title or description, or moves it between draft and ready.',
    '',
    '`ready: true` marks a Proposal opened with `asDraft: true` as ready for review, so',
    'reviewers are asked to look at it. Its Draft must have changes to propose.',
    '`ready: false` takes it back to draft while you keep working.',
    '',
    'Only the Proposal\'s author (or an editor) may change it. Rewrite the description',
    'when the change has moved on: reviewers read it to decide what to approve.',
  ].join('\n'),
  requires: ['pp:update'],
  inputSchema: z
    .object({
      concept: z.string().optional().describe(CONCEPT_ARG),
      number: z.number().int().positive().describe('The Proposal number.'),
      title: z.string().trim().min(1).max(256).optional(),
      description: z.string().max(20000).optional(),
      ready: z.boolean().optional().describe('true: ready for review. false: back to draft.'),
    })
    .refine((i) => i.title !== undefined || i.description !== undefined || i.ready !== undefined, {
      message: 'Send at least one of `title`, `description` or `ready`.',
    }),
  outputSchema: Proposal,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);
    return ctx.client.patch(`${conceptPath(ctx, concept)}/proposals/${input.number}`, Proposal, {
      body: {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.ready === undefined ? {} : { state: input.ready ? 'open' : 'draft' }),
      },
    });
  },
});

export const PROPOSAL_TOOLS: readonly ToolDefinition[] = [
  updateProposal,
  closeProposal,
  reopenProposal,
  openProposal,
  getProposal,
  getProposalDiff,
  listProposals,
  commentOnProposal,
  reviewProposal,
  mergeProposal,
  resolveConflict,
];
