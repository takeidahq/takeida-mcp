import { mkdir } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/* Where an export is allowed to write.
 *
 * **This is the only module in the adapter that turns a model's words into a
 * filesystem path**, and every other tool here makes an HTTP call and returns
 * JSON. That asymmetry is the whole reason this file exists: a request body is
 * something the server validates, and a path is something this process obeys.
 *
 * Two arguments arrive from a model and neither can be trusted:
 *
 *   `into`  where the agent was told to put the vault
 *   `path`  a document path from the SERVER — trusted more, but not enough.
 *           It reaches the database through an import, and an import is a
 *           manifest a client wrote. `..` never means anything to a document
 *           table, so a path carrying one was never a valid document; treating
 *           it as text on the way in and as a path on the way out is exactly
 *           how a store of harmless strings becomes a write outside the vault.
 */

export class ExportPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportPathError';
  }
}

/// A root that exists and can be written to, resolved once.
///
/// Resolved rather than taken as given, because a relative root would move with
/// the process's working directory — and a sandbox whose boundary depends on
/// where a process happened to start is not a boundary.
export async function prepareRoot(configured: string): Promise<string> {
  const root = resolve(configured);
  await mkdir(root, { recursive: true });
  return root;
}

/// A path under `root`, or a refusal.
///
/// **`resolve` first, compare second.** Checking the string for `..` before
/// normalising is the classic mistake: it passes `a/../../b`, whose segments
/// are individually innocent, and it refuses a directory legitimately named
/// `..bar`. Resolving collapses the traversal, and `relative` then answers the
/// only question that matters — is the result still inside?
///
/// A resolved path that escapes produces a `relative` beginning `..`, or an
/// absolute one when the two are on different Windows drives. Both are refused.
export function within(root: string, ...segments: readonly string[]): string {
  const target = resolve(root, ...segments);
  const rel = relative(root, target);

  if (rel === '') return target;

  // `rel === '..'` or a first segment of exactly `..`, never `startsWith('..')`.
  // A directory legitimately named `..bar` produces a relative path beginning
  // with two dots and is INSIDE the root — refusing it is the same mistake as
  // scanning the input for `..` before resolving, made one line later. Only a
  // whole segment means "up".
  const escapes = rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../');
  if (escapes || isAbsolute(rel)) {
    throw new ExportPathError(
      `That path leaves the export root. Everything an export writes stays under ${root}.`,
    );
  }
  return target;
}

/// A document path from the server, made safe to join.
///
/// Absolute paths and drive letters are stripped rather than refused: the
/// document is real and the caller asked for it, so writing it at the sane
/// place inside the vault serves them better than failing the whole export over
/// one odd row. A `..` segment is a different matter and IS refused — there is
/// no sane interpretation of it, and silently dropping it would write a
/// document somewhere the caller did not ask for while reporting success.
export function safeDocumentPath(path: string): string {
  const cleaned = path.replace(/^[a-zA-Z]:/, '').replace(/^[/\\]+/, '');
  const parts = cleaned.split(/[/\\]+/).filter((p) => p !== '' && p !== '.');

  if (parts.some((p) => p === '..')) {
    throw new ExportPathError(`A document path may not contain "..": ${path}`);
  }
  if (parts.length === 0) {
    throw new ExportPathError(`A document path resolved to nothing: ${path}`);
  }
  return parts.join(sep);
}

/// A filename safe to write, for an attachment somebody uploaded.
///
/// Uploaded filenames are the least trustworthy strings in the product — chosen
/// by a person, stored verbatim, and never a path in the database. Reduced to
/// one segment with nothing left that could change where it lands.
///
/// The id is prefixed rather than the name being made unique some other way,
/// because two documents may legitimately carry `diagram.png` and neither is a
/// duplicate of the other. The prefix also gives the tag rewrite an exact
/// string to look for.
export function attachmentFilename(id: string, filename: string): string {
  const base = filename.split(/[/\\]+/).pop() ?? '';
  const safe = base.replace(/[^\w.\- ]+/g, '_').replace(/^\.+/, '').trim();
  return safe.length > 0 ? `${id}-${safe}` : id;
}

/// Creates the directory a file is about to be written into.
export async function ensureParent(filePath: string): Promise<void> {
  await mkdir(join(filePath, '..'), { recursive: true });
}
