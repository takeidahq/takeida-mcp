// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import {
  encodeEventContent,
  encodePollContent,
  EVENT_DESCRIPTION_MAX,
  EVENT_LOCATION_MAX,
  EVENT_TITLE_MAX,
  POLL_MAX_OPTIONS,
  POLL_MIN_OPTIONS,
  POLL_OPTION_MAX,
  POLL_QUESTION_MAX,
} from '../content.js';
import { ApiEventDetail, ApiMessage, ApiObject, ApiPollDetail } from '../schemas/messages.js';
import { shapeMessage } from '../shape.js';
import { EventFields, eventBody } from './agenda.js';
import { ClientRef, Kind, ConversationId, conversationPath, Mentions, ReplyTo, sendNow } from './common.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

/* Polls and events: one tool for each, with an `action` (plan
 * 92e5fbac §2A, §2B). They replace takeida_send_poll and takeida_vote_poll, and
 * takeida_send_event, takeida_respond_event, takeida_my_calendar,
 * takeida_create_my_event and takeida_update_my_event.
 *
 * The schema is one flat object, not a union: a client wants an object at the
 * top of a tool's input. What each action needs is checked below, and the
 * description says it.
 *
 * Who sees what is the server's rule, not this file's: where the Agent is a
 * member in its own right (mode "agent") it reaches only the polls and events
 * that tagged it in a room or channel, and everything in its DM; where its
 * owner lent it the room it acts as its owner. A list shows active ones unless
 * asked for closed (polls) or past (events). */

const MessageId = z.guid().describe('The poll’s or event’s message id (`id` in takeida_read_messages, or from a list).');
const Page = {
  limit: z.number().int().min(1).max(50).optional().describe('list: how many (default 20).'),
  before: z.string().min(1).max(200).optional().describe('list: the `before` cursor of the page you read, for older ones.'),
  after: z.string().min(1).max(200).optional().describe('list: the `after` cursor of the page you read, for newer ones.'),
};

/// What one action needs, said once for the error and once for the description.
function need(ctx: z.RefinementCtx, ok: boolean, message: string): void {
  if (!ok) ctx.addIssue({ code: 'custom', message });
}

const pollOf = (detail: z.infer<typeof ApiPollDetail>) => ({
  poll: shapeMessage(detail.message).poll,
  my_vote: detail.myVote,
  ...(detail.voters ? { voters: detail.voters.map((v) => ({ id: v.user.id, name: v.user.displayName, options: v.options })) } : {}),
  ...(detail.agentVoters ? { agent_voters: detail.agentVoters.map((v) => ({ id: v.agent.id, name: v.agent.name, options: v.options })) } : {}),
});

const eventOf = (detail: z.infer<typeof ApiEventDetail>) => ({
  event: shapeMessage(detail.message).event,
  my_response: detail.myResponse,
  ...(detail.responders ? { responders: detail.responders.map((r) => ({ id: r.user.id, name: r.user.displayName, response: r.response })) } : {}),
  ...(detail.agentResponders ? { agent_responders: detail.agentResponders.map((r) => ({ id: r.agent.id, name: r.agent.name, response: r.response })) } : {}),
});

const Cursors = { before: z.string().nullable(), after: z.string().nullable() };
const PollList = z.object({ items: z.array(z.object({ message: ApiMessage, myVote: z.array(z.number()).nullable() }).passthrough()), ...Cursors }).passthrough();
const EventList = z.object({ items: z.array(z.object({ message: ApiMessage, myResponse: z.string().nullable().optional() }).passthrough()), ...Cursors }).passthrough();

const chatPoll = defineTool({
  name: 'takeida_chat_poll',
  title: 'Polls in a chat',
  section: 'items',
  description:
    'Polls in one conversation (`kind` and `id`), by `action`:\n' +
    '- send: ask a question with 2 to 12 `options` (`multi_select`, `anonymous` and `closes_at` optional). In a ' +
    'workspace it needs CREATE_POLLS. In a room, channel or thread where you are in mode "agent" it must tag someone ' +
    '(`mentions`), as any message must.\n' +
    '- vote: `message_id` and `options`, the indexes you choose (from 0); one unless the poll is multi-select. ' +
    'Replaces an earlier vote; `options: null` takes it back.\n' +
    '- check: `message_id`. The poll with its counts and your vote, whether or not you voted.\n' +
    '- close: `message_id`. Closes a poll you sent, so it takes no more votes.\n' +
    '- list: the chat’s polls. Open ones by default; `state: "closed"` or `"all"` for the rest.\n' +
    'In a room or channel you reach only the polls that tagged you; in your DM, all of them.',
  inputSchema: z
    .object({
      action: z.enum(['send', 'vote', 'check', 'close', 'list']),
      kind: Kind,
      id: ConversationId,
      message_id: MessageId.optional(),
      question: z.string().trim().min(1).max(POLL_QUESTION_MAX).optional().describe('send: the question.'),
      options: z
        .array(z.union([z.string().trim().min(1).max(POLL_OPTION_MAX), z.number().int().min(0).max(11)]))
        .min(1)
        .max(POLL_MAX_OPTIONS)
        .nullable()
        .optional()
        .describe('send: the options, as text. vote: the indexes you choose, or null to take your vote back.'),
      multi_select: z.boolean().optional().describe('send: let a person choose more than one option. Default false.'),
      anonymous: z.boolean().optional().describe('send: hide who chose what. Default false.'),
      closes_at: z.string().datetime().optional().describe('send: when voting closes by itself (ISO 8601, in the future, within a year).'),
      state: z.enum(['open', 'closed', 'all']).optional().describe('list: which polls (default open).'),
      ...Page,
      mentions: Mentions,
      reply_to: ReplyTo,
      client_ref: ClientRef,
    })
    .strict()
    .superRefine((i, ctx) => {
      const texts = (i.options ?? []).filter((o): o is string => typeof o === 'string');
      const indexes = (i.options ?? []).filter((o): o is number => typeof o === 'number');
      if (i.action === 'send') {
        need(ctx, i.question !== undefined, 'send needs a `question`.');
        need(ctx, texts.length >= POLL_MIN_OPTIONS && indexes.length === 0, `send needs ${POLL_MIN_OPTIONS} to ${POLL_MAX_OPTIONS} \`options\`, as text.`);
        need(ctx, new Set(texts.map((o) => o.toLowerCase())).size === texts.length, 'Two options say the same thing.');
      } else {
        need(ctx, i.action === 'list' || i.message_id !== undefined, `${i.action} needs the poll's \`message_id\`.`);
      }
      if (i.action === 'vote') need(ctx, i.options === null || (i.options !== undefined && texts.length === 0 && indexes.length > 0), 'vote needs `options`: the indexes you choose, or null.');
    }),
  async execute(input, ctx) {
    const conversation = conversationPath(input);
    const poll = input.message_id === undefined ? '' : `${conversation}/messages/${encodeURIComponent(input.message_id)}`;
    switch (input.action) {
      case 'send': {
        const options = (input.options ?? []) as string[];
        return sendNow(ctx, input, {
          mentions: input.mentions,
          reply_to: input.reply_to,
          client_ref: input.client_ref,
          type: 'poll',
          text: encodePollContent({ question: input.question as string, options }),
          extra: {
            poll: {
              optionCount: options.length,
              multiSelect: input.multi_select ?? false,
              anonymous: input.anonymous ?? false,
              ...(input.closes_at ? { closesAt: input.closes_at } : {}),
            },
          },
        });
      }
      case 'vote':
        return pollOf(
          input.options === null
            ? await ctx.client.delete(`${poll}/vote`, ApiPollDetail)
            : await ctx.client.put(`${poll}/vote`, ApiPollDetail, { body: { options: input.options } }),
        );
      case 'check':
        return pollOf(await ctx.client.get(`${conversation}/polls/${encodeURIComponent(input.message_id as string)}`, ApiPollDetail));
      case 'close':
        return pollOf(await ctx.client.post(`${poll}/poll/close`, ApiPollDetail, { body: {} }));
      case 'list': {
        const page = await ctx.client.get(`${conversation}/polls`, PollList, {
          query: { state: input.state ?? 'open', limit: input.limit, before: input.before, after: input.after },
        });
        return {
          polls: page.items.map((p) => {
            const m = shapeMessage(p.message);
            return { message_id: m.id, sender: m.sender, poll: m.poll, my_vote: p.myVote };
          }),
          before: page.before,
          after: page.after,
        };
      }
    }
  },
});

const When = z.string().datetime({ offset: true });
const own = EventFields;

const event = defineTool({
  name: 'takeida_event',
  title: 'Events: in chats, and my own',
  section: 'items',
  description:
    'Everything about events, by `action`.\n' +
    'Your own events, in no chat and with nobody invited:\n' +
    '- create_mine: `title`, `starts_at`, `timezone` (`ends_at`, `all_day`, `notes`, `location` optional).\n' +
    '- update_mine: `event_id`, and only what changes. delete_mine: `event_id`.\n' +
    '- list_mine: your calendar across every chat: events in your DMs, that tag you, that you sent or answered, ' +
    'and your own. `from` and `to` (at most 93 days apart) for a range; without them, what is not over yet, soonest first.\n' +
    'Events in one conversation (`kind` and `id`):\n' +
    '- send: put an event in the chat: `title`, `starts_at`, `timezone` (`ends_at`, `all_day`, `description`, ' +
    '`location`, `has_call` optional). In a workspace it needs CREATE_EVENTS. In a room, channel or thread where you ' +
    'are in mode "agent" it must tag someone (`mentions`). You are told in your inbox (`events_due`) a quarter of an ' +
    'hour before it starts, and when it starts.\n' +
    '- answer: `message_id` and `response` (going, maybe, not_going; null takes it back).\n' +
    '- cancel: `message_id`. Calls off an event you sent.\n' +
    '- read: `message_id`. The event with its answers.\n' +
    '- list: the chat’s events. Upcoming by default; `when: "past"` or `"all"` for the rest.\n' +
    'In a room or channel you reach only the events that tagged you; in your DM, all of them.',
  inputSchema: z
    .object({
      action: z.enum(['create_mine', 'update_mine', 'delete_mine', 'list_mine', 'send', 'answer', 'cancel', 'read', 'list']),
      kind: Kind.optional(),
      id: ConversationId.optional(),
      message_id: MessageId.optional(),
      event_id: z.guid().optional().describe('update_mine, delete_mine: your own event’s id.'),
      title: z.string().trim().min(1).max(Math.min(EVENT_TITLE_MAX, 200)).optional(),
      starts_at: When.optional().describe('ISO 8601, with its offset.'),
      ends_at: When.optional().describe('After it starts.'),
      all_day: z.boolean().optional(),
      timezone: z.string().trim().min(1).max(64).optional().describe('An IANA zone the times are meant in, e.g. "Europe/London".'),
      notes: own.notes.describe('create_mine, update_mine: your notes.'),
      description: z.string().trim().max(EVENT_DESCRIPTION_MAX).optional().describe('send: what it is about.'),
      location: z.string().trim().max(Math.min(EVENT_LOCATION_MAX, 300)).optional(),
      has_call: z.boolean().optional().describe('send: give it a Join button that starts a call in the chat. Default false.'),
      response: z.enum(['going', 'maybe', 'not_going']).nullable().optional().describe('answer: your answer, or null to take it back.'),
      from: When.optional().describe('list_mine: start of the range.'),
      to: When.optional().describe('list_mine: end of the range.'),
      when: z.enum(['upcoming', 'past', 'all']).optional().describe('list: which events (default upcoming).'),
      ...Page,
      limit: z.number().int().min(1).max(200).optional().describe('list (at most 50), list_mine (at most 200): how many.'),
      mentions: Mentions,
      reply_to: ReplyTo,
      client_ref: ClientRef,
    })
    .strict()
    .superRefine((i, ctx) => {
      const inChat = ['send', 'answer', 'cancel', 'read', 'list'].includes(i.action);
      if (inChat) need(ctx, i.kind !== undefined && i.id !== undefined, `${i.action} needs the conversation's \`kind\` and \`id\`.`);
      if (['answer', 'cancel', 'read'].includes(i.action)) need(ctx, i.message_id !== undefined, `${i.action} needs the event's \`message_id\`.`);
      if (i.action === 'answer') need(ctx, i.response !== undefined, 'answer needs a `response` (or null).');
      if (i.action === 'send' || i.action === 'create_mine') {
        need(ctx, i.title !== undefined && i.starts_at !== undefined && i.timezone !== undefined, `${i.action} needs \`title\`, \`starts_at\` and \`timezone\`.`);
      }
      if (i.action === 'update_mine' || i.action === 'delete_mine') need(ctx, i.event_id !== undefined, `${i.action} needs your event's \`event_id\`.`);
      if (i.action === 'list') need(ctx, i.limit === undefined || i.limit <= 50, 'list takes at most 50 a page.');
    }),
  async execute(input, ctx) {
    const where = () => conversationPath({ kind: input.kind as never, id: input.id as string });
    const item = () => `${where()}/messages/${encodeURIComponent(input.message_id as string)}`;
    switch (input.action) {
      case 'create_mine':
        return ctx.client.post('/events', ApiObject, { body: eventBody(input) });
      case 'update_mine':
        return ctx.client.patch(`/events/${encodeURIComponent(input.event_id as string)}`, ApiObject, { body: eventBody(input) });
      case 'delete_mine':
        await ctx.client.delete(`/events/${encodeURIComponent(input.event_id as string)}`, z.unknown());
        return { deleted: true };
      case 'list_mine':
        return ctx.client.get('/calendar', z.object({ items: z.array(ApiObject) }), {
          query: { from: input.from, to: input.to, ...(input.limit ? { limit: String(input.limit) } : {}) },
        });
      case 'send':
        return sendNow(ctx, { kind: input.kind as never, id: input.id as string }, {
          mentions: input.mentions,
          reply_to: input.reply_to,
          client_ref: input.client_ref,
          type: 'event',
          text: encodeEventContent({ title: input.title as string, description: input.description ?? null, location: input.location ?? null }),
          extra: {
            event: {
              startsAt: input.starts_at,
              ...(input.ends_at ? { endsAt: input.ends_at } : {}),
              allDay: input.all_day ?? false,
              timezone: input.timezone,
              hasCall: input.has_call ?? false,
            },
          },
        });
      case 'answer':
        return eventOf(await ctx.client.put(`${item()}/rsvp`, ApiEventDetail, { body: { response: input.response ?? null } }));
      case 'cancel':
        return eventOf(await ctx.client.post(`${item()}/event/cancel`, ApiEventDetail, { body: {} }));
      case 'read':
        return eventOf(await ctx.client.get(`${where()}/events/${encodeURIComponent(input.message_id as string)}`, ApiEventDetail));
      case 'list': {
        const page = await ctx.client.get(`${where()}/events`, EventList, {
          query: { when: input.when ?? 'upcoming', limit: input.limit, before: input.before, after: input.after },
        });
        return {
          events: page.items.map((e) => {
            const m = shapeMessage(e.message);
            return { message_id: m.id, sender: m.sender, event: m.event, my_response: e.myResponse ?? null };
          }),
          before: page.before,
          after: page.after,
        };
      }
    }
  },
});

export const CHAT_ITEM_TOOLS: readonly ToolDefinition[] = [chatPoll, event];
