import type { z } from 'zod';
import type { Logger } from '../logger.js';
import type { TakeidaClient } from '../client/TakeidaClient.js';
import type { Permission, Principal } from '../schemas/identity.js';

export interface ToolContext {
  client: TakeidaClient;
  principal: Principal;
  logger: Logger;
  /// `TAKEIDA_CONCEPT`. Null when the connection was not pointed at one, in which
  /// case every Concept-scoped tool requires an explicit `concept`.
  defaultConcept: string | null;
  /// `TAKEIDA_DEFAULT_DRAFT`. Null means the trunk — readable, never writable.
  defaultDraft: string | null;
  maxResults: number;
  /// `TAKEIDA_EXPORT_ROOT`. Null means the export tool is not registered at all —
  /// a missing setting must not widen to "anywhere on disk", which is the
  /// failure nobody notices until it matters. See `startup.ts`.
  exportRoot: string | null;
  /// Reads a file an attachment names by `path`, from the one folder this
  /// connection may read (TAKEIDA_FILES_ROOT). Absent where there is no disk —
  /// the connector — and a file then arrives as its bytes.
  readAttachment?: ((path: string, filename?: string) => Promise<AttachmentFile>) | undefined;
  /// Saves a document attachment, fetched from its short-lived link, into this
  /// session's own downloads folder, and answers where it went. Absent where
  /// there is no disk or no session folder: the link is then handed back instead.
  saveDownload?: ((url: string, attachmentId: string, filename: string) => Promise<SavedDownload>) | undefined;
}

export interface SavedDownload {
  path: string;
  byteSize: number;
}

export interface AttachmentFile {
  filename: string;
  mimeType: string;
  bytes: Buffer;
}

export interface ToolDefinition<
  I extends z.ZodTypeAny = z.ZodTypeAny,
  O extends z.ZodTypeAny = z.ZodTypeAny,
> {
  name: string;
  title: string;
  /// Agents plan from descriptions. A description that says only what a tool
  /// does — and not where it sits in the workflow — produces agents that call
  /// things in the wrong order. Every description here states what it returns,
  /// what must come before it, and what comes after.
  description: string;
  /// Every permission the caller must hold for this tool to be registered.
  requires: readonly Permission[];
  inputSchema: I;
  outputSchema: O;
  /// Elicits confirmation from clients that support it.
  destructive?: boolean;
  /// Safe to retry on a transport error or 5xx.
  idempotent?: boolean;
  execute(input: z.infer<I>, ctx: ToolContext): Promise<z.infer<O>>;
}

export function defineTool<I extends z.ZodTypeAny, O extends z.ZodTypeAny>(
  def: ToolDefinition<I, O>,
): ToolDefinition<I, O> {
  return def;
}

export class MissingConceptError extends Error {
  readonly code = 'concept_required';
  constructor() {
    super(
      'No Concept specified and no default is configured. Pass `concept`, or set ' +
        'TAKEIDA_CONCEPT. Call takeida_list_concepts to see what this key can reach.',
    );
    this.name = 'MissingConceptError';
  }
}

/// Resolve the Concept for a call: explicit argument, then the configured
/// default, then a refusal that names the tool which would answer the question.
export function requireConcept(
  input: { concept?: string | undefined },
  ctx: ToolContext,
): string {
  const concept = input.concept ?? ctx.defaultConcept;
  if (!concept) throw new MissingConceptError();
  return concept;
}

/// The `/c/{identifier}` prefix every Concept-scoped path is built on.
///
/// **An identifier alone, with no Organization.** `concepts.identifier` is
/// unique across the whole product, so it names a Concept without help — and
/// the server decides what the caller may see rather than the URL declaring it
/// in advance. A stranger reading a public Concept and a member reading a
/// private one arrive at the same address.
///
/// This built `/o/{org}/c/{concept}` until the server stopped serving it. Every
/// Concept-scoped tool routes through here, so that one shape was the whole
/// adapter's connection to a set of routes that no longer exist — 29 tools
/// answering 404, from one function.
///
/// Relative to the Agent surface, not to the origin — `TakeidaClient` prepends
/// `/v1/agent`, and a prefix written twice would 404 rather than fail loudly.
export function conceptPath(_ctx: ToolContext, concept: string): string {
  return `/c/${encodeURIComponent(concept)}`;
}

/// Which Draft a call operates on: the argument, then `TAKEIDA_DEFAULT_DRAFT`,
/// then nothing — and nothing means the trunk, which the server decides.
///
/// Returned as a query value rather than resolved to a name here, because only
/// the server knows what a Concept's trunk is called and guessing "main" would
/// be wrong for every Concept that chose otherwise.
export function draftOf(
  input: { draft?: string | undefined },
  ctx: ToolContext,
): string | undefined {
  return input.draft ?? ctx.defaultDraft ?? undefined;
}

/// What every tool says about its `concept` argument. One sentence, in one
/// place: left bare, an agent passed the slug it could read ("field-notes")
/// and was told there was no such Concept.
export const CONCEPT_ARG =
  'The Concept\'s identifier: `concept.identifier` from takeida_list_concepts, e.g. "fcd88tnfh". ' +
  'Never its slug or its name, which address nothing. Defaults to the Concept this connection is configured for.';
