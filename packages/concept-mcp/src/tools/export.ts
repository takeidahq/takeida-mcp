import { CONCEPT_ARG } from './defineTool.js';
import { z } from 'zod';

import { writeVault } from '../export/writeVault.js';
import { conceptPath, defineTool, requireConcept, type ToolDefinition } from './defineTool.js';

/* Carrying a Concept out to disk.
 *
 * **The only tool here that writes to the filesystem.** Every other one makes
 * an HTTP call and hands back JSON; this one takes a directory and leaves a
 * vault in it. That is a different kind of power, and it is bounded twice
 * rather than once:
 *
 *   TAKEIDA_EXPORT_ROOT   unset means this tool is not registered at all, so a
 *                       missing setting cannot widen to "anywhere on disk"
 *   `within()`          every path resolves under that root, and one that
 *                       escapes is refused rather than clamped
 *
 * The server's part of the bargain is that it ships PARTS — `body` and
 * `frontmatter` arrive separately, and attachments arrive as presigned URLs.
 * Assembly happens in `export/`, because only the thing writing the files knows
 * what an attachment tag should point at.
 */

const ExportResult = z.object({
  directory: z.string(),
  documentsWritten: z.number().int(),
  attachmentsWritten: z.number().int(),
  attachmentsFailed: z.array(z.object({ filename: z.string(), reason: z.string() })),
  danglingLinks: z.number().int(),
  pages: z.number().int(),
  exportId: z.string(),
});

const exportConcept = defineTool({
  name: 'takeida_export_concept',
  title: 'Export a Concept to disk',
  description: [
    'Writes a Concept to a folder as ordinary Markdown files, with its attachments',
    'downloaded and its embeds pointing at them. The result is a vault that opens in',
    'Obsidian or any editor — no Takeida needed to read it.',
    '',
    'THIS WRITES FILES. Everything lands under the export root this connection was',
    'configured with, and `into` is a folder inside it. A path that tries to leave is',
    'refused rather than trimmed.',
    '',
    'Pass `path` to take part of a Concept rather than all of it — a folder like',
    '"field-notes/2026", or one document like "field-notes/recipe.md". Omit it for',
    'everything.',
    '',
    'What lands: one folder named for the Concept, holding the documents at their own',
    'paths, an `attachments/` folder, and `takeida.json` describing what was taken.',
    'There is no link graph — links live in the document text, and to follow them use',
    'takeida_get_document_map and takeida_traverse_graph. Mentions become plain text',
    '("@Ada Okonkwo"): a vault has no people to point them at.',
    '',
    'ONE EXPORT SPENDS ONE OF A DAILY BUDGET, counted per Concept. Paging through what',
    'was opened is free, and this tool finishes the paging itself, so exporting twice',
    'to compare costs twice. Export once and read the files.',
    '',
    'Check `attachmentsFailed`. A file object storage could not serve is reported',
    'rather than failing the whole export, and its embed is left unresolved so a',
    'reader can see something is missing instead of finding a link to nothing.',
  ].join('\n'),
  requires: ['concept:export'],
  inputSchema: z.object({
    concept: z
      .string()
      .optional()
      .describe(CONCEPT_ARG),
    into: z
      .string()
      .min(1)
      .max(512)
      .describe('Folder inside the export root to write into, e.g. "exports" or "research".'),
    path: z
      .string()
      .max(1024)
      .optional()
      .describe('A folder or single document within the Concept. Omit to take everything.'),
  }),
  outputSchema: ExportResult,
  async execute(input, ctx) {
    const concept = requireConcept(input, ctx);

    // Unreachable while `selectTools` keeps this tool unregistered without a
    // root — and checked anyway, because the alternative to a clear refusal
    // here is `undefined` reaching a path join.
    if (ctx.exportRoot === null) {
      throw new Error(
        'Export is not enabled for this connection. Set TAKEIDA_EXPORT_ROOT to the folder exports may be written under.',
      );
    }

    const report = await writeVault({
      client: ctx.client,
      root: ctx.exportRoot,
      into: input.into,
      conceptPath: conceptPath(ctx, concept),
      subPath: input.path,
    });

    return {
      directory: report.directory,
      documentsWritten: report.documentsWritten,
      attachmentsWritten: report.attachmentsWritten,
      attachmentsFailed: [...report.attachmentsFailed],
      danglingLinks: report.danglingLinks,
      pages: report.pages,
      exportId: report.exportId,
    };
  },
});

export const EXPORT_TOOLS: readonly ToolDefinition[] = [exportConcept];
