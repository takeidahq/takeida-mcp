import { createHash } from 'node:crypto';
import { request as undiciRequest, Pool } from 'undici';
import type { z } from 'zod';
import type { Logger } from '../logger.js';
import {
  TakeidaApiError,
  TakeidaTransportError,
  ContractViolationError,
} from './errors.js';
import { DEFAULT_RETRY, withRetry, type RetryOptions } from './retry.js';

/// The one surface this adapter speaks to.
///
/// **Defined once, and never written at a call site.** The server splits `/v1`
/// into three surfaces, each admitting exactly one credential kind, and the
/// split is enforced at authentication rather than at authorization: an Agent
/// key presented on bare `/v1/...` is refused 401 before it becomes a
/// principal. So a single tool that forgot the prefix would not degrade — it
/// would fail totally, and it would fail identically to a revoked key, which is
/// the most expensive kind of mistake to diagnose.
///
/// Every path passed to this client is therefore relative to the Agent surface:
/// `/me`, `/o/{org}/c/{concept}/documents`. Prefixing here makes forgetting
/// impossible rather than merely unlikely.
export const AGENT_PREFIX = '/v1/agent';

export interface TakeidaClientOptions {
  /// The server ORIGIN, without any `/v1` path. `AGENT_PREFIX` is added here.
  baseUrl: string;
  apiKey: string;
  logger: Logger;
  timeoutMs?: number;
  retry?: RetryOptions;
  /// Injected in tests. Defaults to a keep-alive undici pool.
  fetchImpl?: FetchLike;
}

export interface FetchLike {
  (
    url: string,
    init: {
      method: string;
      headers: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
    },
  ): Promise<{ status: number; text(): Promise<string> }>;
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  idempotencyKey?: string;
  /// Retry on transport errors and 5xx. Only set this for safe operations.
  idempotent?: boolean;
}

/// Typed HTTP client for the Takeida Agent surface.
///
/// Every response is parsed against the schema the caller supplies — in
/// production too. The cost is microseconds; the benefit is that a server change
/// breaks loudly at the boundary instead of producing `undefined` three steps
/// into an agent's reasoning. In a process whose consumer is a language model
/// rather than a developer who would notice, that trade is even clearer than
/// usual.
export class TakeidaClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly logger: Logger;
  private readonly timeoutMs: number;
  private readonly retry: RetryOptions;
  private readonly doFetch: FetchLike;
  private readonly pool: Pool | null;

  constructor(opts: TakeidaClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.logger = opts.logger;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.retry = opts.retry ?? DEFAULT_RETRY;

    if (opts.fetchImpl) {
      this.doFetch = opts.fetchImpl;
      this.pool = null;
    } else {
      const origin = new URL(this.baseUrl).origin;
      this.pool = new Pool(origin, { connections: 16, keepAliveTimeout: 30_000 });
      this.doFetch = this.undiciFetch.bind(this);
    }
  }

  private async undiciFetch(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ) {
    const res = await undiciRequest(url, {
      method: init.method as never,
      headers: init.headers,
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(this.pool === null ? {} : { dispatcher: this.pool }),
      headersTimeout: this.timeoutMs,
      bodyTimeout: this.timeoutMs,
    });
    return {
      status: res.statusCode,
      text: () => res.body.text(),
    };
  }

  async get<S extends z.ZodTypeAny>(
    path: string,
    schema: S,
    opts: RequestOptions = {},
  ): Promise<z.infer<S>> {
    return this.request('GET', path, schema, { ...opts, idempotent: true });
  }

  async post<S extends z.ZodTypeAny>(
    path: string,
    schema: S,
    opts: RequestOptions = {},
  ): Promise<z.infer<S>> {
    return this.request('POST', path, schema, opts);
  }

  async put<S extends z.ZodTypeAny>(
    path: string,
    schema: S,
    opts: RequestOptions = {},
  ): Promise<z.infer<S>> {
    return this.request('PUT', path, schema, opts);
  }

  async patch<S extends z.ZodTypeAny>(
    path: string,
    schema: S,
    opts: RequestOptions = {},
  ): Promise<z.infer<S>> {
    return this.request('PATCH', path, schema, opts);
  }

  async delete<S extends z.ZodTypeAny>(
    path: string,
    schema: S,
    opts: RequestOptions = {},
  ): Promise<z.infer<S>> {
    return this.request('DELETE', path, schema, opts);
  }

  private async request<S extends z.ZodTypeAny>(
    method: string,
    path: string,
    schema: S,
    opts: RequestOptions,
  ): Promise<z.infer<S>> {
    const url = this.buildUrl(path, opts.query);
    const started = Date.now();

    const send = async () => {
      const headers: Record<string, string> = {
        authorization: `Bearer ${this.apiKey}`,
        accept: 'application/json',
        'x-request-source': 'takeida-mcp',
      };
      if (opts.body !== undefined) headers['content-type'] = 'application/json';
      if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;

      let res: { status: number; text(): Promise<string> };
      try {
        res = await this.doFetch(url, {
          method,
          headers,
          ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
        });
      } catch (cause) {
        throw new TakeidaTransportError(
          `Could not reach the Takeida server at ${this.baseUrl}`,
          cause,
        );
      }

      const text = await res.text();
      if (res.status >= 400) throw await TakeidaApiError.from(res.status, text);
      return text;
    };

    const text = opts.idempotent ? await withRetry(send, this.retry) : await send();

    // 204 and friends: nothing to parse.
    const raw: unknown = text.length === 0 ? {} : JSON.parse(text);

    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      this.logger.error(
        { path, issues: parsed.error.issues.slice(0, 5) },
        'server response violated the expected contract',
      );
      throw new ContractViolationError(path, parsed.error.issues);
    }

    this.logger.debug(
      { method, path, status: 200, durationMs: Date.now() - started },
      'takeida request',
    );

    return parsed.data;
  }

  /// Builds the absolute URL for a path RELATIVE TO THE AGENT SURFACE.
  private buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
  ): string {
    const url = new URL(this.baseUrl + AGENT_PREFIX + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }

  async close(): Promise<void> {
    await this.pool?.close();
  }
}

/// A stable idempotency key derived from the call itself.
///
/// Agents retry. Without a key, a retried write creates a second version; with
/// one derived from the arguments, the server returns the original result.
///
/// **Every level counts.** This was `JSON.stringify(input, topLevelKeys)`, and
/// a key list given to `stringify` is an allow-list applied at EVERY depth: a
/// nested field whose name was not also a top-level argument was dropped. Two
/// writes differing only in their frontmatter, or in the files they carried,
/// made one key, and the second was answered as a replay of the first — a
/// write that reported success and never happened.
export function deriveIdempotencyKey(tool: string, input: unknown): string {
  return createHash('sha256').update(`${tool}:${canonicalJson(input)}`).digest('hex').slice(0, 32);
}

/// JSON with object keys sorted at every depth, so equal values give equal
/// text whatever order their keys were written in. `undefined` fields are left
/// out, as `JSON.stringify` leaves them.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    const fields = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
