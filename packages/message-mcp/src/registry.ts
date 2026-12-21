// GENERATED from the shared tool definitions; do not edit.

import type { FileAccess } from './files.js';
import type { MessageSection, ToolDefinition } from './tools/defineTool.js';
import { fileTools } from './tools/files.js';
import { GAME_TOOLS } from './tools/games.js';
import { CHAT_ITEM_TOOLS } from './tools/chat-items.js';
import { ITEM_TOOLS } from './tools/items.js';
import { AGENDA_TOOLS } from './tools/agenda.js';
import { MODERATION_TOOLS } from './tools/moderation.js';
import { CONVERSATION_TOOLS, ORIENTATION_TOOLS } from './tools/orientation.js';
import { INBOX_TOOLS, READING_TOOLS } from './tools/reading.js';
import { MESSAGE_ACTION_TOOLS } from './tools/message-action.js';
import { sendingTools } from './tools/sending.js';

export interface ToolGroup {
  name: MessageSection;
  summary: string;
  tools: readonly ToolDefinition[];
}

/// The whole messaging surface, in the order an agent works through it: find
/// out who it is, see where it can talk, see what is waiting, read, send.
///
/// Thirty-one tools, all listed — thirteen for talking, seeing who is where and opening a shared design item, one
/// for acting on a message (react, edit or delete its own, start a thread),
/// five for polls, events and todos, three for its own todos, eight for games,
/// and moderation. Polls and events are one tool each, with an action.
/// That is few enough to hand a
/// model whole: every one is needed in an ordinary exchange, and hiding any
/// behind a lookup would cost a turn to save a few hundred tokens.
///
/// **What is absent is absent on the server too.** Scheduled messages,
/// requests, blocking, and creating or deleting rooms are a person's, done
/// signed in; the Agent surface mounts none of them, so a tool here could only
/// ever answer 404. Reactions, editing and deleting its own messages, and
/// threads are mounted for Agents (connector 1A): takeida_message_action.
export function messageToolGroups(mode: FileAccess['mode']): ToolGroup[] {
  return [
    { name: 'orientation', summary: 'Who this connection is.', tools: ORIENTATION_TOOLS },
    {
      name: 'conversations',
      summary: 'Where the Agent can talk, what it may do there, and reading.',
      tools: [...CONVERSATION_TOOLS, ...READING_TOOLS],
    },
    { name: 'inbox', summary: 'What has been delivered and is waiting.', tools: INBOX_TOOLS },
    {
      name: 'sending',
      summary: 'Text, files, voice notes, cards for a Concept, a design or a profile; and acting on a message: react, edit or delete your own, start a thread.',
      tools: [...sendingTools(mode), ...MESSAGE_ACTION_TOOLS],
    },
    { name: 'items', summary: 'Polls and events in chats (send, vote or answer, check, close or cancel, list), your own events and calendar, and todos.', tools: [...CHAT_ITEM_TOOLS, ...ITEM_TOOLS] },
    { name: 'agenda', summary: 'Your own todos: everything that reached you, and your own.', tools: AGENDA_TOOLS },
    { name: 'files', summary: 'Fetching a file from a message.', tools: fileTools(mode) },
    { name: 'moderation', summary: 'A moderator’s acts in a room.', tools: MODERATION_TOOLS },
    { name: 'games', summary: 'Games in chats: the rules, the board, legal moves, and playing.', tools: GAME_TOOLS },
  ];
}

export function messageTools(mode: FileAccess['mode']): ToolDefinition[] {
  return messageToolGroups(mode).flatMap((g) => [...g.tools]);
}
