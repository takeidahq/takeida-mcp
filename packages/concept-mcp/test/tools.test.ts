import { describe, expect, it } from 'vitest';
import { ZodObject } from 'zod';
import { conceptPath } from '../src/tools/defineTool.js';
import { ALL_TOOLS } from '../src/registry.js';
import { ORIENTATION_TOOLS } from '../src/tools/orientation.js';
import { READ_TOOLS } from '../src/tools/read.js';
import { SEARCH_TOOLS } from '../src/tools/search.js';
import { DRAFT_TOOLS } from '../src/tools/drafts.js';
import { DOCUMENT_TOOLS } from '../src/tools/documents.js';
import { TakeidaClient, type FetchLike } from '../src/client/TakeidaClient.js';
import { env, principal, provenance, stubFetch, testLogger } from './helpers/fixtures.js';
import { MissingConceptError, type ToolContext } from '../src/tools/defineTool.js';
import { MissingDraftError } from '../src/tools/drafts.js';

function buildCtx(fetchImpl: FetchLike, overrides: Partial<ToolContext> = {}): ToolContext {
  const e = env();
  return {
    client: new TakeidaClient({
      baseUrl: 'https://takeida.test',
      apiKey: 'tkd_test_abc_secret',
      logger: testLogger,
      fetchImpl,
    }),
    principal: principal('EDITOR'),
    logger: testLogger,
    defaultConcept: 'product-knowledge',
    defaultDraft: null,
    maxResults: e.TAKEIDA_MCP_MAX_RESULTS,
    exportRoot: null,
    ...overrides,
  };
}

const byName = (name: string) => {
  const tool = ALL_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no such tool: ${name}`);
  return tool;
};

const pathOf = (url: string) => new URL(url).pathname;

describe('tool definitions', () => {
  it('every tool has a title and a substantial description', () => {
    for (const tool of ALL_TOOLS) {
      expect(tool.title.length, tool.name).toBeGreaterThan(0);
      expect(tool.description.length, tool.name).toBeGreaterThan(40);
    }
  });

  it('every tool takes an object input schema', () => {
    // The MCP SDK needs a raw shape, which only ZodObject provides.
    for (const tool of ALL_TOOLS) {
      expect(tool.inputSchema instanceof ZodObject, tool.name).toBe(true);
    }
  });

  it('only tools that genuinely need no permission are permission-free', () => {
    // Everything else must say what it needs, or the registry cannot withhold it
    // from a key that would only get a 403.
    // The three here are the ones whose endpoints call no req.require at all:
    // GET /me reports what the credential IS, GET /me/concepts lists what it can
    // reach, and GET /c/search finds public Concepts by name. Gating any would
    // leave an agent unable to discover why it is stuck.
    //
    // Finding a Concept is deliberately free where READING one is not: the
    // search answers with public Concepts only, and what an agent may then do
    // with a result is decided on the next request rather than by withholding
    // the address.
    //
    // The skill tools too: GET /me/skills answers from whatever the caller
    // reaches, and a skill's read is checked per concept on the server, where
    // one key may read one concept and not the next.
    const free = ALL_TOOLS.filter((t) => t.requires.length === 0).map((t) => t.name);
    expect(free.sort()).toEqual([
      'takeida_find_concepts',
      'takeida_list_concepts',
      'takeida_list_skills',
      'takeida_load_skill',
      'takeida_read_skill_resource',
      'takeida_whoami',
    ]);
  });

  it('addresses a Concept by identifier alone, with no Organization', () => {
    // **The bug this exists to catch, which the whole suite missed.** Every
    // Concept-scoped tool builds its path through one function, and that
    // function produced `/o/{org}/c/{concept}` long after the server stopped
    // serving it — so 29 tools answered 404 while these tests stayed green,
    // because they assert on the URL a stub was asked for and never call a
    // server.
    //
    // A stub cannot notice a route that no longer exists. What it CAN notice is
    // the shape, so this pins the shape: an identifier is unique across the
    // product and names a Concept without help, and an `/o/` segment in a
    // Concept path is the signature of the address that went away.
    const ctx = buildCtx(stubFetch([]).fetch);
    expect(conceptPath(ctx, 'product-knowledge')).toBe('/c/product-knowledge');
    expect(conceptPath(ctx, 'product-knowledge')).not.toContain('/o/');
  });

  it('descriptions name the tools they hand off to, and those tools exist', () => {
    // A description that points at a tool which does not exist is worse than one
    // that points nowhere: the model plans a call it can never make.
    const registered = new Set(ALL_TOOLS.map((t) => t.name));
    for (const tool of ALL_TOOLS) {
      for (const mentioned of tool.description.match(/takeida_[a-z0-9_]+/g) ?? []) {
        expect(registered, `${tool.name} mentions ${mentioned}`).toContain(mentioned);
      }
    }
  });
});

describe('every tool addresses the Agent surface', () => {
  // The prefix is applied once, in the client. These prove it actually reaches
  // the wire for a representative tool from each group — a tool that built its
  // own absolute path would slip past the client test and 401 in production.

  it('takeida_whoami asks /v1/agent/me for a named Organization', async () => {
    const { fetch, requests } = stubFetch([
      {
        body: {
          principal: { type: 'AGENT', id: '11111111-1111-4111-8111-111111111111', name: 'a', email: null },
          organization: { id: '22222222-2222-4222-8222-222222222222', slug: 'acme', name: 'Acme' },
          role: 'EDITOR',
          permissions: ['document:read'],
        },
      },
    ]);
    await byName('takeida_whoami').execute({}, buildCtx(fetch));

    const url = new URL(requests[0]!.url);
    expect(url.pathname).toBe('/v1/agent/me');
    // Without ?org= the server answers an identity with no permissions at all.
    expect(url.searchParams.get('org')).toBe('acme');
  });

  it('takeida_list_skills reads the index across every concept, and narrows it by a word', async () => {
    const entry = (name: string, description: string) => ({
      name,
      description,
      concept: { identifier: 'eng-1234', name: 'Engineering' },
      path: `skills/${name}/SKILL.md`,
      version: 'v1',
      license: null,
      compatibility: null,
      allowedTools: null,
      metadata: {},
    });
    const index = { skills: [entry('pr-review', 'Review code.'), entry('deploy', 'Ship it.')], concepts: [], unreachable: [] };
    const { fetch, requests } = stubFetch([{ body: index }, { body: index }]);
    const all = await byName('takeida_list_skills').execute({}, buildCtx(fetch));
    const url = new URL(requests[0]!.url);
    expect(url.pathname).toBe('/v1/agent/me/skills');
    expect(url.searchParams.get('concepts')).toBe('all');
    expect((all as typeof index).skills).toHaveLength(2);
    const some = await byName('takeida_list_skills').execute({ query: 'ship' }, buildCtx(fetch));
    expect((some as typeof index).skills.map((s) => s.name)).toEqual(['deploy']);
  });

  it('takeida_load_skill reads one skill in full; takeida_read_skill_resource one of its files by path', async () => {
    const detail = {
      name: 'pr-review',
      description: 'Review code.',
      concept: { identifier: 'eng-1234', name: 'Engineering' },
      path: 'skills/pr-review/SKILL.md',
      version: 'v1',
      license: null,
      compatibility: null,
      allowedTools: null,
      metadata: {},
      documentId: '55555555-5555-4555-8555-555555555555',
      content: '---\nname: pr-review\ndescription: Review code.\n---\n\nRead references/CHECKLIST.md.\n',
      files: [{ path: 'references/CHECKLIST.md', kind: 'document', id: '66666666-6666-4666-8666-666666666666', bytes: 12, mimeType: 'text/markdown' }],
    };
    const { fetch, requests } = stubFetch([{ body: detail }, { body: detail }, { body: { id: detail.files[0]!.id, body: '# Checklist\n' } }]);
    const loaded = await byName('takeida_load_skill').execute({ concept: 'eng-1234', name: 'pr-review' }, buildCtx(fetch));
    expect(new URL(requests[0]!.url).pathname).toBe('/v1/agent/c/eng-1234/skills/pr-review');
    expect((loaded as typeof detail).content).toContain('Read references/CHECKLIST.md.');
    const file = await byName('takeida_read_skill_resource').execute({ concept: 'eng-1234', name: 'pr-review', path: 'references/CHECKLIST.md' }, buildCtx(fetch));
    expect(new URL(requests[2]!.url).pathname).toBe(`/v1/agent/c/eng-1234/documents/${detail.files[0]!.id}`);
    expect(file).toEqual({ path: 'references/CHECKLIST.md', kind: 'document', text: '# Checklist\n', downloadUrl: null });
  });

  it('takeida_whoami tells the model its name and description, and no ids, email or key type', async () => {
    const { fetch } = stubFetch([
      {
        body: {
          principal: { type: 'API_KEY', id: '11111111-1111-4111-8111-111111111111', name: 'Scribe', email: 'owner@example.com' },
          agent: { id: '33333333-3333-4333-8333-333333333333', name: 'Scribe', slug: 'scribe', description: 'Reads sources.' },
          organization: { id: '22222222-2222-4222-8222-222222222222', slug: 'acme', name: 'Acme' },
          role: 'EDITOR',
          permissions: ['document:read'],
        },
      },
    ]);
    const out = await byName('takeida_whoami').execute({}, buildCtx(fetch));
    expect(out).toEqual({
      name: 'Scribe',
      slug: 'scribe',
      description: 'Reads sources.',
      organization: { slug: 'acme', name: 'Acme' },
      role: 'EDITOR',
      permissions: ['document:read'],
    });
    const text = JSON.stringify(out);
    for (const leaked of ['owner@example.com', '1111', '2222', '3333', 'API_KEY']) expect(text).not.toContain(leaked);
  });

  it('takeida_list_concepts asks /v1/agent/me/agent-concepts, naming no Organization', async () => {
    // It used to ask `/o/{org}/c`, which was wrong three ways at once: the
    // server had stopped serving that shape, it needed a bound Organization,
    // and it reported Mode A only — omitting every Concept the Agent had been
    // lent or pointed at. The replacement asks what the KEY can reach.
    const { fetch, requests } = stubFetch([{ body: [] }]);
    await byName('takeida_list_concepts').execute({}, buildCtx(fetch));

    const url = new URL(requests[0]!.url);
    expect(url.pathname).toBe('/v1/agent/me/agent-concepts');
    // No Organization in the path and none in the query: the answer spans all
    // of them, and each row names its own.
    expect(url.searchParams.get('org')).toBeNull();
  });

  it('takeida_list_documents scopes to the Organization and Concept', async () => {
    const { fetch, requests } = stubFetch([{ body: { items: [], nextCursor: null } }]);
    await byName('takeida_list_documents').execute({}, buildCtx(fetch));
    expect(pathOf(requests[0]!.url)).toBe('/v1/agent/c/product-knowledge/documents');
  });

  it('takeida_search_concept posts to the Concept search endpoint', async () => {
    const { fetch, requests } = stubFetch([
      { body: { hits: [], nextCursor: null, total: 0, mode: 'lexical' } },
    ]);
    await byName('takeida_search_concept').execute({ query: 'auth' }, buildCtx(fetch));
    expect(requests[0]!.method).toBe('POST');
    expect(pathOf(requests[0]!.url)).toBe('/v1/agent/c/product-knowledge/search');
  });

  it('takeida_find_concepts asks the Concept search, not a Concept', async () => {
    // Genuinely Concept-free: it answers WHICH Concept, so it must not acquire
    // a Concept path segment. Public Concepts only, and Concepts never people —
    // an agent cannot follow somebody and a profile is not something to work on.
    const { fetch, requests } = stubFetch([{ body: { items: [], nextCursor: null } }]);
    await byName('takeida_find_concepts').execute({ query: 'field notes' }, buildCtx(fetch));
    expect(pathOf(requests[0]!.url)).toBe('/v1/agent/c/search');
  });

  it('takeida_find_broken_links asks the Concept it was given', async () => {
    const { fetch, requests } = stubFetch([{ body: { items: [], nextCursor: null } }]);
    await byName('takeida_find_broken_links').execute({}, buildCtx(fetch));
    expect(pathOf(requests[0]!.url)).toBe('/v1/agent/c/product-knowledge/links/unresolved');
  });

  it('takeida_merge_proposal posts to the numbered Proposal', async () => {
    const { fetch, requests } = stubFetch([
      { body: { merged: true, trunkSeq: 12, documentsMerged: 3, conflicts: [] } },
    ]);
    await byName('takeida_merge_proposal').execute({ number: 44 }, buildCtx(fetch));
    expect(requests[0]!.method).toBe('POST');
    expect(pathOf(requests[0]!.url)).toBe(
      '/v1/agent/c/product-knowledge/proposals/44/merge',
    );
  });

  it('percent-encodes a Draft name so its slash is not a path segment', async () => {
    // Draft names are <namespace>/<slug>. An unencoded one would address
    // .../drafts/agent/notes/diff and 404 rather than fail usefully.
    const { fetch, requests } = stubFetch([
      {
        body: {
          base: 'main',
          head: 'agent/notes',
          documents: [],
          totals: { documents: 0, additions: 0, deletions: 0 },
          nextCursor: null,
        },
      },
    ]);
    await byName('takeida_get_draft_diff').execute({ draft: 'agent/notes' }, buildCtx(fetch));
    expect(requests[0]!.url).toContain('/drafts/agent%2Fnotes/diff');
  });
});

describe('a diff can be read four ways', () => {
  const DOC_A = '33333333-3333-4333-8333-333333333333';
  const DOC_B = '44444444-4444-4444-8444-444444444444';
  const row = (documentId: string, path: string, previousPath: string | null = null) => ({
    documentId,
    kind: previousPath ? 'renamed' : 'modified',
    path,
    previousPath,
    title: path,
    bodyDiff: '',
    frontmatterDiff: [],
    additions: 1,
    deletions: 0,
  });
  const diff = (documents: unknown[]) => ({
    body: {
      base: 'main',
      head: 'agent/notes',
      documents,
      totals: { documents: 2, additions: 2, deletions: 0 },
      nextCursor: null,
    },
  });
  const query = (url: string) => Object.fromEntries(new URL(url).searchParams);

  it('passes view, limit and cursor through for a survey or a page', async () => {
    const { fetch, requests } = stubFetch([diff([])]);
    await byName('takeida_get_proposal_diff').execute(
      { number: 7, view: 'summary', limit: 10, cursor: 'Notes/a.md' },
      buildCtx(fetch),
    );
    expect(pathOf(requests[0]!.url)).toBe('/v1/agent/c/product-knowledge/proposals/7/diff');
    expect(query(requests[0]!.url)).toEqual({ view: 'summary', limit: '10', cursor: 'Notes/a.md' });
  });

  it('asks the server for exactly one document by id', async () => {
    const { fetch, requests } = stubFetch([diff([row(DOC_A, 'Notes/a.md')])]);
    await byName('takeida_get_proposal_diff').execute({ number: 7, documentId: DOC_A }, buildCtx(fetch));
    expect(requests).toHaveLength(1);
    expect(query(requests[0]!.url)).toEqual({ documentId: DOC_A });
  });

  it('resolves a path from the summary, then fetches that one patch', async () => {
    // The server selects by id — a path is not an identity — so the tool looks
    // the path up in the (patchless) summary first.
    const { fetch, requests } = stubFetch([
      diff([row(DOC_A, 'Notes/a.md'), row(DOC_B, 'Notes/b.md')]),
      diff([row(DOC_B, 'Notes/b.md')]),
    ]);
    await byName('takeida_get_draft_diff').execute(
      { draft: 'agent/notes', path: 'Notes/b.md' },
      buildCtx(fetch),
    );
    expect(query(requests[0]!.url)).toEqual({ view: 'summary' });
    expect(query(requests[1]!.url)).toEqual({ documentId: DOC_B });
  });

  it('finds a renamed document by the path it had before', async () => {
    const { fetch, requests } = stubFetch([
      diff([row(DOC_A, 'Notes/new.md', 'Notes/old.md')]),
      diff([row(DOC_A, 'Notes/new.md', 'Notes/old.md')]),
    ]);
    await byName('takeida_get_proposal_diff').execute({ number: 7, path: 'Notes/old.md' }, buildCtx(fetch));
    expect(query(requests[1]!.url)).toEqual({ documentId: DOC_A });
  });

  it('says so when the path is not part of the diff, instead of returning nothing', async () => {
    const { fetch, requests } = stubFetch([diff([row(DOC_A, 'Notes/a.md')])]);
    await expect(
      byName('takeida_get_proposal_diff').execute({ number: 7, path: 'Notes/missing.md' }, buildCtx(fetch)),
    ).rejects.toThrow(/Notes\/missing\.md/);
    expect(requests).toHaveLength(1);
  });

  it('refuses two ways at once before sending anything', async () => {
    const { fetch, requests } = stubFetch([]);
    const ctx = buildCtx(fetch);
    await expect(
      byName('takeida_get_proposal_diff').execute({ number: 7, documentId: DOC_A, path: 'Notes/a.md' }, ctx),
    ).rejects.toThrow(/not both/);
    await expect(
      byName('takeida_get_proposal_diff').execute({ number: 7, documentId: DOC_A, limit: 5 }, ctx),
    ).rejects.toThrow(/one or the other/);
    expect(requests).toHaveLength(0);
  });
});

describe('resolving what a call is about', () => {
  it('refuses when no Concept is given and none is configured', async () => {
    const { fetch } = stubFetch([]);
    const ctx = buildCtx(fetch, { defaultConcept: null });
    await expect(byName('takeida_list_documents').execute({}, ctx)).rejects.toBeInstanceOf(
      MissingConceptError,
    );
  });

  it('prefers an explicit Concept over the configured default', async () => {
    const { fetch, requests } = stubFetch([{ body: { items: [], nextCursor: null } }]);
    await byName('takeida_list_documents').execute({ concept: 'other-kb' }, buildCtx(fetch));
    expect(pathOf(requests[0]!.url)).toBe('/v1/agent/c/other-kb/documents');
  });

  it('omits draft entirely when none is configured, letting the server pick the trunk', async () => {
    // Only the server knows what a Concept calls its trunk. Sending draft=main
    // would be wrong for every Concept that chose another name.
    const { fetch, requests } = stubFetch([{ body: { items: [], nextCursor: null } }]);
    await byName('takeida_list_documents').execute({}, buildCtx(fetch));
    expect(new URL(requests[0]!.url).searchParams.has('draft')).toBe(false);
  });

  it('sends the configured default Draft when one is set', async () => {
    const { fetch, requests } = stubFetch([{ body: { items: [], nextCursor: null } }]);
    await byName('takeida_list_documents').execute({}, buildCtx(fetch, { defaultDraft: 'agent/x' }));
    expect(new URL(requests[0]!.url).searchParams.get('draft')).toBe('agent/x');
  });

  it('refuses a write with no Draft rather than addressing the trunk', async () => {
    // The trunk is read-only. A write that silently went there and appeared to
    // succeed would be the worst failure this adapter could produce.
    const { fetch } = stubFetch([]);
    const ctx = buildCtx(fetch, { defaultDraft: null });
    await expect(
      byName('takeida_write_document').execute({ path: 'a.md', body: 'x' }, ctx),
    ).rejects.toBeInstanceOf(MissingDraftError);
  });

  it('clamps a requested limit to the configured ceiling', async () => {
    const { fetch, requests } = stubFetch([{ body: { items: [], nextCursor: null } }]);
    await byName('takeida_list_documents').execute({ limit: 500 }, buildCtx(fetch));
    expect(new URL(requests[0]!.url).searchParams.get('limit')).toBe('50');
  });
});

describe('provenance is never dropped', () => {
  const document = {
    id: '33333333-3333-4333-8333-333333333333',
    path: 'notes/a.md',
    title: 'A',
    body: '# A',
    frontmatter: {},
    version: { id: '44444444-4444-4444-8444-444444444444', seq: 3, contentHash: 'abc' },
    provenance: provenance(),
    stats: {
      wordCount: 1,
      backlinkCount: 0,
      outgoingLinkCount: 0,
      size: { length: 3, max: 512 * 1024, byteSize: 3 },
      lineCount: 1,
    },
    attachments: [],
    author: { type: 'AGENT', id: '11111111-1111-4111-8111-111111111111', name: 'a' },
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('returns a document that carries it', async () => {
    const { fetch } = stubFetch([{ body: document }]);
    const result = await byName('takeida_get_document').execute(
      { documentId: document.id },
      buildCtx(fetch),
    );
    expect((result as { provenance: { approvalStatus: string } }).provenance.approvalStatus).toBe(
      'approved',
    );
  });

  it('reports the Draft under the name the server now uses', async () => {
    const { fetch } = stubFetch([{ body: document }]);
    const result = await byName('takeida_get_document').execute(
      { documentId: document.id },
      buildCtx(fetch),
    );
    const p = (result as { provenance: Record<string, unknown> }).provenance;
    expect(p['draft']).toBe('main');
    expect(p).not.toHaveProperty('branch');
    expect(p).not.toHaveProperty('publishRequest');
  });
});

describe('groups partition the surface', () => {
  it('each group contributes its tools to ALL_TOOLS exactly once', () => {
    const grouped = [
      ...ORIENTATION_TOOLS,
      ...READ_TOOLS,
      ...SEARCH_TOOLS,
      ...DRAFT_TOOLS,
      ...DOCUMENT_TOOLS,
    ].map((t) => t.name);
    for (const name of grouped) {
      expect(ALL_TOOLS.filter((t) => t.name === name)).toHaveLength(1);
    }
  });
});
