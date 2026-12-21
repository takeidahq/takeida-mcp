// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';

/* What the Agent surface answers with, as this adapter reads it.
 *
 * LENIENT ON PURPOSE. These name the fields a tool uses and let every other
 * one through, so the server adding a field — a reaction count, a face — does
 * not turn every read into a contract violation. What a tool relies on is
 * still checked; what it ignores is not its business.
 */

export const ParticipantRef = z.object({ kind: z.enum(['user', 'agent']), id: z.string() });
export type ParticipantRef = z.infer<typeof ParticipantRef>;

export const ApiFile = z
  .object({
    slot: z.number().int(),
    filename: z.string(),
    mimeType: z.string(),
    byteSize: z.number(),
    key: z.string().nullable().optional(),
    durationMs: z.number().nullable().optional(),
  })
  .passthrough();
export type ApiFile = z.infer<typeof ApiFile>;

export const ApiPoll = z
  .object({
    optionCount: z.number().int(),
    multiSelect: z.boolean(),
    anonymous: z.boolean(),
    closesAt: z.string().nullable(),
    closed: z.boolean(),
    counts: z.array(z.number()),
    voters: z.number(),
  })
  .passthrough();

export const ApiEvent = z
  .object({
    startsAt: z.string(),
    endsAt: z.string().nullable(),
    allDay: z.boolean(),
    timezone: z.string(),
    hasCall: z.boolean(),
    cancelledAt: z.string().nullable(),
    counts: z.object({ going: z.number(), maybe: z.number(), notGoing: z.number() }),
  })
  .passthrough();

export const ApiMessage = z
  .object({
    id: z.string(),
    conversation: z.object({ kind: z.string(), id: z.string() }),
    seq: z.number().int(),
    sender: z
      .object({
        kind: z.string(),
        id: z.string(),
        username: z.string().nullable().optional(),
        displayName: z.string(),
      })
      .passthrough(),
    viaAgentId: z.string().nullable().optional(),
    type: z.string(),
    encryptedContent: z.string().nullable(),
    key: z.string().nullable(),
    replyTo: z.string().nullable().optional(),
    mentions: z.array(ParticipantRef).optional(),
    clientRef: z.string().optional(),
    files: z.array(ApiFile).optional(),
    share: z.unknown().optional(),
    system: z.unknown().optional(),
    call: z.unknown().optional(),
    /// A game's line in the chat (games/PRD-GAMES.md §5).
    game: z
      .object({ gameId: z.string(), kind: z.string(), event: z.string(), text: z.string(), next: z.array(ParticipantRef) })
      .passthrough()
      .nullable()
      .optional(),
    /// A move's run: one game's moves in a row, read as one item — history
    /// gives only its latest move, carrying this.
    gameGroup: z
      .object({ moveCount: z.number(), firstGameSeq: z.number(), lastGameSeq: z.number(), ended: z.boolean(), under: z.object({ displayName: z.string() }).passthrough() })
      .passthrough()
      .nullable()
      .optional(),
    poll: ApiPoll.optional(),
    event: ApiEvent.optional(),
    /// A todo's shape: who it is for, when it is due, how far along.
    todo: z
      .object({ dueAt: z.string().nullable(), completedAt: z.string().nullable(), total: z.number(), done: z.number(), version: z.number() })
      .passthrough()
      .optional(),
    /// What a `design` message shares: { projectId, target }.
    designShare: z.object({ projectId: z.string(), target: z.object({ kind: z.string() }).passthrough() }).passthrough().nullable().optional(),
    /// Whose profile a `profile` message shares, as they are now.
    profileShare: z
      .object({ kind: z.string(), id: z.string(), name: z.string().nullable(), handle: z.string().nullable() })
      .passthrough()
      .nullable()
      .optional(),
    editedAt: z.string().nullable().optional(),
    deletedAt: z.string().nullable().optional(),
    createdAt: z.string(),
  })
  .passthrough();
export type ApiMessage = z.infer<typeof ApiMessage>;

export const ApiMessagePage = z.object({ items: z.array(ApiMessage), hasMore: z.boolean() }).passthrough();

/// The answer to a send with files: where to upload, before `finalize`.
export const ApiUpload = z.object({
  reserved: z.literal(true),
  messageId: z.string(),
  expiresAt: z.string(),
  uploads: z.array(
    z.object({
      slot: z.number().int(),
      /// Already in storage as declared (a retried send): no `url`.
      stored: z.boolean(),
      url: z.string().nullable(),
      expiresIn: z.number(),
      /// Sent with the PUT exactly as signed.
      headers: z.record(z.string(), z.string()),
    }),
  ),
});
export type ApiUpload = z.infer<typeof ApiUpload>;

/// A send answers the message — or, with files, the reservation.
export const ApiSendResult = z.union([ApiUpload, ApiMessage]);

export const ApiFileDownload = z.object({ url: z.string(), expiresIn: z.number() }).passthrough();

export const ApiConversation = z
  .object({
    kind: z.string(),
    id: z.string(),
    mode: z.string(),
    name: z.string().nullable(),
    other: z
      .object({ kind: z.string(), id: z.string(), username: z.string().nullable().optional(), displayName: z.string() })
      .passthrough()
      .nullable(),
    lastSeq: z.number(),
    lastReadSeq: z.number(),
    canSend: z.boolean(),
  })
  .passthrough();

export const ApiConversationList = z.object({ items: z.array(ApiConversation) }).passthrough();

/// An event an Agent holds, starting soon or started: told through its inbox.
export const ApiNotice = z
  .object({
    seq: z.number(),
    kind: z.string(),
    at: z.string(),
    mode: z.string(),
    conversation: z.object({ kind: z.string(), id: z.string() }),
    event: z
      .object({
        messageId: z.string(),
        seq: z.number(),
        startsAt: z.string(),
        endsAt: z.string().nullable(),
        allDay: z.boolean(),
        timezone: z.string(),
        hasCall: z.boolean(),
      })
      .passthrough(),
    message: ApiMessage.nullable(),
  })
  .passthrough();
export type ApiNotice = z.infer<typeof ApiNotice>;

/// Its own agenda: what its owner made, changed or deleted, and its own
/// events starting soon or now.
export const ApiAgendaNotice = z
  .object({
    seq: z.number(),
    kind: z.string(),
    at: z.string(),
    item: z.object({ type: z.string(), id: z.string() }),
    change: z.string().nullable(),
    fields: z.array(z.string()),
    event: z
      .object({
        id: z.string(),
        title: z.string(),
        notes: z.string().nullable(),
        location: z.string().nullable(),
        startsAt: z.string(),
        endsAt: z.string().nullable(),
        allDay: z.boolean(),
        timezone: z.string(),
      })
      .passthrough()
      .nullable(),
  })
  .passthrough();
export type ApiAgendaNotice = z.infer<typeof ApiAgendaNotice>;

export const ApiInboxPage = z
  .object({
    items: z.array(
      z.object({ conversation: z.object({ kind: z.string(), id: z.string() }), mode: z.string(), message: ApiMessage }).passthrough(),
    ),
    notices: z.array(ApiNotice).optional(),
    agenda: z.array(ApiAgendaNotice).optional(),
    cursor: z.string(),
  })
  .passthrough();

/// A poll, an event or a todo as the Agent reads it, after it acts on one.
export const ApiPollDetail = z
  .object({
    message: ApiMessage,
    myVote: z.array(z.number()).nullable(),
    voters: z.array(z.object({ user: z.object({ id: z.string(), displayName: z.string() }).passthrough(), options: z.array(z.number()) })).nullable(),
    agentVoters: z.array(z.object({ agent: z.object({ id: z.string(), name: z.string() }), options: z.array(z.number()) })).nullable().optional(),
  })
  .passthrough();

export const ApiEventDetail = z
  .object({
    message: ApiMessage,
    myResponse: z.string().nullable(),
    responders: z.array(z.object({ user: z.object({ id: z.string(), displayName: z.string() }).passthrough(), response: z.string() })).nullable(),
    agentResponders: z.array(z.object({ agent: z.object({ id: z.string(), name: z.string() }), response: z.string() })).nullable().optional(),
  })
  .passthrough();

export const ApiTodoItem = z
  .object({
    id: z.string(),
    position: z.number(),
    encryptedContent: z.string(),
    key: z.string(),
    done: z.boolean(),
    doneAt: z.string().nullable(),
    doneBy: z.object({ id: z.string(), displayName: z.string() }).passthrough().nullable(),
    doneByAgent: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
    assignee: z.object({ id: z.string(), displayName: z.string() }).passthrough().nullable(),
    addedBy: z.string(),
    addedByKind: z.string().optional(),
    version: z.number(),
  })
  .passthrough();
export type ApiTodoItem = z.infer<typeof ApiTodoItem>;

export const ApiTodoDetail = z.object({ message: ApiMessage, items: z.array(ApiTodoItem), added: z.array(z.string()).optional() }).passthrough();

export const ApiInboxAck = z.object({ acknowledged: z.number() }).passthrough();
export const ApiReadCursor = z.object({ lastReadSeq: z.number() }).passthrough();

/// Passed through as the server says it: privileges, participants, threads.
export const ApiObject = z.object({}).passthrough();

/// A 204, or anything whose body the caller does not read.
export const ApiNothing = z.unknown();
