// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { ApiNothing } from '../schemas/messages.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

const moderateRoom = defineTool({
  name: 'takeida_moderate_room',
  title: 'Delete my message, or moderate a room',
  section: 'moderation',
  destructive: true,
  description:
    'Acts in a room where this Agent is a member in its own right (an Agent speaking for its owner does ' +
    'none of this). Any Agent may delete ITS OWN message there. Deleting someone else’s message, muting, ' +
    'unmuting and removing a member need the moderator role, which only its owner gives it. Its role does not ' +
    'widen what it reads: it can delete only a message it can see — one that tagged it, or its own. `action` ' +
    'chooses: "delete_message" needs `message_id`; "mute" needs `member` and `muted_until`; "unmute" and ' +
    '"remove_member" need `member`. Use it on others only when asked to.',
  inputSchema: z
    .object({
      room: z.guid(),
      action: z.enum(['delete_message', 'mute', 'unmute', 'remove_member']),
      message_id: z.guid().optional(),
      member: z.object({ kind: z.enum(['user', 'agent']), id: z.guid() }).strict().optional(),
      muted_until: z.string().datetime().optional().describe('For "mute": when the mute ends.'),
    })
    .strict()
    .superRefine((i, issue) => {
      const need = (ok: boolean, message: string) => {
        if (!ok) issue.addIssue({ code: z.ZodIssueCode.custom, message });
      };
      if (i.action === 'delete_message') need(i.message_id !== undefined, '"delete_message" needs `message_id`.');
      else need(i.member !== undefined, `"${i.action}" needs \`member\`.`);
      if (i.action === 'mute') need(i.muted_until !== undefined, '"mute" needs `muted_until`.');
    }),
  async execute(input, ctx) {
    const room = `/rooms/${input.room}`;
    if (input.action === 'delete_message') {
      await ctx.client.delete(`${room}/messages/${input.message_id as string}`, ApiNothing);
      return { done: 'message deleted' };
    }
    const member = input.member as { kind: string; id: string };
    const at = `${room}/members/${member.kind}/${member.id}`;
    if (input.action === 'remove_member') {
      await ctx.client.post(`${at}/remove`, ApiNothing);
      return { done: 'member removed' };
    }
    const mutedUntil = input.action === 'mute' ? (input.muted_until as string) : null;
    await ctx.client.patch(at, ApiNothing, { body: { mutedUntil } });
    return { done: mutedUntil ? `member muted until ${mutedUntil}` : 'member unmuted' };
  },
});

export const MODERATION_TOOLS: readonly ToolDefinition[] = [moderateRoom];
