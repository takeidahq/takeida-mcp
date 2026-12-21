// GENERATED from the shared tool definitions; do not edit.

import type { z } from 'zod';
import type { Logger } from '../logger.js';
import type { TakeidaClient } from '../client/TakeidaClient.js';
import type { FileAccess } from '../files.js';
import type { Principal } from '../schemas/identity.js';

/// A request to object storage: an upload to, or a download from, a
/// short-lived URL the server signed. Injected, so tests run with no network.
export interface StorageFetch {
  (
    url: string,
    init: { method: 'GET' | 'PUT'; headers?: Record<string, string>; body?: Buffer },
  ): Promise<{ status: number; bytes(): Promise<Buffer> }>;
}

export interface ToolContext {
  client: TakeidaClient;
  principal: Principal;
  logger: Logger;
  /// The server's origin, for an upload URL the server gave as a path.
  serverUrl: string;
  maxResults: number;
  /// Where attachments come from and downloads go: one folder on a laptop,
  /// the bytes themselves on the remote connector.
  files: FileAccess;
  storage: StorageFetch;
}

export type MessageSection = 'orientation' | 'conversations' | 'inbox' | 'sending' | 'items' | 'agenda' | 'files' | 'moderation' | 'games';

export interface ToolDefinition<I extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  title: string;
  /// Agents plan from descriptions: each says what it returns, what comes
  /// before it, and what comes after.
  description: string;
  section: MessageSection;
  inputSchema: I;
  /// Changes nothing on the server.
  readOnly?: boolean;
  /// Elicits confirmation from clients that support it.
  destructive?: boolean;
  /// Safe to repeat.
  idempotent?: boolean;
  execute(input: z.infer<I>, ctx: ToolContext): Promise<unknown>;
}

export function defineTool<I extends z.ZodTypeAny>(def: ToolDefinition<I>): ToolDefinition<I> {
  return def;
}

/// The default storage fetch: the platform's own.
export const networkStorage: StorageFetch = async (url, init) => {
  const res = await fetch(url, {
    method: init.method,
    ...(init.headers ? { headers: init.headers } : {}),
    ...(init.body ? { body: new Uint8Array(init.body) } : {}),
  });
  return { status: res.status, bytes: async () => Buffer.from(await res.arrayBuffer()) };
};
