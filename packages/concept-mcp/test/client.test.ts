import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  TakeidaClient,
  deriveIdempotencyKey,
  type FetchLike,
} from '../src/client/TakeidaClient.js';
import {
  TakeidaApiError,
  TakeidaTransportError,
  ContractViolationError,
} from '../src/client/errors.js';
import { withRetry } from '../src/client/retry.js';
import { failingFetch, stubFetch, testLogger } from './helpers/fixtures.js';

const Shape = z.object({ id: z.string(), count: z.number() });

function client(fetchImpl: FetchLike) {
  return new TakeidaClient({
    baseUrl: 'https://takeida.test',
    apiKey: 'tkd_test_abc_secret',
    logger: testLogger,
    fetchImpl,
    retry: { attempts: 3, baseDelayMs: 1, maxDelayMs: 2, sleep: async () => {} },
  });
}

describe('TakeidaClient', () => {
  describe('the Agent surface', () => {
    // The server admits exactly one credential kind per surface, and refuses the
    // wrong one at AUTHENTICATION — before the key becomes a principal. So a
    // request that lost the prefix does not degrade, it 401s, and it 401s
    // identically to a revoked key. These tests exist because that is the most
    // expensive failure this adapter could ship.
    it('prefixes every request with /v1/agent', async () => {
      const { fetch, requests } = stubFetch([{ body: { id: 'a', count: 1 } }]);
      await client(fetch).get('/me', Shape);
      expect(new URL(requests[0]!.url).pathname).toBe('/v1/agent/me');
    });

    it('prefixes Concept-scoped paths too, not only /me', async () => {
      const { fetch, requests } = stubFetch([{ body: { id: 'a', count: 1 } }]);
      await client(fetch).get('/c/kb/documents', Shape);
      expect(new URL(requests[0]!.url).pathname).toBe('/v1/agent/c/kb/documents');
    });

    it.each(['get', 'post', 'put', 'patch', 'delete'] as const)(
      'prefixes %s, so no verb can slip past the surface',
      async (verb) => {
        const { fetch, requests } = stubFetch([{ body: { id: 'a', count: 1 } }]);
        await client(fetch)[verb]('/c/kb/documents/d1', Shape, { body: {} });
        expect(new URL(requests[0]!.url).pathname).toBe('/v1/agent/c/kb/documents/d1');
      },
    );

    it('never addresses the bare /v1 session surface', async () => {
      const { fetch, requests } = stubFetch([{ body: { id: 'a', count: 1 } }]);
      await client(fetch).get('/o/acme/c', Shape);
      const { pathname } = new URL(requests[0]!.url);
      expect(pathname.startsWith('/v1/agent/')).toBe(true);
      expect(pathname.startsWith('/v1/api/')).toBe(false);
    });
  });

  it('sends the bearer token and identifies itself as the mcp adapter', async () => {
    const { fetch, requests } = stubFetch([{ body: { id: 'a', count: 1 } }]);
    await client(fetch).get('/thing', Shape);

    expect(requests[0]?.headers['authorization']).toBe('Bearer tkd_test_abc_secret');
    expect(requests[0]?.headers['x-request-source']).toBe('takeida-mcp');
  });

  it('appends query parameters and drops empty ones', async () => {
    const { fetch, requests } = stubFetch([{ body: { id: 'a', count: 1 } }]);
    await client(fetch).get('/thing', Shape, {
      query: { draft: 'agent/notes', limit: 10, cursor: undefined, empty: '' },
    });

    const url = new URL(requests[0]!.url);
    expect(url.searchParams.get('draft')).toBe('agent/notes');
    expect(url.searchParams.get('limit')).toBe('10');
    expect(url.searchParams.has('cursor')).toBe(false);
    expect(url.searchParams.has('empty')).toBe(false);
  });

  it('forwards an idempotency key when one is given', async () => {
    const { fetch, requests } = stubFetch([{ body: { id: 'a', count: 1 } }]);
    await client(fetch).post('/thing', Shape, { idempotencyKey: 'key-1', body: {} });
    expect(requests[0]?.headers['idempotency-key']).toBe('key-1');
  });

  describe('contract validation', () => {
    it('rejects a response that does not match the schema', async () => {
      // Validating in production too is the whole point: drift surfaces as a
      // loud error at the boundary rather than as `undefined` three steps into
      // an agent's reasoning.
      const { fetch } = stubFetch([{ body: { id: 'a', count: 'not-a-number' } }]);
      await expect(client(fetch).get('/thing', Shape)).rejects.toBeInstanceOf(
        ContractViolationError,
      );
    });

    it('names the path and the offending field', async () => {
      const { fetch } = stubFetch([{ body: { id: 'a' } }]);
      await expect(client(fetch).get('/widgets', Shape)).rejects.toThrow(
        /\/widgets[\s\S]*count/,
      );
    });

    it('accepts an empty body for a 204-style response', async () => {
      const fetchImpl = async () => ({ status: 200, text: async () => '' });
      await expect(client(fetchImpl).delete('/thing', z.object({}))).resolves.toEqual(
        {},
      );
    });
  });

  describe('error handling', () => {
    it('turns a 4xx into a TakeidaApiError carrying the server code', async () => {
      const { fetch } = stubFetch([
        { status: 409, body: { code: 'version_conflict', detail: 'stale', requestId: 'r1' } },
      ]);
      const err = await client(fetch)
        .put('/thing', Shape, { body: {} })
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(TakeidaApiError);
      expect((err as TakeidaApiError).code).toBe('version_conflict');
      expect((err as TakeidaApiError).requestId).toBe('r1');
    });

    it('turns an unreachable server into a transport error', async () => {
      const { fetch } = failingFetch();
      await expect(client(fetch).get('/thing', Shape)).rejects.toBeInstanceOf(
        TakeidaTransportError,
      );
    });
  });

  describe('retry', () => {
    it('retries an idempotent GET through a transient transport failure', async () => {
      let calls = 0;
      const fetchImpl = async () => {
        calls += 1;
        if (calls < 3) throw new Error('ECONNRESET');
        return { status: 200, text: async () => JSON.stringify({ id: 'a', count: 1 }) };
      };
      await expect(client(fetchImpl).get('/thing', Shape)).resolves.toEqual({
        id: 'a',
        count: 1,
      });
      expect(calls).toBe(3);
    });

    it('does not retry a non-idempotent POST', async () => {
      const { fetch, calls } = failingFetch();
      await expect(
        client(fetch).post('/thing', Shape, { body: {} }),
      ).rejects.toBeInstanceOf(TakeidaTransportError);
      expect(calls()).toBe(1);
    });

    it('does not retry a 409 — that is information, not a blip', async () => {
      let calls = 0;
      const fetchImpl = async () => {
        calls += 1;
        return { status: 409, text: async () => JSON.stringify({ code: 'conflicted' }) };
      };
      await expect(client(fetchImpl).get('/thing', Shape)).rejects.toBeInstanceOf(
        TakeidaApiError,
      );
      expect(calls).toBe(1);
    });

    it('gives up after the configured number of attempts', async () => {
      const { fetch, calls } = failingFetch();
      await expect(client(fetch).get('/thing', Shape)).rejects.toThrow();
      expect(calls()).toBe(3);
    });
  });
});

describe('withRetry', () => {
  it('returns immediately on success without sleeping', async () => {
    const sleep = vi.fn(async () => {});
    const result = await withRetry(async () => 'ok', {
      attempts: 3,
      baseDelayMs: 10,
      maxDelayMs: 20,
      sleep,
    });
    expect(result).toBe('ok');
    expect(sleep).not.toHaveBeenCalled();
  });

  it('does not retry an error it does not recognise', async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls += 1;
          throw new TypeError('programmer error');
        },
        { attempts: 3, baseDelayMs: 1, maxDelayMs: 1, sleep: async () => {} },
      ),
    ).rejects.toBeInstanceOf(TypeError);
    expect(calls).toBe(1);
  });
});

describe('deriveIdempotencyKey', () => {
  it('is stable for the same tool and arguments', () => {
    const a = deriveIdempotencyKey('takeida_write_document', { path: 'a.md', body: 'x' });
    const b = deriveIdempotencyKey('takeida_write_document', { path: 'a.md', body: 'x' });
    expect(a).toBe(b);
  });

  it('differs when the arguments differ', () => {
    const a = deriveIdempotencyKey('takeida_write_document', { path: 'a.md', body: 'x' });
    const b = deriveIdempotencyKey('takeida_write_document', { path: 'a.md', body: 'y' });
    expect(a).not.toBe(b);
  });

  it('differs across tools with identical arguments', () => {
    const args = { documentId: 'd1', draft: 'agent/notes' };
    expect(deriveIdempotencyKey('takeida_patch_document', args)).not.toBe(
      deriveIdempotencyKey('takeida_move_document', args),
    );
  });

  it('differs when only a nested field differs', () => {
    // Keyed by the top-level names alone, nested fields were dropped: two
    // writes with different frontmatter made one key, and the second was
    // answered as a replay of the first and never written.
    const a = deriveIdempotencyKey('takeida_write_document', { path: 'a.md', body: 'x', frontmatter: { status: 'draft' } });
    const b = deriveIdempotencyKey('takeida_write_document', { path: 'a.md', body: 'x', frontmatter: { status: 'final' } });
    expect(a).not.toBe(b);
    const files = (sha: string) => ({ path: 'a.md', attachments: [{ filename: 'f.png', sha256: sha }] });
    expect(deriveIdempotencyKey('takeida_write_document', files('aa'))).not.toBe(deriveIdempotencyKey('takeida_write_document', files('bb')));
  });

  it('is the same whatever order keys were written in, at every depth', () => {
    expect(deriveIdempotencyKey('t', { a: 1, b: { y: 2, x: [{ q: 1, p: 2 }] } })).toBe(deriveIdempotencyKey('t', { b: { x: [{ p: 2, q: 1 }], y: 2 }, a: 1 }));
    expect(deriveIdempotencyKey('t', { a: 1, gone: undefined })).toBe(deriveIdempotencyKey('t', { a: 1 }));
  });
});
