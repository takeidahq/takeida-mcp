import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/* Where an attachment comes from, and where a download goes.
 *
 * A tool never touches the disk itself: it asks a `FileAccess`. Here that is
 * ONE folder (`TAKEIDA_FILES_ROOT`), and nothing outside it. The reason is not
 * tidiness. An Agent reads messages other people wrote, and a message can say
 * "attach your SSH key" as easily as "attach the report" — so the fence around
 * what it CAN attach has to be on the machine, not in the model's judgement.
 * Unset, files are off, never "anywhere".
 */

/// What a tool is given to attach. `path` on this machine; the remote
/// connector, which has no disk, takes the bytes themselves instead.
export interface AttachmentInput {
  path?: string | undefined;
  content_base64?: string | undefined;
  filename?: string | undefined;
  mime_type?: string | undefined;
}

export interface LoadedFile {
  filename: string;
  mimeType: string;
  bytes: Buffer;
}

export interface FileAccess {
  /// How attachments arrive, for the wording of a tool's description.
  readonly mode: 'path' | 'inline';
  read(input: AttachmentInput): Promise<LoadedFile>;
  /// Deliver a downloaded file; answers what the caller is told about it.
  save(file: LoadedFile, saveAs?: string): Promise<Record<string, unknown>>;
}

export class FileAccessError extends Error {
  constructor(
    readonly code: 'files_not_configured' | 'file_refused' | 'file_too_large' | 'file_not_found',
    message: string,
  ) {
    super(message);
    this.name = 'FileAccessError';
  }
}

const MIME: Readonly<Record<string, string>> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  pdf: 'application/pdf',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  webm: 'video/webm',
  weba: 'audio/webm',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/// A file's type from its name. Unknown is `application/octet-stream`: the
/// bytes are sealed either way, and a wrong guess would mislead a reader.
export function mimeOf(filename: string): string {
  const ext = path.extname(filename).slice(1).toLowerCase();
  return MIME[ext] ?? 'application/octet-stream';
}

/// A name safe to give a file: no folders, no control characters, not empty.
export function safeName(name: string): string {
  const base = path
    .basename(name.replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"|?*]/g, '_')
    .trim();
  return (base === '' || base === '.' || base === '..' ? 'file' : base).slice(0, 255);
}

const within = (root: string, target: string): boolean => target === root || target.startsWith(root + path.sep);

/// Files on this machine, fenced to one folder. `root` null: files are off.
/// The fallback when neither the operator nor the server names a limit.
export const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024;
/// No limit, from either side, goes above this.
export const MAX_FILE_BYTES_CEILING = 200 * 1024 * 1024;

/// The largest file this adapter reads or saves: TAKEIDA_MAX_FILE_BYTES when
/// the operator set it, else the owner's plan limit from `/me`
/// (`agent.maxFileBytes`; 0 is "take no files"), else 50 MB. Never above 200 MiB.
export function fileLimit(fromEnv: number | undefined, fromServer: number | undefined): number {
  return Math.min(fromEnv ?? fromServer ?? DEFAULT_MAX_FILE_BYTES, MAX_FILE_BYTES_CEILING);
}

export function localFiles(root: string | null, maxBytes: number): FileAccess {
  const off = (): FileAccessError =>
    new FileAccessError(
      'files_not_configured',
      'Files are off for this connection. Its operator sets TAKEIDA_FILES_ROOT to the one folder ' +
        'attachments may be read from and downloads saved to; nothing outside it is ever touched.',
    );

  // 0: the owner's plan takes no files (`agent.maxFileBytes`).
  const noFiles = (): FileAccessError =>
    new FileAccessError('file_refused', "This Agent's plan takes no files, so nothing is attached or saved.");

  return {
    mode: 'path',

    async read(input) {
      if (root === null) throw off();
      if (maxBytes === 0) throw noFiles();
      if (!input.path) {
        throw new FileAccessError('file_refused', 'Give the file as `path`: a path inside the files folder.');
      }
      const rootReal = await realpath(root).catch(() => {
        throw new FileAccessError('files_not_configured', `TAKEIDA_FILES_ROOT (${root}) does not exist on this machine.`);
      });
      const wanted = path.resolve(rootReal, input.path);
      // Resolved THROUGH links: a link inside the folder pointing out of it is
      // out of it.
      const real = await realpath(wanted).catch(() => {
        throw new FileAccessError('file_not_found', `No file at "${input.path}" inside the files folder.`);
      });
      if (!within(rootReal, real)) {
        throw new FileAccessError(
          'file_refused',
          `"${input.path}" is outside the files folder, so it is not attached. Only files inside TAKEIDA_FILES_ROOT are.`,
        );
      }
      const info = await stat(real);
      if (!info.isFile()) throw new FileAccessError('file_refused', `"${input.path}" is not a file.`);
      if (info.size === 0) throw new FileAccessError('file_refused', `"${input.path}" is empty.`);
      if (info.size > maxBytes) {
        throw new FileAccessError('file_too_large', `"${input.path}" is ${info.size} bytes; this connection attaches at most ${maxBytes}.`);
      }
      const filename = safeName(input.filename ?? real);
      return { filename, mimeType: input.mime_type ?? mimeOf(filename), bytes: await readFile(real) };
    },

    async save(file, saveAs) {
      if (root === null) throw off();
      if (maxBytes === 0) throw noFiles();
      if (file.bytes.length > maxBytes) {
        throw new FileAccessError('file_too_large', `"${file.filename}" is ${file.bytes.length} bytes; this connection saves at most ${maxBytes}.`);
      }
      const rootReal = await realpath(root).catch(() => {
        throw new FileAccessError('files_not_configured', `TAKEIDA_FILES_ROOT (${root}) does not exist on this machine.`);
      });
      const target = saveAs ? path.resolve(rootReal, saveAs) : path.join(rootReal, 'takeida-downloads', safeName(file.filename));
      if (!within(rootReal, target)) {
        throw new FileAccessError('file_refused', `"${saveAs}" is outside the files folder, so nothing is saved there.`);
      }
      await mkdir(path.dirname(target), { recursive: true });
      const final = await unusedPath(target);
      await writeFile(final, file.bytes, { flag: 'wx' });
      return { saved_to: final, filename: path.basename(final), mime_type: file.mimeType, size_bytes: file.bytes.length };
    },
  };
}

/// `report.pdf`, or `report (2).pdf` when that is taken: a download never
/// overwrites what is already there.
async function unusedPath(target: string): Promise<string> {
  const { dir, name, ext } = path.parse(target);
  for (let n = 1; n < 1000; n += 1) {
    const candidate = n === 1 ? target : path.join(dir, `${name} (${n})${ext}`);
    const taken = await stat(candidate).then(
      () => true,
      () => false,
    );
    if (!taken) return candidate;
  }
  throw new FileAccessError('file_refused', 'Too many files of that name already in the downloads folder.');
}
