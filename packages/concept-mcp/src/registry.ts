import type { ToolDefinition } from './tools/defineTool.js';
import type { Permission, Principal } from './schemas/identity.js';
import { ORIENTATION_TOOLS } from './tools/orientation.js';
import { SKILL_TOOLS } from './tools/skills.js';
import { READ_TOOLS } from './tools/read.js';
import { SEARCH_TOOLS } from './tools/search.js';
import { DRAFT_TOOLS } from './tools/drafts.js';
import { DOCUMENT_TOOLS } from './tools/documents.js';
import { EXPORT_TOOLS } from './tools/export.js';
import { LINK_TOOLS } from './tools/links.js';
import { PROPOSAL_TOOLS } from './tools/proposals.js';
import type { Section, SectionTool } from './toolsets.js';

export type ToolGroupName =
  | 'orientation'
  | 'skills'
  | 'read'
  | 'search'
  | 'drafts'
  | 'documents'
  | 'links'
  | 'proposals'
  | 'export';

export interface ToolGroup {
  name: ToolGroupName;
  tools: readonly ToolDefinition[];
}

/// The complete surface, in the order an agent works through it: find out where
/// you are, read, search, make somewhere to write, write, and ask for it to be
/// merged.
///
/// **No audit group, and no stacks group**, and the two absences have different
/// reasons worth keeping straight.
///
/// The audit log needs `audit:read`, which is administrative and not on the
/// Agent surface — a tool for it could only ever answer 404. Reading who did
/// what is a question for a person at the UI.
///
/// Stacks are absent by judgement rather than by permission: the sixteen stack
/// endpoints ARE reachable with an Agent key. A stack is a chain of dependent
/// Drafts, and restacking or folding layers reorders work a person is part-way
/// through reviewing. That belongs to whoever built the stack. If a stack tool
/// is ever added, it should be added deliberately and not because somebody
/// noticed the gap.
export const TOOL_GROUPS: readonly ToolGroup[] = [
  { name: 'orientation', tools: ORIENTATION_TOOLS },
  // Skills: SKILL.md documents on main, listed first and loaded when used.
  { name: 'skills', tools: SKILL_TOOLS },
  { name: 'read', tools: READ_TOOLS },
  { name: 'search', tools: SEARCH_TOOLS },
  { name: 'drafts', tools: DRAFT_TOOLS },
  { name: 'documents', tools: DOCUMENT_TOOLS },
  // Between writing and proposing on purpose: the graph questions are worth
  // asking about your OWN work, before a reviewer has to ask them.
  { name: 'links', tools: LINK_TOOLS },
  { name: 'proposals', tools: PROPOSAL_TOOLS },
  { name: 'export', tools: EXPORT_TOOLS },
];

/// The surface in five sections, for listing tools only when they are wanted
/// (`toolsets.ts`). Coarser than the groups above on purpose: a section is
/// something an agent decides to open, and nobody decides between "read" and
/// "search".
export const CONCEPT_SECTIONS: readonly { name: string; summary: string; groups: readonly ToolGroupName[]; alwaysListed?: boolean }[] = [
  { name: 'orientation', summary: 'Who you are, and which Concepts you can reach', groups: ['orientation'], alwaysListed: true },
  { name: 'skills', summary: 'The skills in the Concepts you reach: list them, load one, read its files', groups: ['skills'], alwaysListed: true },
  { name: 'read', summary: 'Read and search a Concept: documents, history, backlinks, the graph, queries', groups: ['read', 'search'] },
  { name: 'drafts', summary: 'Make and manage a Draft to write on, and settle its conflicts', groups: ['drafts'] },
  { name: 'write', summary: 'Write, patch, move and delete documents on a Draft, and check its links', groups: ['documents', 'links'] },
  { name: 'review', summary: 'Open, read, review and merge Proposals, and export a Concept', groups: ['proposals', 'export'] },
];

/// The selected tools, laid out in their sections. `wrap` binds each to the
/// context it runs in.
export function conceptSections(selected: readonly ToolDefinition[], wrap: (tool: ToolDefinition) => SectionTool): Section[] {
  const held = new Set(selected.map((t) => t.name));
  return CONCEPT_SECTIONS.map((s) => ({
    name: s.name,
    summary: s.summary,
    ...(s.alwaysListed ? { alwaysListed: true } : {}),
    tools: TOOL_GROUPS.filter((g) => s.groups.includes(g.name))
      .flatMap((g) => [...g.tools])
      .filter((t) => held.has(t.name))
      .map(wrap),
  }));
}

export const ALL_TOOLS: readonly ToolDefinition[] = TOOL_GROUPS.flatMap((g) => [...g.tools]);

/// Decide which tools this principal may see.
///
/// A tool the key cannot use is ABSENT from the list, not present-and-failing.
/// An agent that can see a tool will eventually call it, and every
/// visible-but-forbidden tool is a wasted turn and a plan built on a false
/// premise.
///
/// This is ergonomics, not security. `authorize` on the server re-checks every
/// call and is the only authority; if this function is ever wrong the result is
/// a 403, never an escalation.
export function selectTools(
  principal: Principal,
  /// Whether this connection may write to disk at all. Separate from the
  /// permission check because it is a different question: `concept:export` says
  /// the KEY may take a copy, and this says the OPERATOR configured somewhere
  /// for it to land. A key with the permission and no root would otherwise show
  /// an agent a tool that fails on its first call.
  options: { readonly canWriteToDisk?: boolean } = {},
): ToolDefinition[] {
  const held = new Set<Permission>(principal.permissions);

  // **An unbound connection holds no Organization-wide permissions, and that is
  // not the same as holding none.**
  //
  // Permissions are standing IN an Organization, so a connection that named
  // none gets `[]` back from `/me` by design. Filtering on that emptied the
  // tool surface to the few tools requiring nothing — a key reaching Concepts
  // in several Organizations was left unable to act in any of them, which is
  // the opposite of what running unbound is for. This is the bug that made
  // `TAKEIDA_ORG` look mandatory.
  //
  // So when no Organization was named, permission filtering is skipped and the
  // per-Concept decision is left to the server, which is the only place it can
  // be made correctly anyway: this key may be EDITOR in one Concept and absent
  // from the next, and no single list describes that. Consistent with the note
  // above — this function is ergonomics, and `authorize` re-checks every call,
  // so the cost of showing a tool that one Concept refuses is a 403, never an
  // escalation. `takeida_list_concepts` reports the real role per Concept.
  const bound = principal.organization !== null;

  return ALL_TOOLS.filter((tool) => {
    // Likewise a disk root: it is a fact about this machine, not about standing
    // anywhere, so it holds whether or not an Organization was named.
    if (WRITES_TO_DISK.has(tool.name) && options.canWriteToDisk !== true) return false;
    if (!bound) return true;
    return tool.requires.every((p) => held.has(p));
  });
}

/// Tools that leave something on the filesystem rather than returning it.
///
/// **Named rather than inferred**, because nothing in a tool's shape says it
/// writes files — `requires` describes what the SERVER checks, and the server
/// has no opinion about the caller's disk. A tool added here without being added
/// to this set would register with no root configured and fail on first use.
const WRITES_TO_DISK = new Set<string>(['takeida_export_concept']);

/// Group names this principal has at least one tool in — for the startup log,
/// so an operator can see at a glance what the key turned out to be able to do.
export function activeGroups(
  principal: Principal,
  options: { readonly canWriteToDisk?: boolean } = {},
): ToolGroupName[] {
  const selected = new Set(selectTools(principal, options).map((t) => t.name));
  return TOOL_GROUPS.filter((g) => g.tools.some((t) => selected.has(t.name))).map((g) => g.name);
}
