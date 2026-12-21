// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';

import { WrittenDocument, type LineChange } from '../schemas/document.js';

/* What a write tool hands back.
 *
 * **Not the document.** The server answers every save with the whole saved
 * document, body included — right for the web app, which renders it, and
 * wasteful for an agent: a document can be 500 KB, and appending one line to
 * it would cost the agent the whole text back in its context. An editor's own
 * write tool answers "saved" and nothing else, because the writer already
 * knows what it sent.
 *
 * So the body is dropped, and what replaces it depends on what the agent does
 * NOT already know:
 *
 *   write         — it sent the whole body. Nothing to add.
 *   patch/append/
 *   prepend       — it sent a fragment, and does not know where it landed or
 *                   what now surrounds it. `excerpt` shows the changed lines
 *                   with a few either side, numbered as takeida_read_lines numbers
 *                   them.
 *   frontmatter   — `frontmatter` is kept on every response, so the result is
 *                   already there.
 *
 * `note` says in one line what happened and that no read-back is needed, and
 * names the `version.seq` to pass as `expectedVersion` next time — the thing a
 * follow-up line-range patch is refused without.
 *
 * `includeBody: true` restores the full text for the rare caller that wants it.
 */

/// Lines of context either side of a change.
export const EXCERPT_CONTEXT = 3;
/// A change longer than this is shown as its head and tail, not whole.
export const EXCERPT_MAX_CHANGED = 60;
const EXCERPT_HEAD = 20;
const EXCERPT_TAIL = 5;

export const ExcerptLine = z.object({
  /// 1-indexed, exactly as takeida_read_lines and the document map number lines.
  line: z.number().int(),
  text: z.string(),
});

export const SaveExcerpt = z.object({
  /// The first and last line the excerpt covers, context included.
  from: z.number().int(),
  to: z.number().int(),
  lines: z.array(ExcerptLine),
  /// Lines inside the change left out because it was long. Read them with
  /// takeida_read_lines if you need them. Null when nothing was left out.
  elided: z.object({ from: z.number().int(), to: z.number().int() }).nullable(),
});
export type SaveExcerpt = z.infer<typeof SaveExcerpt>;

export const SavedDocument = WrittenDocument.omit({ body: true }).extend({
  /// Present only when `includeBody: true` was passed.
  body: z.string().optional(),
  /// The changed region, for the tools that sent only part of the document.
  /// Null when the body did not change.
  excerpt: SaveExcerpt.nullable().optional(),
  note: z.string(),
});
export type SavedDocument = z.infer<typeof SavedDocument>;

export type SaveKind = 'write' | 'patch' | 'append' | 'prepend' | 'frontmatter';

/// The changed lines of `body` with context, or null when nothing changed.
///
/// `change` is the server's `lineChange`: a span in the NEW body, inclusive,
/// with `endLine = startLine - 1` for a pure deletion — then there is nothing
/// to show but the lines either side of where the text used to be.
export function buildExcerpt(body: string, change: LineChange | null): SaveExcerpt | null {
  if (!change) return null;

  const lines = body.split('\n');
  const total = lines.length;
  const start = change.startLine;
  // A deletion's span is empty; clamp so the window arithmetic stays sane.
  const end = Math.max(change.endLine, start - 1);

  const from = Math.max(1, start - EXCERPT_CONTEXT);
  const to = Math.min(total, end + EXCERPT_CONTEXT);
  const at = (n: number) => ({ line: n, text: lines[n - 1] ?? '' });
  const range = (a: number, b: number) =>
    b < a ? [] : Array.from({ length: b - a + 1 }, (_, i) => at(a + i));

  const changed = end - start + 1;
  if (changed <= EXCERPT_MAX_CHANGED) {
    return { from, to, lines: range(from, to), elided: null };
  }

  const headEnd = start + EXCERPT_HEAD - 1;
  const tailStart = end - EXCERPT_TAIL + 1;
  return {
    from,
    to,
    lines: [...range(from, headEnd), ...range(tailStart, to)],
    elided: { from: headEnd + 1, to: tailStart - 1 },
  };
}

function describeChange(kind: SaveKind, doc: WrittenDocument): string {
  const c = doc.lineChange;
  if (kind === 'frontmatter') return 'Frontmatter saved; the result is in `frontmatter`.';
  if (!c) {
    // A first version has nothing to compare against, so the server reports
    // no range for a document that was just created.
    // Not "nothing changed": a replacement with the same body can still have
    // changed the frontmatter, and this response cannot tell the two apart.
    return doc.version.seq === 1 && kind === 'write'
      ? `Created, ${doc.stats.lineCount} lines.`
      : 'Saved; the body is unchanged.';
  }
  const span =
    c.endLine < c.startLine
      ? `removed ${c.linesRemoved} line(s) at line ${c.startLine}`
      : `lines ${c.startLine}-${c.endLine} (+${c.linesAdded} -${c.linesRemoved})`;
  return `Saved: ${span}; the document is now ${doc.stats.lineCount} lines.`;
}

/// Shape one save for an agent. `includeBody` keeps the full text.
export function toSaved(doc: WrittenDocument, kind: SaveKind, includeBody = false): SavedDocument {
  const { body, ...rest } = doc;
  const showExcerpt = kind === 'patch' || kind === 'append' || kind === 'prepend';
  const excerpt = showExcerpt ? buildExcerpt(body ?? '', doc.lineChange) : undefined;

  const elided =
    excerpt?.elided != null
      ? ` Lines ${excerpt.elided.from}-${excerpt.elided.to} of the change are left out; takeida_read_lines has them.`
      : '';
  const bodyNote = includeBody
    ? 'The full body is included because you asked for it.'
    : 'The body is not returned, and you do not need to read it back.';
  const note =
    `${describeChange(kind, doc)}${elided} Version ${doc.version.seq} — pass it as ` +
    `\`expectedVersion\` for your next line-range edit. ${bodyNote}`;

  return {
    ...rest,
    ...(includeBody && body !== null ? { body } : {}),
    ...(excerpt === undefined ? {} : { excerpt }),
    note,
  };
}
