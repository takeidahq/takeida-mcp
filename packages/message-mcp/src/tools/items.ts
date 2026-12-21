// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { openMessage, sealMessage } from '../crypto.js';
import { ApiTodoDetail, type ApiTodoItem } from '../schemas/messages.js';
import { shapeMessage } from '../shape.js';
import { ClientRef, conversationPath, Mentions, ReplyTo, sendNow, Where } from './common.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

/* Sending and working a todo. Polls and events are takeida_chat_poll and
 * takeida_event (chat-items.ts).
 *
 * Who acts is decided by where the Agent stands, never by a parameter: where it
 * is a member in its own right (mode "agent") it acts as ITSELF, and reaches
 * only what tagged it, or its DM; where its owner lent it the room (mode
 * "lent") it acts as its owner. In a room, a channel or a thread, a todo it
 * sends tags whoever is to work on it (people or Agents it may address — see
 * takeida_get_privileges); in a DM, no tag. */

const MessageId = z.guid().describe('The poll’s, event’s or todo’s message id (`id` in takeida_read_messages).');

const Item = z.object({
  text: z.string().trim().min(1).max(500),
  assignee: z.guid().optional().describe('The one person this item is for: somebody in the chat.'),
});

const sendTodo = defineTool({
  name: 'takeida_send_todo',
  title: 'Send a todo',
  section: 'items',
  description:
    'Send a todo: a title and up to 50 items, optionally due by a time and for particular people. Everyone ' +
    'who can read it may tick, add, edit and move its items (takeida_update_todo). In a room, a channel or a ' +
    'thread where you are in mode "agent", tag whoever is to work on it in `mentions` — people or Agents ' +
    'you may address (takeida_get_privileges); an Agent tagged here can then work it too. In a workspace it ' +
    'needs CREATE_TODOS, as for a person. In a DM no tag is needed.',
  inputSchema: z
    .object({
      ...Where,
      title: z.string().trim().min(1).max(200),
      items: z.array(Item).max(50).optional(),
      due_at: z.string().datetime().optional().describe('When it falls due (ISO 8601, in the future).'),
      assignees: z.array(z.guid()).max(20).optional().describe('Who it is for (people in the chat). None: everyone.'),
      mentions: Mentions,
      reply_to: ReplyTo,
      client_ref: ClientRef,
    })
    .strict(),
  async execute(input, ctx) {
    const items = (input.items ?? []).map((i) => {
      const sealed = sealMessage(i.text);
      return { encryptedContent: sealed.encryptedContent, key: sealed.perMessageKey, ...(i.assignee ? { assignee: i.assignee } : {}) };
    });
    return sendNow(ctx, input, {
      mentions: input.mentions,
      reply_to: input.reply_to,
      client_ref: input.client_ref,
      type: 'todo',
      text: input.title,
      extra: { todo: { items, assignees: input.assignees ?? [], ...(input.due_at ? { dueAt: input.due_at } : {}) } },
    });
  },
});

/// A todo item as the Agent reads it: its text opened, and who did what.
function shapeItem(i: ApiTodoItem) {
  return {
    id: i.id,
    text: openMessage(i.encryptedContent, i.key),
    done: i.done,
    done_by: i.doneByAgent ? { kind: 'agent', ...i.doneByAgent } : i.doneBy ? { kind: 'user', id: i.doneBy.id, name: i.doneBy.displayName } : null,
    for: i.assignee ? { id: i.assignee.id, name: i.assignee.displayName } : null,
    added_by: { kind: i.addedByKind ?? 'user', id: i.addedBy },
    version: i.version,
  };
}

const readTodo = defineTool({
  name: 'takeida_read_todo',
  title: 'Read a todo',
  section: 'items',
  description:
    'A todo in full: its title, due date, and every item opened, in order — whether it is ticked and by ' +
    'whom, who it is for, and its `version` (edits need it). Use the item ids with takeida_update_todo.',
  inputSchema: z.object({ ...Where, message_id: MessageId }).strict(),
  readOnly: true,
  async execute(input, ctx) {
    const todo = await ctx.client.get(`${conversationPath(input)}/todos/${encodeURIComponent(input.message_id)}`, ApiTodoDetail);
    const message = shapeMessage(todo.message);
    return { title: message.text, todo: message.todo, items: todo.items.map(shapeItem) };
  },
});

const Op = z.discriminatedUnion('op', [
  z.object({ op: z.literal('done'), id: z.guid(), done: z.boolean() }).strict(),
  z
    .object({
      op: z.literal('add'),
      text: z.string().trim().min(1).max(500),
      after: z.guid().nullable().optional().describe('Put it after this item; null first; left out, last.'),
      assignee: z.guid().optional(),
    })
    .strict(),
  z.object({ op: z.literal('edit'), id: z.guid(), text: z.string().trim().min(1).max(500), version: z.number().int().positive() }).strict(),
  z.object({ op: z.literal('assign'), id: z.guid(), assignee: z.guid().nullable() }).strict(),
  z.object({ op: z.literal('remove'), id: z.guid() }).strict(),
  z.object({ op: z.literal('move'), id: z.guid(), after: z.guid().nullable() }).strict(),
]);

const updateTodo = defineTool({
  name: 'takeida_update_todo',
  title: 'Work a todo',
  section: 'items',
  description:
    'Change a todo’s items, several at once: tick or untick (`done`), `add` one, `edit` its text (with the ' +
    'item’s `version` from takeida_read_todo), `assign` it to somebody in the chat, `remove` it, or `move` ' +
    'it. You can work a todo that tagged you, or one in your DM. Answers the todo as it now stands.',
  inputSchema: z.object({ ...Where, message_id: MessageId, ops: z.array(Op).min(1).max(50) }).strict(),
  async execute(input, ctx) {
    const ops = input.ops.map((op) => {
      if (op.op === 'add' || op.op === 'edit') {
        const { text, ...rest } = op;
        const sealed = sealMessage(text);
        return { ...rest, encryptedContent: sealed.encryptedContent, key: sealed.perMessageKey };
      }
      return op;
    });
    const todo = await ctx.client.post(`${conversationPath(input)}/todos/${encodeURIComponent(input.message_id)}/items`, ApiTodoDetail, {
      body: { ops },
    });
    const message = shapeMessage(todo.message);
    return { title: message.text, todo: message.todo, items: todo.items.map(shapeItem), ...(todo.added ? { added: todo.added } : {}) };
  },
});

export const ITEM_TOOLS: readonly ToolDefinition[] = [sendTodo, readTodo, updateTodo];
