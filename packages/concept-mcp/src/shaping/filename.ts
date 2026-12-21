// GENERATED from the shared tool definitions; do not edit.

/**
 * A filename safe to write: no folder part, nothing but letters, digits, dot,
 * dash and underscore, no leading dot, at most 120 characters with the
 * extension kept. The name comes from whoever attached the file, so none of it
 * is trusted, in a path or in a message.
 *
 * From the agent harness's `downloads.ts`, where
 * `takeida_get_document_attachments` began. It lives here so the tool can name
 * a file in an answer on every host, disk or no disk.
 */
export function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+/, '');
  if (cleaned === '' || /^\.*$/.test(cleaned)) return 'attachment';
  if (cleaned.length <= 120) return cleaned;
  const ext = /\.[A-Za-z0-9]{1,10}$/.exec(cleaned)?.[0] ?? '';
  return cleaned.slice(0, 120 - ext.length) + ext;
}
