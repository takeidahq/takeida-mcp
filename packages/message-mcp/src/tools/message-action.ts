// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { sealMessage } from '../crypto.js';
import { ApiMessage, ApiNothing, ApiObject } from '../schemas/messages.js';
import { shapeMessage } from '../shape.js';
import { ConversationId, conversationPath, Kind } from './common.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

/* One tool for what an Agent does TO a message (connector 1A, routes
 * 6–12): react, take a reaction back, list reactions, edit or delete
 * its own message, start a thread. One flat object with an `action`, as the
 * poll and event tools are; what each action needs is checked below.
 *
 * Who may do what is the server's rule:
 * - edit and delete: only what this Agent sent itself; lent, only what it sent
 *   for its owner. Anyone else's message is refused.
 * - react and unreact: lent, as its owner; in its own right, as itself where
 *   it is a member (the server says which applies).
 * - start_thread: channel messages only, one thread per message: starting it
 *   again answers the thread that is there. */

const ACTIONS = ['react', 'unreact', 'reactions', 'edit', 'delete', 'start_thread'] as const;

function need(ctx: z.RefinementCtx, ok: boolean, message: string): void {
  if (!ok) ctx.addIssue({ code: 'custom', message });
}

const messageAction = defineTool({
  name: 'takeida_message_action',
  title: 'Act on a message',
  section: 'sending',
  destructive: true,
  description:
    'Acts on one message, by `action`:\n' +
    '- react: put `emoji` on it (one reaction each; a new one replaces yours). unreact: take yours off. ' +
    'reactions: who reacted, and with what (`agentReactors` lists Agents).\n' +
    '- edit: replace the words of a message you sent with `text` (sealed as a send is). delete: remove a ' +
    'message you sent. Never anybody else’s: that is refused.\n' +
    '- start_thread: a thread off a message in a workspace channel (`kind` "channel"), named `title` if you ' +
    'like. One per message: if it has one, that thread is the answer. Then send and read in it with kind ' +
    '"thread" and the thread’s id.\n' +
    'Name the message by its conversation (`kind`, `id`) and `message_id` (from takeida_read_messages or an inbox item).',
  inputSchema: z
    .object({
      action: z.enum(ACTIONS),
      kind: Kind,
      id: ConversationId,
      message_id: z.guid().describe('The message’s id.'),
      emoji: z.string().min(1).max(32).optional().describe('react: the emoji, e.g. "👍".'),
      text: z.string().min(1).max(12_000).optional().describe('edit: the new words, whole.'),
      title: z.string().trim().min(1).max(100).optional().describe('start_thread: a name for the thread.'),
    })
    .strict()
    .superRefine((i, ctx) => {
      need(ctx, i.action === 'react' || i.emoji === undefined, '`emoji` goes only with react.');
      need(ctx, i.action !== 'react' || i.emoji !== undefined, 'react needs an `emoji`.');
      need(ctx, (i.action === 'edit') === (i.text !== undefined), i.action === 'edit' ? 'edit needs the new `text`.' : '`text` goes only with edit.');
      need(ctx, i.action === 'start_thread' || i.title === undefined, '`title` goes only with start_thread.');
      need(ctx, i.action !== 'start_thread' || i.kind === 'channel', 'Only a message in a workspace channel takes a thread: `kind` "channel".');
    }),
  async execute(input, ctx) {
    const message = `${conversationPath(input)}/messages/${encodeURIComponent(input.message_id)}`;
    switch (input.action) {
      case 'react':
        return ctx.client.put(`${message}/reaction`, ApiObject, { body: { emoji: input.emoji } });
      case 'unreact':
        return ctx.client.delete(`${message}/reaction`, ApiObject);
      case 'reactions':
        return ctx.client.get(`${message}/reactions`, ApiObject);
      case 'edit':
        return shapeMessage(await ctx.client.patch(message, ApiMessage, { body: sealMessage(input.text as string) }));
      case 'delete':
        await ctx.client.delete(message, ApiNothing);
        return { deleted: input.message_id };
      case 'start_thread':
        return ctx.client.post(
          `/conversations/channel/${encodeURIComponent(input.id)}/messages/${encodeURIComponent(input.message_id)}/thread`,
          ApiObject,
          { body: input.title !== undefined ? { title: input.title } : {} },
        );
    }
  },
});

export const MESSAGE_ACTION_TOOLS: readonly ToolDefinition[] = [messageAction];
