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
  /// Sent upstream as `x-correlation-id` on every call this client makes.
  ///
  /// **What turns two logs into one story.** A connector log line and the Takeida
  /// server line it caused are otherwise only relatable by timestamp, which at
  /// any real request rate is guesswork. The session id is the natural value:
  /// it is already what every connector line carries, and it survives the whole
  /// conversation rather than one call.
  correlationId?: string;
  timeoutMs?: number;
  retry?: RetryOptions;
  /// Injected in tests. Defaults to a keep-alive undici pool.
  fetchImpl?: FetchLike;
  /// A pool owned by the CALLER and shared across clients.
  ///
  /// **The connector's one structural change to this class.** In the MCP adapter
  /// each client builds its own pool of 16 connections, which is right when a
  /// process holds one client for one person. Here a client is per session, and
  /// a thousand sessions would ask for sixteen thousand sockets against a single
  /// origin — the connector would exhaust the server's accept queue by being
  /// popular. Passing one pool in makes concurrency a property of the process
  /// rather than of the session count.
  ///
  /// A client given a pool does not own it and must not close it.
  pool?: Pool;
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
  private readonly correlationId: string | undefined;
  private readonly timeoutMs: number;
  private readonly retry: RetryOptions;
  private readonly doFetch: FetchLike;
  private readonly pool: Pool | null;
  /// Only a pool this client built may be closed by it.
  private readonly ownsPool: boolean;

  constructor(opts: TakeidaClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.logger = opts.logger;
    this.correlationId = opts.correlationId;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.retry = opts.retry ?? DEFAULT_RETRY;

    if (opts.fetchImpl) {
      this.doFetch = opts.fetchImpl;
      this.pool = null;
      this.ownsPool = false;
    } else if (opts.pool) {
      this.pool = opts.pool;
      this.ownsPool = false;
      this.doFetch = this.undiciFetch.bind(this);
    } else {
      const origin = new URL(this.baseUrl).origin;
      this.pool = new Pool(origin, { connections: 16, keepAliveTimeout: 30_000 });
      this.ownsPool = true;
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

  /// A GET whose answer is not JSON — a stylesheet of design tokens — as text.
  async getText(path: string, opts: RequestOptions = {}): Promise<string> {
    return this.fetchText('GET', path, { ...opts, idempotent: true }, '*/*');
  }

  private async request<S extends z.ZodTypeAny>(
    method: string,
    path: string,
    schema: S,
    opts: RequestOptions,
  ): Promise<z.infer<S>> {
    const started = Date.now();
    const text = await this.fetchText(method, path, opts, 'application/json');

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

  private async fetchText(method: string, path: string, opts: RequestOptions, accept: string): Promise<string> {
    const url = this.buildUrl(path, opts.query);
    const started = Date.now();

    const send = async () => {
      const headers: Record<string, string> = {
        authorization: `Bearer ${this.apiKey}`,
        accept,
        // Names the process, not the package this code was copied from. An
        // operator reading server logs needs to know a call came from the
        // connector rather than somebody's laptop adapter.
        'x-request-source': 'takeida-connector',
        ...(this.correlationId === undefined
          ? {}
          : { 'x-correlation-id': this.correlationId }),
      };
      if (opts.body !== undefined) headers['content-type'] = 'application/json';
      if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;

      // The outbound leg, logged BEFORE it is attempted.
      //
      // A call that hangs or dies in the socket never reaches the line after
      // it, so a log written only on the way back cannot show what was being
      // attempted when things stopped. Header names only — `authorization`
      // carries the key.
      this.logger.info(
        {
          direction: 'upstream',
          method,
          url,
          headerNames: Object.keys(headers).sort(),
          hasBody: opts.body !== undefined,
          correlationId: this.correlationId ?? null,
        },
        'calling takeida',
      );

      let res: { status: number; text(): Promise<string> };
      try {
        res = await this.doFetch(url, {
          method,
          headers,
          ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
        });
      } catch (cause) {
        // Never reached Takeida at all: DNS, TLS, refused connection, timeout.
        // Distinct from a 4xx, which means Takeida answered and said no.
        this.logger.error(
          {
            direction: 'upstream',
            method,
            url,
            durationMs: Date.now() - started,
            err:
              cause instanceof Error
                ? { message: cause.message, name: cause.name }
                : String(cause),
          },
          'takeida unreachable',
        );
        throw new TakeidaTransportError(
          `Could not reach the Takeida server at ${this.baseUrl}`,
          cause,
        );
      }

      const text = await res.text();
      if (res.status >= 400) {
        // Takeida answered and refused. The body carries its problem document,
        // which names the actual rule that rejected the call — the single most
        // useful thing to have when a tool "just fails". Truncated so one bad
        // call cannot flood the log.
        this.logger.warn(
          {
            direction: 'upstream',
            method,
            url,
            status: res.status,
            durationMs: Date.now() - started,
            body: text.slice(0, 600),
          },
          'takeida refused',
        );
        throw await TakeidaApiError.from(res.status, text);
      }
      this.logger.info(
        {
          direction: 'upstream',
          method,
          url,
          status: res.status,
          durationMs: Date.now() - started,
          bytes: text.length,
        },
        'takeida answered',
      );
      return text;
    };

    return opts.idempotent ? withRetry(send, this.retry) : send();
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

  /// Closing a client releases only what it built.
  ///
  /// A session-scoped client sharing the process pool must leave it alone: one
  /// session ending would otherwise tear down the transport every other session
  /// is using, and the failure would look like the upstream server going away.
  async close(): Promise<void> {
    if (this.ownsPool) await this.pool?.close();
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
