// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { openBytes } from '../crypto.js';
import { ApiFileDownload, ApiMessagePage } from '../schemas/messages.js';
import { conversationPath, Where } from './common.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

export function fileTools(mode: 'path' | 'inline'): ToolDefinition[] {
  const downloadFile = defineTool({
    name: 'takeida_download_file',
    title: 'Download a file from a message',
    section: 'files',
    idempotent: true,
    description:
      'Fetch one file from a message this Agent may read, and decrypt it. Name the message by its `seq` and ' +
      'the file by its `slot`, both from takeida_read_messages or the inbox. ' +
      (mode === 'path'
        ? 'It is saved inside the files folder (under takeida-downloads, never over an existing file) and the path is returned.'
        : 'Text comes back as text; anything else as base64, up to the connector’s size limit.'),
    inputSchema: z
      .object({
        ...Where,
        seq: z.number().int().min(1).describe('The message’s seq.'),
        slot: z.number().int().min(0).max(9).describe('Which of its files.'),
        ...(mode === 'path'
          ? { save_as: z.string().min(1).optional().describe('Where to save it, inside the files folder. Defaults to takeida-downloads/<its name>.') }
          : {}),
      })
      .strict(),
    async execute(input, ctx) {
      const base = conversationPath(input);
      const page = await ctx.client.get(`${base}/messages`, ApiMessagePage, { query: { after: input.seq - 1, limit: 1 } });
      const message = page.items.find((m) => m.seq === input.seq);
      if (!message) throw new Error(`No message with seq ${input.seq} that this Agent may read here.`);
      const file = message.files?.find((f) => f.slot === input.slot);
      if (!file) throw new Error(`Message ${input.seq} has no file in slot ${input.slot}.`);

      const link = await ctx.client.get(`${base}/files/${message.id}/${input.slot}`, ApiFileDownload);
      const url = link.url.startsWith('/') ? ctx.serverUrl + link.url : link.url;
      const got = await ctx.storage(url, { method: 'GET' });
      if (got.status < 200 || got.status >= 300) throw new Error(`Storage answered ${got.status} for that file.`);
      const bytes = openBytes(await got.bytes(), file.key);
      if (bytes === null) throw new Error('The file could not be decrypted: its key is missing, or the stored bytes were altered.');

      const saveAs = (input as { save_as?: string }).save_as;
      return ctx.files.save({ filename: file.filename, mimeType: file.mimeType, bytes }, saveAs);
    },
  });
  return [downloadFile];
}
