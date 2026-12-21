import * as YAML from 'yaml';

/* Turning what the server sends into what a vault holds.
 *
 * **The server ships PARTS. This is where they become files.** An export page
 * returns `path`, `title`, `body` and `frontmatter` as separate fields, and
 * nothing on the wire is a `.md` document. That split is deliberate, and the
 * reason is the second job below rather than the first: a body carries
 * `![[att:{uuid}]]`, an opaque id, and only the thing writing files knows what
 * to rewrite it to. A server that assembled the frontmatter but left the tags
 * would hand back something that LOOKS finished and opens with every image
 * broken.
 *
 * See CR-6.5a in the CLI PRD, which states the same contract from the client
 * side. If the CLI and this adapter ever disagree about the join, a round trip
 * the product promises to be byte-identical is not.
 */

/// Frontmatter, in the block format the server writes.
///
/// **The same options the server uses**, and they are not cosmetic. `lineWidth:
/// 0` disables wrapping, so a long URL in a property stays on one line rather
/// than being folded into something that reparses differently. The PLAIN
/// defaults avoid quoting a value that does not need it. Change any of the
/// three and a document exported here stops matching the same document exported
/// by the CLI — which is the drift CR-6.5a exists to prevent.
///
/// Empty frontmatter produces no block at all, rather than an empty pair of
/// fences that every editor renders as a stray rule.
export function serializeFrontmatter(data: Record<string, unknown>): string {
  if (Object.keys(data).length === 0) return '';
  const yaml = YAML.stringify(data, {
    lineWidth: 0,
    defaultStringType: 'PLAIN',
    defaultKeyType: 'PLAIN',
  });
  return `---\n${yaml}---\n`;
}

/// One attachment, as it lands on disk.
export interface PlacedAttachment {
  readonly id: string;
  /// Path relative to the vault root, with forward slashes — this goes INSIDE a
  /// document, where a Windows separator would be wrong on every other machine
  /// that opens the vault.
  readonly vaultPath: string;
}

/// Rewrites an attachment tag to point at the file that was actually written.
///
/// **Without this the vault opens with every image broken.** The tag holds an
/// id, not a name, and it means nothing to Obsidian — no amount of correct
/// frontmatter makes up for it.
///
/// A tag whose id was not downloaded is left exactly as it is. Two ways that
/// happens, and neither is a reason to damage the document: a partial export
/// selected the document but not its attachment, or object storage was
/// unreachable for that one file. Leaving the tag means a reader sees an
/// unresolved reference and can go looking; rewriting it to a file that is not
/// there would look repaired and not be.
export function rewriteAttachmentTags(
  body: string,
  placed: readonly PlacedAttachment[],
): string {
  if (placed.length === 0) return body;

  const byId = new Map(placed.map((a) => [a.id.toLowerCase(), a.vaultPath]));

  // Matched case-insensitively on the prefix, as the server's parser does. The
  // id is captured loosely rather than as a strict UUID: whether it names a
  // real attachment is a lookup, not a parsing question, and a stricter pattern
  // would silently skip a tag this map could have resolved.
  return body.replace(/!\[\[att:([^\]|]+)(\|[^\]]*)?\]\]/gi, (whole, rawId: string) => {
    const target = byId.get(rawId.trim().toLowerCase());
    return target === undefined ? whole : `![[${target}]]`;
  });
}

/// A mention tag — `![[mention:user:<uuid>|Ada Okonkwo]]`, with or without the
/// `!` — capturing its kind and its display text.
const MENTION_TAG = /!?\[\[\s*mention:([a-z]*):[^\]|\n]*(?:\|([^\]\n]*))?\]\]/gi;

/// The form the web app wrote before the tag: a Markdown link titled
/// `arbor-mention:` — `[@Ada](/u/ada "arbor-mention:user otter")`. Documents
/// written then still hold it under the old name; `takeida-mention:` is
/// matched too.
const OLD_MENTION_LINK = /\[([^\]\n]*)\]\(\s*\S+\s+(["'])(?:arbor|takeida)-mention:[^"'\n]*\2\s*\)/g;

/// Rewrites every mention to plain text: `@Ada Okonkwo` for a person or an
/// Agent, the bare name for a Concept.
///
/// **A vault has nobody to resolve a mention against.** In Obsidian the tag is
/// an embed of a file called `mention:user:…` — broken, and `:` cannot even be
/// a filename on Windows — and an old-form mention is a link to `/u/ada`, a
/// file that is not there either. The display text is what the writer saw, so
/// it is what the reader gets. A tag with none has nothing to show, and goes.
export function rewriteMentions(body: string): string {
  return body
    .replace(MENTION_TAG, (_whole, kind: string, display: string | undefined) => {
      const name = display?.trim();
      if (!name) return '';
      return kind.toLowerCase() === 'concept' || name.startsWith('@') ? name : `@${name}`;
    })
    .replace(OLD_MENTION_LINK, (_whole, text: string) => text);
}

/// One document, ready to write.
export function assembleDocument(input: {
  readonly body: string;
  readonly frontmatter: unknown;
  readonly attachments: readonly PlacedAttachment[];
}): string {
  const data =
    input.frontmatter !== null && typeof input.frontmatter === 'object'
      ? (input.frontmatter as Record<string, unknown>)
      : {};

  return serializeFrontmatter(data) + rewriteMentions(rewriteAttachmentTags(input.body, input.attachments));
}

/* **No link graph is written, and that is a decision rather than an omission.**
 *
 * An earlier shape here built `links.json` from the bodies as they were
 * assembled. It was dropped because a graph is a HUMAN artefact: a person looks
 * at a map and sees clusters and gaps, where an agent gets thousands of edges
 * of ambiguous document names — expensive to read and hard to act on.
 *
 * What an agent needs instead is traversal. One document, its links, then
 * follow the one that matters. `takeida_get_document_map` answers what is inside
 * a document, `takeida_get_backlinks` what points at it, and
 * `takeida_traverse_graph` what it points to a few hops out. Each is bounded by a
 * starting point, which is what makes it usable on a Concept of any size.
 *
 * So a vault carries `takeida.json` — the manifest — and the documents. The links
 * live in the document text, which is where they live in the product.
 */
