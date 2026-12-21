// GENERATED from the shared tool definitions; do not edit.

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { contentHash, freshKey, sealBytes, sealMessage } from '../crypto.js';
import type { LoadedFile } from '../files.js';
import { ApiMessage, ApiSendResult, ApiUpload, type ParticipantRef } from '../schemas/messages.js';
import { shapeMessage, type ShapedMessage } from '../shape.js';
import type { ToolContext } from './defineTool.js';

/* What every sending and reading tool shares: how a conversation is named,
 * who a message is for, and the two ways a message leaves — at once, or, with
 * files, reserved, uploaded and finalized. */

export const Kind = z
  .enum(['room', 'dm', 'channel', 'thread'])
  .describe('What kind of conversation: a room, a DM, a workspace channel, or a thread in a channel.');

export const ConversationId = z
  .guid()
  .describe('The conversation id, from takeida_list_conversations or an inbox item.');

export const Where = { kind: Kind, id: ConversationId };

export const Mentions = z
  .array(z.object({ kind: z.enum(['user', 'agent']), id: z.guid() }).strict())
  .max(50)
  .optional()
  .describe(
    'Who the message is for, as { kind, id } pairs. REQUIRED in a room, a channel or a thread when you are ' +
      'there as yourself (mode "agent"): every message must tag at least one participant you are allowed to ' +
      'address, or it is refused with agent_tag_required. Everybody in the conversation still reads it. ' +
      'Take the ids from takeida_get_privileges — only people listed there may be tagged. Not needed in a DM, ' +
      'nor where you speak for your owner (mode "lent").',
  );

export const ReplyTo = z.guid().optional().describe('The id of the message this one answers, to show it as a reply.');

export const ClientRef = z
  .string()
  .min(1)
  .max(100)
  .optional()
  .describe(
    'An idempotency key. Repeat the same one when retrying a send that may have gone through, and the ' +
      'message is not sent twice. Omit it and one is made for you.',
  );

export const conversationPath = (where: { kind: string; id: string }): string =>
  `/conversations/${where.kind}/${encodeURIComponent(where.id)}`;

interface Envelope {
  mentions?: ParticipantRef[] | undefined;
  reply_to?: string | undefined;
  client_ref?: string | undefined;
}

const envelope = (e: Envelope) => ({
  clientRef: e.client_ref ?? randomUUID(),
  ...(e.mentions && e.mentions.length > 0 ? { mentions: e.mentions } : {}),
  ...(e.reply_to ? { replyTo: e.reply_to } : {}),
});

/// A message with no files: sealed here, sent whole.
export async function sendNow(
  ctx: ToolContext,
  where: { kind: string; id: string },
  message: { type: string; text?: string | undefined; extra?: Record<string, unknown> } & Envelope,
): Promise<ShapedMessage> {
  const sealed = message.text !== undefined && message.text !== '' ? sealMessage(message.text) : { perMessageKey: freshKey() };
  const sent = await ctx.client.post(`${conversationPath(where)}/messages`, ApiMessage, {
    body: { ...envelope(message), type: message.type, ...sealed, ...(message.extra ?? {}) },
  });
  return shapeMessage(sent);
}

/// A message with files: each sealed under its own key, declared at its
/// SEALED size, reserved, uploaded to the URLs the server signs, and
/// finalized — where the server checks every stored object's size and hash
/// before anybody sees the message.
export async function sendWithFiles(
  ctx: ToolContext,
  where: { kind: string; id: string },
  message: {
    type: 'file' | 'voice';
    text?: string | undefined;
    files: LoadedFile[];
    /// Per file, beside its name, type and size — a voice note's length.
    declare?: (index: number) => Record<string, unknown>;
  } & Envelope,
): Promise<ShapedMessage> {
  const base = `${conversationPath(where)}/messages`;
  const sealedFiles = message.files.map((file) => ({ file, ...sealBytes(file.bytes) }));
  const sealedText = message.text !== undefined && message.text !== '' ? sealMessage(message.text) : { perMessageKey: freshKey() };

  const answer = await ctx.client.post(base, ApiSendResult, {
    body: {
      ...envelope(message),
      type: message.type,
      ...sealedText,
      files: sealedFiles.map((s, i) => ({
        filename: s.file.filename,
        mimeType: s.file.mimeType,
        byteSize: s.sealed.length,
        // Declared before the upload: the PUT is signed with it, and storage
        // refuses any other bytes.
        contentHash: contentHash(s.sealed),
        ...(message.declare ? message.declare(i) : {}),
      })),
    },
  });
  // A retry of a send that already went through answers the message it made.
  const reservation = ApiUpload.safeParse(answer);
  if (!reservation.success) return shapeMessage(ApiMessage.parse(answer));
  const reserved = reservation.data;

  const finished: { slot: number; fileKey: string }[] = [];
  for (const upload of reserved.uploads) {
    const s = sealedFiles[upload.slot];
    if (!s) throw new Error(`The server reserved a file slot (${upload.slot}) that was not sent.`);
    // Stored already, by an earlier try of this send: nothing to upload.
    if (!upload.stored && upload.url) {
      const url = upload.url.startsWith('/') ? ctx.serverUrl + upload.url : upload.url;
      // The headers exactly as the link was signed: type, length, SHA-256.
      const put = await ctx.storage(url, { method: 'PUT', headers: upload.headers, body: s.sealed });
      if (put.status < 200 || put.status >= 300) {
        throw new Error(`Storage refused "${s.file.filename}" (${put.status}). Nothing was sent; send again.`);
      }
    }
    finished.push({ slot: upload.slot, fileKey: s.key });
  }

  const sent = await ctx.client.post(`${base}/${encodeURIComponent(reserved.messageId)}/finalize`, ApiMessage, {
    body: { files: finished },
  });
  return shapeMessage(sent);
}
