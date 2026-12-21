import { describe, expect, it } from 'vitest';
import { ALL_TOOLS, activeGroups, selectTools, TOOL_GROUPS } from '../src/registry.js';
import { principal } from './helpers/fixtures.js';

const names = (tools: readonly { name: string }[]) => tools.map((t) => t.name).sort();

/// The surface, pinned.
///
/// **A literal list rather than a count derived from the modules.** A test that
/// asserts ALL_TOOLS.length equals itself passes forever and proves nothing;
/// this one fails the moment a tool is added, renamed or dropped, which is the
/// point. A tool name is a public contract a model reads and plans against, so
/// changing one is an API change and should be a deliberate edit here rather
/// than a silent consequence somewhere else.
const EXPECTED_TOOLS = [
  'takeida_append_document',
  'takeida_clear_draft_conflicts',
  'takeida_close_proposal',
  'takeida_delete_draft',
  'takeida_find_broken_links',
  'takeida_find_concepts',
  'takeida_find_dead_ends',
  'takeida_find_orphans',
  'takeida_find_document',
  'takeida_update_proposal',
  'takeida_revert_document',
  'takeida_prepend_document',
  'takeida_reopen_proposal',
  'takeida_comment_on_proposal',
  'takeida_create_draft',
  'takeida_delete_document',
  'takeida_explain_query',
  'takeida_export_concept',
  'takeida_get_activity',
  'takeida_get_backlinks',
  'takeida_get_concept',
  'takeida_get_document',
  'takeida_get_document_attachments',
  'takeida_get_document_history',
  'takeida_get_document_map',
  'takeida_get_draft_diff',
  'takeida_get_proposal',
  'takeida_get_proposal_diff',
  'takeida_get_unlinked_mentions',
  'takeida_list_concepts',
  'takeida_list_documents',
  'takeida_list_draft_conflicts',
  'takeida_list_drafts',
  'takeida_list_properties',
  'takeida_list_proposals',
  'takeida_list_skills',
  'takeida_load_skill',
  'takeida_read_skill_resource',
  'takeida_list_tags',
  'takeida_manage_frontmatter',
  'takeida_merge_proposal',
  'takeida_move_document',
  'takeida_open_proposal',
  'takeida_patch_document',
  'takeida_resolve_conflict',
  'takeida_resolve_draft_conflict',
  'takeida_review_proposal',
  'takeida_read_lines',
  'takeida_rewrite_links',
  'takeida_search_concept',
  'takeida_set_draft_auto_update',
  'takeida_traverse_graph',
  'takeida_update_draft_from_base',
  'takeida_whoami',
  'takeida_write_document',
];

describe('the tool surface', () => {
  it('is exactly the expected set of tools', () => {
    expect(names(ALL_TOOLS)).toEqual([...EXPECTED_TOOLS].sort());
  });

  it('ships exactly 55 tools', () => {
    expect(ALL_TOOLS.length).toBe(55);
  });

  it('registers nothing an Agent key could never use', () => {
    // AGENT_FORBIDDEN bars these outright, whatever role the key resolved to,
    // so a tool for any of them could only ever fail. A tool that always fails
    // is worse than no tool: an agent that can see one will eventually call it.
    const forbidden = [
      'takeida_create_api_key',
      'takeida_revoke_api_key',
      'takeida_set_member_role',
      'takeida_list_members',
      'takeida_invite_member',
      'takeida_create_concept',
      'takeida_update_concept_settings',
    ];
    for (const name of forbidden) expect(names(ALL_TOOLS)).not.toContain(name);
  });

  it('registers no stacked-proposal tools', () => {
    // Stacks are deliberately out of scope for this adapter.
    for (const tool of ALL_TOOLS) expect(tool.name).not.toMatch(/stack/);
  });

  it('uses no stale vocabulary in any tool name', () => {
    // A tool name is what the model reads and plans against, so the words have
    // to be the ones the server actually speaks today.
    for (const tool of ALL_TOOLS) {
      expect(tool.name).not.toMatch(/branch/);
      expect(tool.name).not.toMatch(/publish_request/);
      expect(tool.name).not.toMatch(/_pr_/);
    }
  });
});

describe('tool surface hygiene', () => {
  it('every tool name is unique', () => {
    const all = ALL_TOOLS.map((t) => t.name);
    expect(new Set(all).size).toBe(all.length);
  });

  it('every tool name is prefixed takeida_', () => {
    for (const tool of ALL_TOOLS) expect(tool.name).toMatch(/^takeida_[a-z0-9_]+$/);
  });

  it('every tool carries a description a model can plan from', () => {
    for (const tool of ALL_TOOLS) {
      expect(tool.description.length, `${tool.name} is under-described`).toBeGreaterThan(120);
      expect(tool.title.length, `${tool.name} has no title`).toBeGreaterThan(0);
    }
  });

  it('every group is non-empty and accounted for', () => {
    expect(TOOL_GROUPS.map((g) => g.name)).toEqual([
      'orientation',
      'skills',
      'read',
      'search',
      'drafts',
      'documents',
      'links',
      'proposals',
      'export',
    ]);
    for (const g of TOOL_GROUPS) expect(g.tools.length).toBeGreaterThan(0);
    expect(ALL_TOOLS.length).toBe(TOOL_GROUPS.reduce((n, g) => n + g.tools.length, 0));
  });

  it('marks the irreversible tools destructive and nothing else', () => {
    // Three, and each destroys something a retry cannot restore: a document,
    // a Draft with everything unmerged on it, and a merge that becomes approved
    // knowledge. Closing a Proposal is deliberately NOT here — it withdraws a
    // request and keeps the work, which is why it exists as an alternative to
    // deleting the Draft.
    const destructive = ALL_TOOLS.filter((t) => t.destructive)
      .map((t) => t.name)
      .sort();
    expect(destructive).toEqual([
      'takeida_delete_document',
      'takeida_delete_draft',
      'takeida_merge_proposal',
    ]);
  });
});

describe('gating by permission', () => {
  it('gives a WRITER reads, drafts, documents and opening Proposals', () => {
    const selected = names(selectTools(principal('WRITER')));
    expect(selected).toContain('takeida_write_document');
    expect(selected).toContain('takeida_create_draft');
    expect(selected).toContain('takeida_open_proposal');
  });

  it('never registers merging or reviewing for a WRITER', () => {
    // A writer merging their own work is the failure this product exists to
    // prevent. The server enforces it; this asserts the adapter does not even
    // advertise it, so the agent never plans around a tool it cannot use.
    const selected = names(selectTools(principal('WRITER')));
    for (const tool of [
      'takeida_merge_proposal',
      'takeida_review_proposal',
      'takeida_resolve_conflict',
      'takeida_read_log',
    ]) {
      expect(selected).not.toContain(tool);
    }
  });

  it('gives an EDITOR the review and merge tools as well', () => {
    const selected = names(selectTools(principal('EDITOR')));
    expect(selected).toContain('takeida_merge_proposal');
    expect(selected).toContain('takeida_review_proposal');
    expect(selected).toContain('takeida_resolve_conflict');
  });

  it('offers the full surface when no Organization was named', () => {
    // Found in production on the connector, which shares this logic: an
    // unbound connection was offered only the ungated tools, because `/me`
    // reports an empty permission list when no Organization is named. Standing
    // is per Organization, so "none named" yields "none listed" — which is not
    // the same as holding none, and is exactly the case below it.
    //
    // The server re-checks every call, so the honest thing here is to offer the
    // work and let it refuse per Concept.
    const unbound = { ...principal('WRITER'), permissions: [], organization: null, role: null };
    const offered = names(selectTools(unbound, { canWriteToDisk: true }));

    expect(offered).toContain('takeida_write_document');
    expect(offered).toContain('takeida_open_proposal');
    expect(offered.length).toBeGreaterThan(20);
  });

  it('a key with no permissions keeps only the ungated tools', () => {
    // All three require nothing, because their endpoints require nothing. An
    // agent must always be able to ask what it is and what it can reach, or it
    // cannot report why it is stuck; takeida_find_concepts rides along because
    // finding a public Concept is not reading one — what it may then DO with a
    // result is decided on the next request.
    const bare = { ...principal('WRITER'), permissions: [] };
    expect(names(selectTools(bare))).toEqual([
      'takeida_find_concepts',
      'takeida_list_concepts',
      'takeida_list_skills',
      'takeida_load_skill',
      'takeida_read_skill_resource',
      'takeida_whoami',
    ]);
  });

  it('hides the export tool when nothing says where it may write', () => {
    // **A missing setting must not widen to "anywhere on disk".** The tool
    // needs `concept:export` from the server AND a root from the operator, and
    // the two are different questions: the permission says the key may take a
    // copy, the root says somebody chose where it lands.
    //
    // Absent rather than present-and-failing, for the reason every tool here is
    // filtered: an agent that can see a tool will eventually call it, and a
    // visible-but-broken one is a wasted turn and a plan built on a false
    // premise.
    const withoutRoot = selectTools(principal('EDITOR')).map((t) => t.name);
    expect(withoutRoot).not.toContain('takeida_export_concept');

    const withRoot = selectTools(principal('EDITOR'), { canWriteToDisk: true }).map((t) => t.name);
    expect(withRoot).toContain('takeida_export_concept');
  });

  it('reports the groups a principal actually has tools in', () => {
    expect(activeGroups(principal('EDITOR'))).toContain('proposals');
    // A key with nothing granted keeps the two orientation tools and the global
    // address search, which is public — so 'search' survives alongside them.
    expect(activeGroups({ ...principal('WRITER'), permissions: [] })).toEqual([
      'orientation',
      'skills',
      'search',
    ]);
  });
});
