// GENERATED from the shared tool definitions; do not edit.

import { z } from 'zod';
import { CONCEPT_ARG, defineTool, type ToolDefinition } from './defineTool.js';

/// Skills: `SKILL.md` documents on a concept's main that meet the Agent Skills
/// format (agentskills.io) — the same skills Claude Code and Claude.ai load.
/// A skill is an ordinary document; one off the format is simply not listed.
///
/// Read the way skills are meant to be read: the list first (names and
/// descriptions, never bodies), the whole skill only when it is used, and its
/// other files only when the skill points at them.

const SkillEntry = z.object({
  name: z.string(),
  description: z.string(),
  concept: z.object({ identifier: z.string(), name: z.string() }),
  path: z.string(),
  version: z.string(),
  license: z.string().nullable(),
  compatibility: z.string().nullable(),
  allowedTools: z.string().nullable(),
  metadata: z.record(z.string(), z.string()),
});

const SkillIndex = z.object({
  skills: z.array(SkillEntry),
  concepts: z.array(z.object({ identifier: z.string(), name: z.string(), skills: z.number() })),
  unreachable: z.array(z.string()),
});

const SkillFile = z.object({
  path: z.string(),
  kind: z.enum(['document', 'attachment']),
  id: z.string(),
  bytes: z.number(),
  mimeType: z.string().nullable(),
});

const SkillDetail = SkillEntry.extend({ documentId: z.string(), content: z.string(), files: z.array(SkillFile) });

const SkillName = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64);
const ConceptId = z.string().min(1).max(64).describe(CONCEPT_ARG);

const listSkills = defineTool({
  name: 'takeida_list_skills',
  title: 'List skills',
  description: [
    'Lists the skills in the concepts this connection reaches: each one\'s name, description, concept and',
    'path, never its body. A skill is a SKILL.md on a concept\'s main in the Agent Skills format.',
    '',
    'Call this to find a skill for the task at hand, then takeida_load_skill to read the one that fits.',
    '`concepts` narrows it to some concepts (comma-separated identifiers); `query` keeps the skills whose',
    'name or description contains a word.',
  ].join('\n'),
  requires: [],
  idempotent: true,
  inputSchema: z.object({
    concepts: z.string().max(4000).optional().describe('Comma-separated concept identifiers. Omit for every concept you reach.'),
    query: z.string().max(200).optional().describe('A word to look for in names and descriptions.'),
  }),
  outputSchema: SkillIndex,
  async execute(input, ctx) {
    const index = await ctx.client.get('/me/skills', SkillIndex, { query: { concepts: input.concepts ?? 'all' } });
    const q = input.query?.trim().toLowerCase();
    return q ? { ...index, skills: index.skills.filter((s) => `${s.name} ${s.description}`.toLowerCase().includes(q)) } : index;
  },
});

const loadSkill = defineTool({
  name: 'takeida_load_skill',
  title: 'Load a skill',
  description: [
    'Reads one skill in full: the whole SKILL.md (frontmatter and instructions), live from main, and the',
    'list of its other files. Follow its instructions for the task you loaded it for.',
    '',
    'When the skill points at one of its files (references/…, scripts/…, assets/…), read that file with',
    'takeida_read_skill_resource — only when the step you are on needs it.',
  ].join('\n'),
  requires: [],
  idempotent: true,
  inputSchema: z.object({ concept: ConceptId, name: SkillName.describe('The skill\'s name, from takeida_list_skills.') }),
  outputSchema: SkillDetail,
  async execute(input, ctx) {
    return ctx.client.get(`/c/${encodeURIComponent(input.concept)}/skills/${input.name}`, SkillDetail);
  },
});

const readSkillResource = defineTool({
  name: 'takeida_read_skill_resource',
  title: 'Read a skill\'s resource',
  description: [
    'Reads one of a skill\'s other files by its path in the skill (as takeida_load_skill lists them), for',
    'when the skill says to. A document comes back as its text; an attachment (a script, an image) as a',
    'short-lived download link.',
  ].join('\n'),
  requires: [],
  idempotent: true,
  inputSchema: z.object({
    concept: ConceptId,
    name: SkillName.describe('The skill\'s name.'),
    path: z.string().min(1).max(1024).describe('The file\'s path in the skill, e.g. "references/REFERENCE.md".'),
  }),
  outputSchema: z.object({
    path: z.string(),
    kind: z.enum(['document', 'attachment']),
    text: z.string().nullable(),
    downloadUrl: z.string().nullable(),
  }),
  async execute(input, ctx) {
    const at = `/c/${encodeURIComponent(input.concept)}`;
    const skill = await ctx.client.get(`${at}/skills/${input.name}`, SkillDetail);
    const file = skill.files.find((f) => f.path === input.path);
    if (!file) {
      throw new Error(`${input.name} has no file ${input.path}. Its files: ${skill.files.map((f) => f.path).join(', ') || 'none'}`);
    }
    if (file.kind === 'document') {
      const doc = await ctx.client.get(`${at}/documents/${file.id}`, z.object({ body: z.string().nullable() }).passthrough(), { query: { include: 'body' } });
      return { path: file.path, kind: file.kind, text: doc.body ?? '', downloadUrl: null };
    }
    const link = await ctx.client.get(`${at}/documents/${skill.documentId}/attachments/${file.id}`, z.object({ url: z.string() }).passthrough());
    return { path: file.path, kind: file.kind, text: null, downloadUrl: link.url };
  },
});

export const SKILL_TOOLS: readonly ToolDefinition[] = [listSkills, loadSkill, readSkillResource];
