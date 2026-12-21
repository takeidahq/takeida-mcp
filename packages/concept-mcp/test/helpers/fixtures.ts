import pino from 'pino';
import type { Env } from '../../src/env.js';
import type { Permission, Principal } from '../../src/schemas/identity.js';
import type { Role } from '../../src/schemas/primitives.js';
import type { FetchLike } from '../../src/client/TakeidaClient.js';

/// Silent logger — tests should not write to stderr.
export const testLogger = pino({ level: 'silent' });

/// The three roles, with the permissions an AGENT key actually resolves to.
///
/// **No Organization administration appears at any level, and that is not an
/// oversight.** `AGENT_FORBIDDEN` bars `member:*`, `key:*` and `concept:create`
/// outright, and `AGENT_CEILING` caps every Agent at EDITOR whatever its
/// membership says — so a fixture granting an Agent `key:create` would be
/// testing a principal the server cannot produce.
const WRITER: Permission[] = [
  'document:read',
  'work:read',
  'document:write',
  'document:delete',
  'draft:create',
  'draft:delete',
  'pp:open',
  'pp:comment',
  'pp:update',
  'pp:close_own',
];

const EDITOR: Permission[] = [
  ...WRITER,
  'draft:write_other',
  'pp:close_other',
  'pp:review',
  'pp:publish',
  'pp:resolve_conflict',
  'pp:revert',
  'audit:read',
  // Carrying a copy out. Held by every role the server grants it to — an export
  // is not administration, so a writer may take one — and listed here because a
  // fixture that omits a real permission makes a tool look unreachable when it
  // is only ungranted in the test.
  'concept:export',
];

/// OWNER is listed for completeness of the `Role` map. An Agent never reaches it
/// — the ceiling holds it at EDITOR — so it resolves to the same set.
export const PERMISSIONS_BY_ROLE: Record<Role, Permission[]> = {
  WRITER,
  EDITOR,
  OWNER: EDITOR,
  // The trunk, to read: no Draft, Proposal or stack tool is offered to it.
  READER: ['document:read'],
};

export function principal(role: Role): Principal {
  return {
    type: 'AGENT',
    id: '11111111-1111-4111-8111-111111111111',
    name: `test-${role.toLowerCase()}`,
    role,
    permissions: PERMISSIONS_BY_ROLE[role],
    organization: {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'acme',
      name: 'Acme',
    },
  };
}

export function env(overrides: Partial<Env> = {}): Env {
  return {
    TAKEIDA_API_KEY: 'tkd_test_key_secret',
    TAKEIDA_SERVER_URL: 'http://localhost:3001',
    TAKEIDA_ORG: 'acme',
    // Every tool listed, as these suites were written to see them; the
    // deferred listing has its own (toolsets.test.ts).
    TAKEIDA_TOOLS: 'all',
    TAKEIDA_CONCEPT: 'product-knowledge',
    TAKEIDA_MCP_MAX_RESULTS: 50,
    TAKEIDA_MCP_REQUEST_TIMEOUT_MS: 30_000,
    TAKEIDA_LOG_LEVEL: 'silent' as Env['TAKEIDA_LOG_LEVEL'],
    ...overrides,
  };
}

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string | undefined;
}

export interface StubResponse {
  status?: number;
  body: unknown;
}

/// A fetch double that records what was sent and replays queued responses.
///
/// Not a substitute for testing against the real server — that belongs in an
/// integration suite. What it does prove is the shape of what this adapter
/// SENDS, which is where the surface prefix and the query building live.
export function stubFetch(responses: StubResponse[]): {
  fetch: FetchLike;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const queue = [...responses];

  const fetch: FetchLike = async (url, init) => {
    requests.push({ url, method: init.method, headers: init.headers, body: init.body });
    const next = queue.shift();
    if (!next) throw new Error(`stubFetch: no queued response for ${init.method} ${url}`);
    return {
      status: next.status ?? 200,
      text: async () => JSON.stringify(next.body),
    };
  };

  return { fetch, requests };
}

/// A fetch double that always fails at the transport layer.
export function failingFetch(times = Infinity): { fetch: FetchLike; calls: () => number } {
  let calls = 0;
  const fetch: FetchLike = async () => {
    calls += 1;
    if (calls <= times) throw new Error('ECONNREFUSED');
    return { status: 200, text: async () => '{}' };
  };
  return { fetch, calls: () => calls };
}

export function provenance(
  overrides: Partial<{
    draft: string;
    isTrunk: boolean;
    approvalStatus: 'approved' | 'proposed' | 'unapproved';
  }> = {},
) {
  return {
    concept: 'product-knowledge',
    draft: overrides.draft ?? 'main',
    isTrunk: overrides.isTrunk ?? true,
    approvalStatus: overrides.approvalStatus ?? ('approved' as const),
    proposal: null,
    stack: null,
  };
}

/// A `Me` payload as the server would send it, for startup tests.
export function meResponse(overrides: Record<string, unknown> = {}) {
  return {
    principal: {
      type: 'AGENT',
      id: '11111111-1111-4111-8111-111111111111',
      name: 'test-agent',
      email: null,
    },
    organization: {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'acme',
      name: 'Acme',
    },
    role: 'EDITOR',
    permissions: PERMISSIONS_BY_ROLE.EDITOR,
    ...overrides,
  };
}
