// GENERATED from the shared tool definitions; do not edit.

import { FileAccessError, mimeOf, safeName, type AttachmentInput, type FileAccess, type LoadedFile } from './files.js';

/* Files for a connector, which has no disk.
 *
 * On a laptop an attachment is a path inside one folder (`files.ts`). A remote
 * connector serves strangers from shared infrastructure: there is no folder
 * that is theirs, so a file arrives as its bytes and a download leaves the
 * same way. The ceiling is small on purpose. Every byte travels through the
 * model's context as base64, and the connector reads a whole request into
 * memory, so this is for a report or a screenshot, not a film. Larger files
 * belong to the local adapter.
 */

const TEXTUAL = /^(text\/|application\/(json|xml|yaml|x-yaml|javascript)$)/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function inlineFiles(maxBytes: number): FileAccess {
  const load = (input: AttachmentInput): LoadedFile => {
    if (!input.content_base64 || !input.filename) {
      throw new FileAccessError(
        'file_refused',
        'Give the file as `filename` and `content_base64`. This connector has no disk, so it cannot read a path.',
      );
    }
    const encoded = input.content_base64.replace(/\s+/g, '');
    if (!BASE64.test(encoded) || encoded.length % 4 !== 0) {
      throw new FileAccessError('file_refused', `"${input.filename}": content_base64 is not valid base64.`);
    }
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length === 0) throw new FileAccessError('file_refused', `"${input.filename}" is empty.`);
    if (bytes.length > maxBytes) {
      throw new FileAccessError(
        'file_too_large',
        `"${input.filename}" is ${bytes.length} bytes; this connector attaches at most ${maxBytes}. ` +
          'A larger file is sent with the local adapter, which reads it from a folder.',
      );
    }
    const filename = safeName(input.filename);
    return { filename, mimeType: input.mime_type ?? mimeOf(filename), bytes };
  };

  const deliver = (file: LoadedFile): Record<string, unknown> => {
    if (file.bytes.length > maxBytes) {
      throw new FileAccessError(
        'file_too_large',
        `"${file.filename}" is ${file.bytes.length} bytes; this connector returns at most ${maxBytes}. ` +
          'Open it in Takeida, or download it with the local adapter, which saves to a folder.',
      );
    }
    const about = { filename: file.filename, mime_type: file.mimeType, size_bytes: file.bytes.length };
    return TEXTUAL.test(file.mimeType)
      ? { ...about, text: file.bytes.toString('utf8') }
      : { ...about, content_base64: file.bytes.toString('base64') };
  };

  return {
    mode: 'inline',
    // Through a promise, so a refusal is a rejection like any other failure.
    read: (input) => Promise.resolve(input).then(load),
    save: (file) => Promise.resolve(file).then(deliver),
  };
}
