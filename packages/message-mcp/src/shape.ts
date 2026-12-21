// GENERATED from the shared tool definitions; do not edit.

import { parseEventContent, parsePollContent } from './content.js';
import { openMessage, SEAL_OVERHEAD } from './crypto.js';
import type { ApiAgendaNotice, ApiMessage, ApiNotice } from './schemas/messages.js';

/// An event the Agent holds, starting soon or started, as it reads it: when,
/// where, and what it is — its title and the rest opened from its message.
export interface ShapedNotice {
  notice_seq: number;
  kind: string;
  mode: string;
  conversation: { kind: string; id: string };
  message_id: string;
  title: string | null;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  timezone: string;
  has_call: boolean;
}

export function shapeNotice(n: ApiNotice): ShapedNotice {
  const words = n.message ? parseEventContent(openMessage(n.message.encryptedContent, n.message.key)) : null;
  return {
    notice_seq: n.seq,
    kind: n.kind,
    mode: n.mode,
    conversation: n.conversation,
    message_id: n.event.messageId,
    title: words?.title ?? null,
    description: words?.description ?? null,
    location: words?.location ?? null,
    starts_at: n.event.startsAt,
    ends_at: n.event.endsAt,
    all_day: n.event.allDay,
    timezone: n.event.timezone,
    has_call: n.event.hasCall,
  };
}

/// A change to the Agent's own agenda, or one of its own events starting:
/// which item, and what was done to it. An event comes with its times; a
/// todo's title is sealed, so it is read by its id (takeida_my_todos).
export interface ShapedAgendaNotice {
  notice_seq: number;
  kind: string;
  item_type: string;
  item_id: string;
  change: string | null;
  fields: string[];
  event: { title: string; notes: string | null; location: string | null; starts_at: string; ends_at: string | null; all_day: boolean; timezone: string } | null;
}

export function shapeAgendaNotice(n: ApiAgendaNotice): ShapedAgendaNotice {
  const e = n.event;
  return {
    notice_seq: n.seq,
    kind: n.kind,
    item_type: n.item.type,
    item_id: n.item.id,
    change: n.change,
    fields: n.fields,
    event: e
      ? { title: e.title, notes: e.notes, location: e.location, starts_at: e.startsAt, ends_at: e.endsAt, all_day: e.allDay, timezone: e.timezone }
      : null,
  };
}

/* A message as an agent reads it: opened, and said plainly.
 *
 * The API hands back ciphertext and the key beside it; nothing an agent can
 * use. This opens it and lays out what each kind of message IS — a poll's
 * question and options with their counts, an event's title and times, a
 * file's name and size — in one flat shape with snake_case names, and never
 * includes a key: an agent has no use for one, and a transcript is the last
 * place one should be written.
 */

export interface ShapedMessage {
  id: string;
  seq: number;
  conversation: { kind: string; id: string };
  sent_at: string;
  sender: { kind: string; id: string; username: string | null; name: string };
  /// Set when an Agent sent it on its owner's behalf (a lent room).
  via_agent_id: string | null;
  type: string;
  /// The message's words. Null for a tombstone, a call, or files with no caption.
  text: string | null;
  reply_to: string | null;
  mentions: { kind: string; id: string }[];
  edited: boolean;
  deleted: boolean;
  files?: { slot: number; filename: string; mime_type: string; size_bytes: number; duration_ms?: number; about?: string }[];
  poll?: Record<string, unknown>;
  event?: Record<string, unknown>;
  shared?: unknown;
  /// Something in a design project a `design` message points at.
  design?: unknown;
  /// Whose profile a `profile` message shares.
  profile?: { kind: string; id: string; name: string | null; handle: string | null };
  /// A todo's shape; its items are read with takeida_read_todo.
  todo?: { due_at: string | null; completed: boolean; done: number; total: number; version: number };
  system?: unknown;
  call?: unknown;
  /// A game's line: which game, what happened, and who is called next.
  game?: {
    game_id: string;
    kind: string;
    event: string;
    next: { kind: string; id: string }[];
    /// Present when the line is a run of moves read as one.
    moves_in_run?: number;
    run_game_seqs?: [number, number];
  };
}

export function shapeMessage(m: ApiMessage): ShapedMessage {
  const opened = openMessage(m.encryptedContent, m.key);
  const out: ShapedMessage = {
    id: m.id,
    seq: m.seq,
    conversation: m.conversation,
    sent_at: m.createdAt,
    sender: { kind: m.sender.kind, id: m.sender.id, username: m.sender.username ?? null, name: m.sender.displayName },
    via_agent_id: m.viaAgentId ?? null,
    type: m.type,
    text: opened,
    reply_to: m.replyTo ?? null,
    mentions: m.mentions ?? [],
    edited: Boolean(m.editedAt),
    deleted: Boolean(m.deletedAt),
  };

  if (m.files && m.files.length > 0) {
    out.files = m.files.map((f) => ({
      slot: f.slot,
      filename: f.filename,
      mime_type: f.mimeType,
      // What the sender's file weighed, not what storage holds.
      size_bytes: Math.max(0, f.byteSize - SEAL_OVERHEAD),
      ...(typeof f.durationMs === 'number' ? { duration_ms: f.durationMs } : {}),
      // A 3D model is named as one, and nothing more: its picture is a person's.
      ...(f.mimeType === 'model/gltf-binary' ? { about: `3D model: ${f.filename}` } : {}),
    }));
  }

  if (m.poll) {
    const words = parsePollContent(opened, m.poll.optionCount);
    out.text = null;
    out.poll = {
      question: words?.question ?? null,
      options: (words?.options ?? []).map((label, index) => ({ index, text: label, votes: m.poll?.counts[index] ?? 0 })),
      multi_select: m.poll.multiSelect,
      anonymous: m.poll.anonymous,
      closed: m.poll.closed,
      closes_at: m.poll.closesAt,
      voters: m.poll.voters,
    };
  }

  if (m.event) {
    const words = parseEventContent(opened);
    out.text = null;
    out.event = {
      title: words?.title ?? null,
      description: words?.description ?? null,
      location: words?.location ?? null,
      starts_at: m.event.startsAt,
      ends_at: m.event.endsAt,
      all_day: m.event.allDay,
      timezone: m.event.timezone,
      has_call: m.event.hasCall,
      cancelled: m.event.cancelledAt !== null,
      responses: { going: m.event.counts.going, maybe: m.event.counts.maybe, not_going: m.event.counts.notGoing },
    };
  }

  if (m.share !== undefined && m.share !== null) out.shared = m.share;
  if (m.designShare) out.design = m.designShare;
  if (m.profileShare) {
    out.profile = { kind: m.profileShare.kind, id: m.profileShare.id, name: m.profileShare.name, handle: m.profileShare.handle };
  }
  if (m.todo) {
    out.todo = { due_at: m.todo.dueAt, completed: m.todo.completedAt !== null, done: m.todo.done, total: m.todo.total, version: m.todo.version };
  }
  if (m.system !== undefined && m.system !== null) out.system = m.system;
  if (m.call !== undefined && m.call !== null) out.call = m.call;
  if (m.game) {
    out.text = m.game.text;
    out.game = {
      game_id: m.game.gameId,
      kind: m.game.kind,
      event: m.game.event,
      next: m.game.next,
      // A run of moves read as one: how many, and where they are in the
      // game's own log (takeida_game_state's recent_moves, or the log itself).
      ...(m.gameGroup
        ? { moves_in_run: m.gameGroup.moveCount, run_game_seqs: [m.gameGroup.firstGameSeq, m.gameGroup.lastGameSeq] as [number, number] }
        : {}),
    };
  }
  return out;
}
