// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import type { FileAccess } from '../files.js';
import { ClientRef, Mentions, ReplyTo, sendNow, sendWithFiles, Where } from './common.js';
import { defineTool, type ToolDefinition } from './defineTool.js';

/* Sending. One tool per thing a person can send, because each has its own
 * shape and its own rules — and a single "send" taking every field at once is
 * how an agent ends up posting a poll with a file attached.
 *
 * How a FILE is named depends on where this runs: a path on a laptop, the
 * bytes themselves on the remote connector, which has no disk. So these tools
 * are built for one or the other, and each description says only what is true
 * here. */

function attachmentSchema(mode: FileAccess['mode']) {
  return mode === 'path'
    ? z
        .object({
          path: z.string().min(1).describe('The file to attach: a path inside the files folder (TAKEIDA_FILES_ROOT), relative to it or absolute.'),
          filename: z.string().min(1).max(255).optional().describe('The name readers see. Defaults to the file’s own name.'),
          mime_type: z.string().min(1).max(255).optional().describe('Its media type. Defaults from the extension.'),
        })
        .strict()
    : z
        .object({
          filename: z.string().min(1).max(255).describe('The name readers see, with its extension.'),
          content_base64: z.string().min(1).describe('The file’s bytes, base64-encoded.'),
          mime_type: z.string().min(1).max(255).optional().describe('Its media type. Defaults from the extension.'),
        })
        .strict();
}

const how = (mode: FileAccess['mode']): string =>
  mode === 'path'
    ? 'Name each file by its `path` inside the files folder; this adapter reads, encrypts and uploads it.'
    : 'Give each file as `filename` and `content_base64`; the connector encrypts and uploads it.';

export function sendingTools(mode: FileAccess['mode']): ToolDefinition[] {
  const Attachment = attachmentSchema(mode);

  const sendMessage = defineTool({
    name: 'takeida_send_message',
    title: 'Send a message',
    section: 'sending',
    description:
      'Send text, files, or both to a conversation: text alone, up to ten files with a caption, or files ' +
      `alone. ${how(mode)} Everything is encrypted before it leaves; the server never sees it. In a room, a ` +
      'channel or a thread where you are in mode "agent" the message MUST carry `mentions` naming at least ' +
      'one participant from takeida_get_privileges. For a voice note, something from a Concept, a poll (takeida_chat_poll) or ' +
      'an event (takeida_event) use the tool made for it. Returns the message as sent.',
    inputSchema: z
      .object({
        ...Where,
        text: z.string().min(1).max(12_000).optional().describe('The message’s words. Optional when files are attached.'),
        files: z.array(Attachment).min(1).max(10).optional().describe('Up to ten files.'),
        mentions: Mentions,
        reply_to: ReplyTo,
        client_ref: ClientRef,
      })
      .strict()
      .refine((i) => i.text !== undefined || i.files !== undefined, { message: 'A message needs text, files, or both.' }),
    async execute(input, ctx) {
      if (!input.files) return sendNow(ctx, input, { ...input, type: 'text' });
      const files = await Promise.all(input.files.map((f) => ctx.files.read(f)));
      return sendWithFiles(ctx, input, { ...input, type: 'file', files });
    },
  });

  const sendVoiceNote = defineTool({
    name: 'takeida_send_voice_note',
    title: 'Send a voice note',
    section: 'sending',
    description:
      `Send one audio recording as a voice note — something said, not a file with a name. ${how(mode)} ` +
      'Say how long it is in `duration_ms` (at most an hour; the file at most 50 MB). No waveform is asked ' +
      'for or sent: readers see its length. The same tagging rule as any message applies.',
    inputSchema: z
      .object({
        ...Where,
        file: Attachment.describe('The recording: one audio file (ogg, mp3, m4a, wav, webm…).'),
        duration_ms: z
          .number()
          .int()
          .min(1)
          .max(60 * 60 * 1000)
          .describe('How long the recording is, in milliseconds.'),
        mentions: Mentions,
        reply_to: ReplyTo,
        client_ref: ClientRef,
      })
      .strict(),
    async execute(input, ctx) {
      const file = await ctx.files.read(input.file);
      return sendWithFiles(ctx, input, {
        mentions: input.mentions,
        reply_to: input.reply_to,
        client_ref: input.client_ref,
        type: 'voice',
        files: [file],
        // An Agent's voice note says its length and carries no waveform.
        declare: () => ({ durationMs: input.duration_ms }),
      });
    },
  });

  return [sendMessage, sendVoiceNote, share, shareConcept];
}

/// A Concept card's target, from the flat fields both share tools take.
function conceptTarget(i: { what?: string | undefined; draft?: string | undefined; document_id?: string | undefined; proposal_number?: number | undefined }) {
  return i.what === 'draft'
    ? { kind: 'draft', name: i.draft }
    : i.what === 'document'
      ? { kind: 'document', documentId: i.document_id, ...(i.draft ? { draft: i.draft } : {}) }
      : i.what === 'proposal'
        ? { kind: 'proposal', number: i.proposal_number }
        : i.what === 'map'
          ? { kind: 'map', ...(i.draft ? { draft: i.draft } : {}) }
          : { kind: 'concept' };
}

const ConceptWhat = z.enum(['concept', 'draft', 'document', 'proposal', 'map']);
const DesignWhat = z.enum(['project', 'file', 'page', 'frame', 'draft', 'flow', 'comment', 'part', 'sheet', 'net', 'selection', 'library_part', 'board', 'section', 'item']);
const ON_A_LINE = new Set(['page', 'frame', 'part', 'sheet', 'net', 'selection', 'board', 'section', 'item']);

const share = defineTool({
  name: 'takeida_share',
  title: 'Share a Concept, a design or a profile',
  section: 'sending',
  description:
    'Send a card pointing at something, with an optional `comment` (encrypted). `from` says what kind:\n' +
    '- "concept": `concept` (its identifier) and `what` — concept, draft (`draft`), document ' +
    '(`document_id`, and `draft` if not on the trunk), proposal (`proposal_number`) or map (optional `draft`).\n' +
    '- "design": `project_id` and `what` — project, file (`file_id`), page (`file_id`, `page_id`), frame ' +
    '(`file_id`, `node_id`), draft (`file_id`, `draft`), flow (`file_id`, `flow_id`: opens Present there) or ' +
    'comment (`file_id`, `thread_id`). In a Circuit: part (`file_id`, `node_id`: a placed symbol), sheet ' +
    '(`file_id`, `sheet_id`), net (`file_id`, `circuit_id`, `net_name`) or selection (`file_id`, `circuit_id`, ' +
    '`node_ids`, at most 200). On a board: board (`file_id`, `board_id`), section (`file_id`, `section_id`) or ' +
    'item, a sticky or a card (`file_id`, `node_id`). Any of these on a draft takes the draft’s `line_id` too ' +
    '(its id from design_open_file); without it, it is main’s, and a layer only the draft has is not found. A ' +
    'part from the parts library is library_part (`part_id`, `version_id`, a published version) and takes no ' +
    '`project_id`.\n' +
    '- "profile": `profile_kind` (user or agent) and `profile_id`.\n' +
    'Each reader sees a preview only of what THEY may open — sharing grants nobody access — and you must be ' +
    'able to open it yourself. In a room, a channel or a thread where you are in mode "agent", tag who it is ' +
    'for in `mentions` (takeida_get_privileges); in a DM no tag is needed.',
  inputSchema: z
    .object({
      ...Where,
      from: z.enum(['concept', 'design', 'profile']),
      what: z.string().optional().describe('For a concept or a design: which thing in it (see the description).'),
      concept: z.string().min(1).max(64).optional(),
      draft: z.string().min(1).max(200).optional(),
      document_id: z.guid().optional(),
      proposal_number: z.number().int().positive().optional(),
      project_id: z.guid().optional(),
      file_id: z.guid().optional(),
      page_id: z.string().min(1).max(100).optional(),
      node_id: z.string().min(1).max(100).optional(),
      line_id: z.guid().optional().describe('A design page, frame or circuit item of a draft: the draft’s line id. Main when absent.'),
      sheet_id: z.string().min(1).max(100).optional(),
      board_id: z.string().min(1).max(100).optional(),
      section_id: z.string().min(1).max(100).optional(),
      circuit_id: z.string().min(1).max(100).optional(),
      net_name: z.string().min(1).max(256).optional(),
      node_ids: z.array(z.string().min(1).max(100)).min(1).max(200).optional(),
      part_id: z.guid().optional(),
      version_id: z.guid().optional(),
      flow_id: z.string().min(1).max(100).optional(),
      thread_id: z.guid().optional(),
      profile_kind: z.enum(['user', 'agent']).optional(),
      profile_id: z.guid().optional(),
      comment: z.string().trim().min(1).max(12_000).optional(),
      mentions: Mentions,
      reply_to: ReplyTo,
      client_ref: ClientRef,
    })
    .strict()
    .superRefine((i, issue) => {
      const need = (ok: boolean, message: string) => {
        if (!ok) issue.addIssue({ code: z.ZodIssueCode.custom, message });
      };
      if (i.from === 'concept') {
        need(i.concept !== undefined, 'Sharing from a Concept needs `concept`.');
        const what = ConceptWhat.safeParse(i.what ?? 'concept');
        need(what.success, '`what` for a Concept is concept, draft, document, proposal or map.');
        if (i.what === 'draft') need(i.draft !== undefined, 'Sharing a draft needs `draft`.');
        if (i.what === 'document') need(i.document_id !== undefined, 'Sharing a document needs `document_id`.');
        if (i.what === 'proposal') need(i.proposal_number !== undefined, 'Sharing a proposal needs `proposal_number`.');
      } else if (i.from === 'design') {
        const what = DesignWhat.safeParse(i.what ?? 'project');
        need(what.success, '`what` for a design is project, file, page, frame, draft, flow, comment, part, sheet, net, selection, library_part, board, section or item.');
        if (i.what === 'library_part') {
          need(i.project_id === undefined, 'A library part is in no project: leave out `project_id`.');
          need(i.part_id !== undefined && i.version_id !== undefined, 'Sharing a library part needs `part_id` and `version_id`.');
        } else {
          need(i.project_id !== undefined, 'Sharing from a design project needs `project_id`.');
        }
        if (what.success && what.data !== 'project' && what.data !== 'library_part') need(i.file_id !== undefined, `Sharing a ${what.data} needs \`file_id\`.`);
        if (i.what === 'part') need(i.node_id !== undefined, 'Sharing a placed part needs `node_id`.');
        if (i.what === 'sheet') need(i.sheet_id !== undefined, 'Sharing a sheet needs `sheet_id`.');
        if (i.what === 'board') need(i.board_id !== undefined, 'Sharing a board needs `board_id`.');
        if (i.what === 'section') need(i.section_id !== undefined, 'Sharing a section needs `section_id`.');
        if (i.what === 'item') need(i.node_id !== undefined, 'Sharing a sticky or a card needs its `node_id`.');
        if (i.what === 'net') need(i.circuit_id !== undefined && i.net_name !== undefined, 'Sharing a net needs `circuit_id` and `net_name`.');
        if (i.what === 'selection') need(i.circuit_id !== undefined && i.node_ids !== undefined, 'Sharing a selection needs `circuit_id` and `node_ids`.');
        if (i.what === 'page') need(i.page_id !== undefined, 'Sharing a page needs `page_id`.');
        if (i.what === 'frame') need(i.node_id !== undefined, 'Sharing a frame needs `node_id`.');
        if (i.what === 'draft') need(i.draft !== undefined, 'Sharing a design draft needs `draft`.');
        if (i.what === 'flow') need(i.flow_id !== undefined, 'Sharing a flow needs `flow_id`.');
        if (i.what === 'comment') need(i.thread_id !== undefined, 'Sharing a comment thread needs `thread_id`.');
        if (i.line_id !== undefined) need(ON_A_LINE.has(i.what ?? ''), '`line_id` is for a page, a frame, or a circuit or board item of a draft.');
      } else {
        need(i.profile_kind !== undefined && i.profile_id !== undefined, 'Sharing a profile needs `profile_kind` and `profile_id`.');
      }
    }),
  async execute(input, ctx) {
    const envelope = { mentions: input.mentions, reply_to: input.reply_to, client_ref: input.client_ref, text: input.comment };
    if (input.from === 'concept') {
      return sendNow(ctx, input, {
        ...envelope,
        type: 'concept',
        extra: { share: { identifier: input.concept, target: conceptTarget(input) } },
      });
    }
    if (input.from === 'design') {
      const fileId = input.file_id;
      const what = input.what ?? 'project';
      const line = input.line_id ? { lineId: input.line_id } : {};
      // One target per kind: a table, not a ternary chain (#1111).
      const targets: Record<string, () => Record<string, unknown>> = {
        file: () => ({ kind: 'file', fileId }),
        page: () => ({ kind: 'page', fileId, pageId: input.page_id, ...line }),
        frame: () => ({ kind: 'frame', fileId, nodeId: input.node_id, ...line }),
        draft: () => ({ kind: 'draft', fileId, name: input.draft }),
        flow: () => ({ kind: 'flow', fileId, flowId: input.flow_id }),
        comment: () => ({ kind: 'comment', fileId, threadId: input.thread_id }),
        part: () => ({ kind: 'part', fileId, nodeId: input.node_id, ...line }),
        sheet: () => ({ kind: 'sheet', fileId, sheetId: input.sheet_id, ...line }),
        net: () => ({ kind: 'net', fileId, net: { circuit: input.circuit_id, name: input.net_name }, ...line }),
        selection: () => ({ kind: 'selection', fileId, circuit: input.circuit_id, nodeIds: input.node_ids, ...line }),
        board: () => ({ kind: 'board', fileId, boardId: input.board_id, ...line }),
        section: () => ({ kind: 'section', fileId, sectionId: input.section_id, ...line }),
        item: () => ({ kind: 'item', fileId, nodeId: input.node_id, ...line }),
        library_part: () => ({ kind: 'library_part', partId: input.part_id, versionId: input.version_id }),
      };
      const target = (targets[what] ?? (() => ({ kind: 'project' })))();
      const projectId = what === 'library_part' ? null : input.project_id;
      return sendNow(ctx, input, { ...envelope, type: 'design', extra: { designShare: { projectId, target } } });
    }
    return sendNow(ctx, input, {
      ...envelope,
      type: 'profile',
      extra: { profileShare: { kind: input.profile_kind, id: input.profile_id } },
    });
  },
});

const shareConcept = defineTool({
  name: 'takeida_share_concept',
  title: 'Share something from a Concept',
  section: 'sending',
  description:
    'Send a card pointing at a Concept, or at one thing in it: a draft, a document, a proposal, or its map. ' +
    'Each reader sees a preview only of what THEY may open — sharing grants nobody access. `what` says ' +
    'which: "concept" needs nothing more; "draft" needs `draft`; "document" needs `document_id` (and ' +
    '`draft` if not on the trunk); "proposal" needs `proposal_number`; "map" optionally takes `draft`. You ' +
    'must be able to open it yourself. An optional `comment` is sent with it, encrypted. The same tagging ' +
    'rule as any message applies. takeida_share does this and more (a design, a profile).',
  inputSchema: z
    .object({
      ...Where,
      concept: z.string().min(1).max(64).describe('The Concept’s identifier.'),
      what: z.enum(['concept', 'draft', 'document', 'proposal', 'map']),
      draft: z.string().min(1).max(200).optional().describe('A draft name, for "draft", or for a document or map not on the trunk.'),
      document_id: z.guid().optional(),
      proposal_number: z.number().int().positive().optional(),
      comment: z.string().trim().min(1).max(12_000).optional(),
      mentions: Mentions,
      reply_to: ReplyTo,
      client_ref: ClientRef,
    })
    .strict()
    .superRefine((i, issue) => {
      const need = (ok: boolean, message: string) => {
        if (!ok) issue.addIssue({ code: z.ZodIssueCode.custom, message });
      };
      if (i.what === 'draft') need(i.draft !== undefined, 'Sharing a draft needs `draft`.');
      if (i.what === 'document') need(i.document_id !== undefined, 'Sharing a document needs `document_id`.');
      if (i.what === 'proposal') need(i.proposal_number !== undefined, 'Sharing a proposal needs `proposal_number`.');
    }),
  async execute(input, ctx) {
    const target = conceptTarget(input);
    return sendNow(ctx, input, {
      mentions: input.mentions,
      reply_to: input.reply_to,
      client_ref: input.client_ref,
      type: 'concept',
      text: input.comment,
      extra: { share: { identifier: input.concept, target } },
    });
  },
});
