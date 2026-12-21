// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { openMessage, sealMessage } from '../crypto.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

/* The Agent's own calendar and todos (Mode A): everything that reached it in a
 * chat — in its DM, tagging it, sent by it, answered or worked by it — and what
 * it keeps itself, its own todos and standalone events (no call: nobody else is
 * in one). This file is the same in the connector, message-mcp and the plugin. */

const Loose = z.object({}).passthrough();
const Sealed = z.object({ encryptedContent: z.string(), key: z.string() });

const When = z.string().datetime({ offset: true });

/// An own todo's item as the Agent reads it.
const OwnTodo = z
  .object({
    id: z.string(),
    title: Sealed,
    summary: Loose,
    items: z.array(z.object({ id: z.string(), encryptedContent: z.string(), key: z.string(), done: z.boolean() }).passthrough()),
  })
  .passthrough();

const shapeOwnTodo = (t: z.infer<typeof OwnTodo>) => ({
  todo_id: t.id,
  title: openMessage(t.title.encryptedContent, t.title.key),
  summary: t.summary,
  items: t.items.map((i) => ({ item_id: i.id, text: openMessage(i.encryptedContent, i.key), done: i.done })),
});

const myTodos = defineTool({
  name: 'takeida_my_todos',
  title: 'My todos',
  section: 'agenda',
  description:
    'Your todos: your own (titles opened), and every chat todo in your DMs, that tags you, that you sent or have ' +
    'worked on. state "open" (default) leaves completed ones out. Work a chat todo with takeida_update_todo, your ' +
    'own with takeida_update_my_todo.',
  inputSchema: z.object({ state: z.enum(['open', 'all']).optional() }).strict(),
  async execute(input, ctx) {
    const list = await ctx.client.get('/todos', z.object({ items: z.array(Loose) }), { query: { state: input.state ?? 'open' } });
    return {
      items: list.items.map((i) => {
        const t = i as { kind?: string; title?: { encryptedContent: string; key: string } };
        return t.kind === 'own' && t.title ? { ...i, title: openMessage(t.title.encryptedContent, t.title.key) } : i;
      }),
    };
  },
});

const createMyTodo = defineTool({
  name: 'takeida_create_my_todo',
  title: 'Make a todo of my own',
  section: 'agenda',
  description: 'A todo of your own: in no chat, for nobody else — a checklist you keep. A title, up to 50 items, and when it falls due.',
  inputSchema: z
    .object({
      title: z.string().trim().min(1).max(200),
      items: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
      due_at: When.optional(),
    })
    .strict(),
  async execute(input, ctx) {
    const title = sealMessage(input.title);
    const items = (input.items ?? []).map((text) => {
      const s = sealMessage(text);
      return { encryptedContent: s.encryptedContent, key: s.perMessageKey };
    });
    const made = await ctx.client.post('/todos', OwnTodo, {
      body: { encryptedContent: title.encryptedContent, perMessageKey: title.perMessageKey, todo: { items, ...(input.due_at ? { dueAt: input.due_at } : {}) } },
    });
    return shapeOwnTodo(made);
  },
});

const updateMyTodo = defineTool({
  name: 'takeida_update_my_todo',
  title: 'Work a todo of my own',
  section: 'agenda',
  description: 'Tick or untick items of one of your own todos, add items, or remove them; delete: true deletes the whole todo.',
  inputSchema: z
    .object({
      todo_id: z.guid(),
      done: z.array(z.object({ item_id: z.guid(), done: z.boolean() })).max(50).optional(),
      add: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
      remove: z.array(z.guid()).max(50).optional(),
      delete: z.boolean().optional(),
    })
    .strict(),
  async execute(input, ctx) {
    const path = `/todos/${encodeURIComponent(input.todo_id)}`;
    if (input.delete) {
      await ctx.client.delete(path, z.unknown());
      return { deleted: true };
    }
    const ops = [
      ...(input.done ?? []).map((d) => ({ op: 'done', id: d.item_id, done: d.done })),
      ...(input.add ?? []).map((text) => {
        const s = sealMessage(text);
        return { op: 'add', encryptedContent: s.encryptedContent, key: s.perMessageKey };
      }),
      ...(input.remove ?? []).map((id) => ({ op: 'remove', id })),
    ];
    const todo = ops.length > 0 ? await ctx.client.post(`${path}/items`, OwnTodo, { body: { ops } }) : await ctx.client.get(path, OwnTodo);
    return shapeOwnTodo(todo);
  },
});

export const EventFields = {
  title: z.string().trim().min(1).max(200),
  starts_at: When,
  ends_at: When.optional(),
  all_day: z.boolean().optional(),
  timezone: z.string().trim().min(1).max(64).describe('An IANA zone, e.g. "Europe/London".'),
  notes: z.string().trim().max(4000).optional(),
  location: z.string().trim().max(300).optional(),
};

export const eventBody = (input: {
  title?: string | undefined;
  starts_at?: string | undefined;
  ends_at?: string | undefined;
  all_day?: boolean | undefined;
  timezone?: string | undefined;
  notes?: string | undefined;
  location?: string | undefined;
}) => ({
  ...(input.title !== undefined ? { title: input.title } : {}),
  ...(input.starts_at !== undefined ? { startsAt: input.starts_at } : {}),
  ...(input.ends_at !== undefined ? { endsAt: input.ends_at } : {}),
  ...(input.all_day !== undefined ? { allDay: input.all_day } : {}),
  ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
  ...(input.notes !== undefined ? { notes: input.notes } : {}),
  ...(input.location !== undefined ? { location: input.location } : {}),
});

export const AGENDA_TOOLS: readonly ToolDefinition[] = [myTodos, createMyTodo, updateMyTodo];
