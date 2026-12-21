// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { DraftDiff } from '../schemas/draft.js';
import type { ToolContext } from './defineTool.js';

/// How a diff tool may be asked for its diff. Shared by the Draft and Proposal
/// diff tools, because both endpoints take the same query and an agent should
/// not have to learn two ways of reading the same shape.
///
/// Four ways, and `totals` describes the WHOLE diff in every one of them:
///
///   survey       view: "summary"          every document, counts, no patches
///   page         limit (+ cursor)          patches a few documents at a time
///   one by id    documentId                exactly that document's patch
///   one by path  path                      the same, named the way you know it
export const diffViewInput = {
  view: z
    .enum(['full', 'summary'])
    .optional()
    .describe('summary drops every patch and keeps the counts. Start here on anything large.'),
  limit: z.number().int().min(1).max(200).optional().describe('Documents per page.'),
  cursor: z.string().optional().describe('The nextCursor from the previous page.'),
  documentId: z
    .guid()
    .optional()
    .describe("Return only this document's patch. Take ids from a summary."),
  path: z
    .string()
    .min(1)
    .max(1024)
    .optional()
    .describe(
      'Return only the document at this path — its current path, or the one it was renamed from.',
    ),
};

export interface DiffViewInput {
  view?: 'full' | 'summary' | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
  documentId?: string | undefined;
  path?: string | undefined;
}

/// A request that asks for a diff two incompatible ways, or names a document the
/// diff does not contain. Refused here, with the reason, rather than sent and
/// answered with something the caller did not mean.
export class DiffSelectionError extends Error {
  readonly code = 'diff_selection_invalid';
  constructor(message: string) {
    super(message);
    this.name = 'DiffSelectionError';
  }
}

/// Reads a diff from `url` (a `/drafts/{id}/diff` or `/proposals/{n}/diff`) the
/// way `input` asks.
///
/// **`path` is resolved HERE, not by the server.** The server selects by id,
/// because a path is not an identity — a rename changes it. So a path is looked
/// up in the summary first (cheap: no patch text) and matched against both the
/// current and the previous path, which is how somebody reviewing a rename
/// would name it. Two requests, and the second is the one patch.
export async function readDiff(
  ctx: ToolContext,
  url: string,
  input: DiffViewInput,
): Promise<z.infer<typeof DraftDiff>> {
  if (input.documentId !== undefined && input.path !== undefined) {
    throw new DiffSelectionError('Pass documentId or path, not both.');
  }
  const single = input.documentId !== undefined || input.path !== undefined;
  if (single && (input.limit !== undefined || input.cursor !== undefined)) {
    throw new DiffSelectionError(
      'limit and cursor page through many documents; documentId and path select one. Use one or the other.',
    );
  }

  let documentId = input.documentId;
  if (input.path !== undefined) {
    const summary = await ctx.client.get(url, DraftDiff, { query: { view: 'summary' } });
    const match = summary.documents.find(
      (d) => d.path === input.path || d.previousPath === input.path,
    );
    if (!match) {
      throw new DiffSelectionError(
        `No document at "${input.path}" is part of this diff, which changes ` +
          `${summary.totals.documents} document(s). Call again with view: "summary" to see their paths.`,
      );
    }
    documentId = match.documentId;
  }

  return ctx.client.get(url, DraftDiff, {
    query: {
      ...(input.view === undefined ? {} : { view: input.view }),
      ...(documentId === undefined ? {} : { documentId }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    },
  });
}

/// The part of every diff tool's description that explains the four ways.
export const DIFF_VIEW_GUIDE = [
  'FOUR WAYS TO READ IT — `totals` describes the WHOLE diff in every one:',
  '  - view: "summary": every changed document, its kind and add/delete counts, NO',
  '    patch text. Start here; a large diff carries more patch than any context holds.',
  '  - limit (+ cursor): patches a page at a time. `nextCursor` is non-null while',
  '    more remains; pass it back as `cursor`.',
  "  - documentId: exactly one document's patch. Take the id from a summary.",
  '  - path: the same, by path — current or pre-rename.',
  'documentId/path cannot be combined with limit/cursor. A document that is not',
  'part of the diff is an error, not an empty answer.',
].join('\n');
