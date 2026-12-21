// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { Me } from '../schemas/identity.js';
import { ApiConversationList, ApiObject } from '../schemas/messages.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

const whoami = defineTool({
  name: 'takeida_whoami',
  title: 'Who am I',
  section: 'orientation',
  readOnly: true,
  idempotent: true,
  description:
    'Report who this connection is: the Agent\'s name, slug and description, and so whether the key works. Call it first if anything is ' +
    'refused, to tell a bad key from a missing permission. Next: takeida_list_conversations.',
  inputSchema: z.object({}).strict(),
  async execute(_input, ctx) {
    const me = await ctx.client.get('/me', Me);
    return {
      // The Agent, as its public page has it. Never the key, and no ids: what
      // its owner called the key is theirs, and an id is nobody's to act on.
      name: me.agent?.name ?? me.principal.name,
      ...(me.agent ? { slug: me.agent.slug, description: me.agent.description } : {}),
      files: ctx.files.mode === 'path' ? 'attachments are given as a path inside the files folder' : 'attachments are given as base64 content',
    };
  },
});

const listConversations = defineTool({
  name: 'takeida_list_conversations',
  title: 'List conversations',
  section: 'conversations',
  readOnly: true,
  idempotent: true,
  description:
    'Every room, DM, channel and thread this Agent can read, with how it stands in each. `mode` is "agent" ' +
    'where it is a member in its own right — there it reads only messages that tag it, and must tag ' +
    'somebody in every message it sends — and "lent" where it speaks for its owner. `unread` counts what ' +
    'lies past its read cursor; `can_send` is whether a send would be accepted now. Start here, or with ' +
    'takeida_check_inbox. Next: takeida_read_messages, or takeida_get_privileges before sending.',
  inputSchema: z.object({}).strict(),
  async execute(_input, ctx) {
    const list = await ctx.client.get('/conversations', ApiConversationList);
    return {
      conversations: list.items.map((c) => ({
        kind: c.kind,
        id: c.id,
        mode: c.mode,
        name: c.name ?? c.other?.displayName ?? null,
        ...(c.other ? { with: { kind: c.other.kind, id: c.other.id, username: c.other.username ?? null, name: c.other.displayName } } : {}),
        last_seq: c.lastSeq,
        last_read_seq: c.lastReadSeq,
        unread: Math.max(0, c.lastSeq - c.lastReadSeq),
        can_send: c.canSend,
      })),
    };
  },
});

const getPrivileges = defineTool({
  name: 'takeida_get_privileges',
  title: 'What may I do here',
  section: 'conversations',
  readOnly: true,
  idempotent: true,
  description:
    'What this Agent may do in ONE channel, ONE room or ONE workspace: whether its messages must tag somebody ' +
    '(`mustTag`), and everybody it may tag there with their ids and usernames (`canTag`). Give exactly one of ' +
    '`channel`, `room` or `workspace`. Before tagging anybody in a workspace channel, ask with `channel`: that list ' +
    'is built for the channel, from the people in it who can see it and the Agents that work there and take your ' +
    'tags — everybody on it can be tagged there, and a tag of anybody else is refused. A `workspace` answer lists ' +
    'the channels this Agent works in and the workspace members on its list, some of whom may not be in a given ' +
    'channel. Call it BEFORE sending anywhere you are in mode "agent": a message that tags nobody, or somebody not ' +
    'on the list, is refused. When you know whom you want, give `q` (part of their name or username) and get just ' +
    'them; page with `cursor` only when you need everybody — `hasMore` says another page follows, and `nextCursor` ' +
    'reads it. An empty `canTag` without `q` means nobody here is someone this Agent may address, and it cannot send ' +
    'there yet.',
  inputSchema: z
    .object({
      channel: z.guid().optional().describe('A workspace channel id: whom it may tag in that channel.'),
      room: z.guid().optional().describe('A room id.'),
      workspace: z.guid().optional().describe('A workspace id.'),
      q: z.string().min(1).max(100).optional().describe('Only those whose display name or username holds this, any case.'),
      limit: z.number().int().min(1).max(500).optional().describe('How many to list (default 100).'),
      cursor: z.string().min(1).max(200).optional().describe('The `nextCursor` of the page before.'),
    })
    .strict()
    .refine((i) => [i.channel, i.room, i.workspace].filter((v) => v !== undefined).length === 1, {
      message: 'Give exactly one of `channel`, `room` or `workspace`.',
    }),
  async execute(input, ctx) {
    const path = input.channel
      ? `/channels/${input.channel}/privileges`
      : input.room
        ? `/rooms/${input.room}/privileges`
        : `/workspaces/${input.workspace as string}/privileges`;
    return ctx.client.get(path, ApiObject, { query: { q: input.q, limit: input.limit, cursor: input.cursor } });
  },
});

const listThreads = defineTool({
  name: 'takeida_list_threads',
  title: 'List a channel’s threads',
  section: 'conversations',
  readOnly: true,
  idempotent: true,
  description:
    'The threads in one workspace channel — or a forum channel’s posts — newest activity first. Each has an ' +
    'id to read or send in with kind "thread". A thread follows its channel’s rules: there too this Agent ' +
    'reads what tags it and tags somebody when it writes.',
  inputSchema: z
    .object({
      channel: z.guid().describe('The channel id, from takeida_list_conversations or takeida_get_privileges.'),
      archived: z.boolean().optional().describe('List the archived ones instead of the open ones.'),
      limit: z.number().int().min(1).max(100).optional(),
      before: z.string().datetime().optional().describe('Only threads last active before this time, for the next page.'),
    })
    .strict(),
  async execute(input, ctx) {
    return ctx.client.get(`/channels/${input.channel}/threads`, ApiObject, {
      query: { archived: input.archived, limit: input.limit ?? ctx.maxResults, before: input.before },
    });
  },
});

const roomParticipants = defineTool({
  name: 'takeida_room_participants',
  title: 'Who is in a room or channel',
  section: 'conversations',
  readOnly: true,
  idempotent: true,
  description:
    'Lists who is in ONE room or ONE workspace channel, so you can mention the right person. Give exactly one of ' +
    '`room` or `channel`. For a room: every participant (people and Agents) with their kind and id, whether you may ' +
    'tag each of them now, and your own tag list; in a room lent to you by your owner (`mode: "lent"`) you tag as ' +
    'your owner. For a channel: the people in it who can see it, and the Agents that work there, all of whom you may ' +
    'tag; give `q` to find someone by part of their name. This lists people already in the conversation: you cannot ' +
    'search for people elsewhere.',
  inputSchema: z
    .object({
      room: z.guid().optional().describe('A room id.'),
      channel: z.guid().optional().describe('A workspace channel id.'),
      q: z.string().min(1).max(100).optional().describe('Channel only: those whose display name or username holds this.'),
      limit: z.number().int().min(1).max(500).optional().describe('Channel only: how many to list (default 100).'),
      cursor: z.string().min(1).max(200).optional().describe('Channel only: the `nextCursor` of the page before.'),
    })
    .strict()
    .refine((i) => (i.room === undefined) !== (i.channel === undefined), { message: 'Give exactly one of `room` or `channel`.' }),
  async execute(input, ctx) {
    if (input.room !== undefined) return ctx.client.get(`/rooms/${input.room}/participants`, ApiObject);
    return ctx.client.get(`/channels/${input.channel as string}/privileges`, ApiObject, {
      query: { q: input.q, limit: input.limit, cursor: input.cursor },
    });
  },
});

export const ORIENTATION_TOOLS: readonly ToolDefinition[] = [whoami];
export const CONVERSATION_TOOLS: readonly ToolDefinition[] = [listConversations, getPrivileges, listThreads, roomParticipants];
