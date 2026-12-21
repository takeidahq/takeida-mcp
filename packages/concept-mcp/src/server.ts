import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z, ZodObject } from 'zod';
import type { Env } from './env.js';
import type { Logger } from './logger.js';
import type { TakeidaClient } from './client/TakeidaClient.js';
import type { Principal } from './schemas/identity.js';
import type { ToolContext, ToolDefinition } from './tools/defineTool.js';
import { MissingConceptError } from './tools/defineTool.js';
import { MissingDraftError } from './tools/drafts.js';
import { DiffSelectionError } from './tools/diff-view.js';
import { FileAccessError, localFiles } from './files.js';

/// The largest file read by path for a document. Larger than an inline file:
/// nothing here is carried inside a request, only uploaded to storage.
const MAX_ATTACHMENT_FILE_BYTES = 25 * 1024 * 1024;
import { selectTools } from './registry.js';
import { TakeidaApiError, nextActionFor } from './client/errors.js';
import { MissingProvenanceError } from './shaping/provenance.js';
import { conceptSections } from './registry.js';
import { actingOf, mountSections, sectionsNote, type Section, type ToolListing } from './toolsets.js';
import { CONTENT_IS_DATA } from './public-safety.js';

export const SERVER_NAME = 'takeida';
export const SERVER_VERSION = '0.1.0';

export interface BuildServerOptions {
  principal: Principal;
  client: TakeidaClient;
  env: Env;
  logger: Logger;
}

export interface BuiltServer {
  server: McpServer;
  registeredTools: ToolDefinition[];
  /// What the client is shown up front: every tool, or a few and the two that
  /// reach the rest.
  listedTools: string[];
}

/// The concept tools this principal may use, in their sections, each bound to
/// the context it runs in. Shared with anything that mounts them beside other
/// tools — the combined server does.
export function conceptSectionsFor(opts: BuildServerOptions): { sections: Section[]; registeredTools: ToolDefinition[] } {
  const { principal, client, env, logger } = opts;

  const ctx: ToolContext = {
    client,
    principal,
    logger,
    defaultConcept: env.TAKEIDA_CONCEPT ?? null,
    defaultDraft: env.TAKEIDA_DEFAULT_DRAFT ?? null,
    maxResults: env.TAKEIDA_MCP_MAX_RESULTS,
    exportRoot: env.TAKEIDA_EXPORT_ROOT ?? null,
    // Attachments by `path` only from the files folder, and only when one is
    // set: unset, files arrive as their bytes and nothing is read from disk.
    readAttachment:
      env.TAKEIDA_FILES_ROOT === undefined
        ? undefined
        : (filePath, filename) => localFiles(env.TAKEIDA_FILES_ROOT ?? null, MAX_ATTACHMENT_FILE_BYTES).read({ path: filePath, filename }),
  };

  // The export tool is registered only when there is somewhere for it to
  // write. An unset root means the capability is off, not unbounded.
  const registeredTools = selectTools(principal, {
    canWriteToDisk: env.TAKEIDA_EXPORT_ROOT !== undefined,
  });

  const sections = conceptSections(registeredTools, (tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    readOnly: !tool.destructive && isReadOnly(tool),
    destructive: tool.destructive ?? false,
    register: (server) => registerTool(server, tool, ctx, logger),
    run: (args) => runTool(tool, args, ctx, logger),
  }));
  return { sections, registeredTools };
}

export function buildServer(opts: BuildServerOptions): BuiltServer {
  const { principal, env } = opts;
  const listing: ToolListing = env.TAKEIDA_TOOLS;
  const { sections, registeredTools } = conceptSectionsFor(opts);

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: [buildInstructions(principal), ...sectionsNote(sections, listing)].join('\n'),
      capabilities: { tools: {}, resources: {}, prompts: {} },
    },
  );

  const mounted = mountSections(server, sections, listing, actingOf(principal));
  return { server, registeredTools, listedTools: mounted.listed };
}

/// Run one tool by name, as a direct call would have: the same parse, the same
/// execution, the same error shape. Text only — the caller is a tool that runs
/// tools, and declares no output shape of its own.
export async function runTool(tool: ToolDefinition, args: unknown, ctx: ToolContext, logger: Logger): Promise<CallToolResult> {
  const started = Date.now();
  try {
    const input: unknown = tool.inputSchema.parse(args ?? {});
    const result: unknown = await tool.execute(input, ctx);
    logger.debug({ tool: tool.name, durationMs: Date.now() - started, via: 'takeida_use_tool' }, 'tool call succeeded');
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (err) {
    logger.warn({ tool: tool.name, durationMs: Date.now() - started, err: describe(err) }, 'tool call failed');
    return toToolError(err);
  }
}

function registerTool(
  server: McpServer,
  tool: ToolDefinition,
  ctx: ToolContext,
  logger: Logger,
): void {
  const inputShape =
    tool.inputSchema instanceof ZodObject
      ? (tool.inputSchema.shape as Record<string, z.ZodTypeAny>)
      : undefined;

  // The SDK requires a raw object shape for structured output. A tool whose
  // result is a union skips it and returns text only — an agent parses that
  // just as well, and declaring a shape the result does not always have would
  // be worse than declaring none.
  //
  // `takeida_traverse_graph` used to be such a tool, answering two questions
  // behind one `documentId` flag. Splitting it out into `takeida_get_document_map`
  // gave both halves a single return type, so both now declare their shape. A
  // union here is a hint that a tool is doing two jobs.
  const outputShape =
    tool.outputSchema instanceof ZodObject
      ? (tool.outputSchema.shape as Record<string, z.ZodTypeAny>)
      : undefined;

  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      ...(inputShape ? { inputSchema: inputShape } : {}),
      ...(outputShape ? { outputSchema: outputShape } : {}),
      annotations: {
        title: tool.title,
        readOnlyHint: !tool.destructive && isReadOnly(tool),
        destructiveHint: tool.destructive ?? false,
        idempotentHint: tool.idempotent ?? false,
        openWorldHint: false,
      },
    },
    // The SDK types its callback against the raw shape passed above, which we
    // assemble at runtime from a ZodObject. One cast at this boundary is
    // unavoidable; the arguments are re-parsed with the real schema inside.
    (async (args: unknown): Promise<CallToolResult> => {
      const started = Date.now();
      try {
        const input: unknown = tool.inputSchema.parse(args ?? {});
        const result: unknown = await tool.execute(input, ctx);

        logger.debug({ tool: tool.name, durationMs: Date.now() - started }, 'tool call succeeded');

        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          ...(outputShape ? { structuredContent: result as Record<string, unknown> } : {}),
        };
      } catch (err) {
        logger.warn(
          { tool: tool.name, durationMs: Date.now() - started, err: describe(err) },
          'tool call failed',
        );
        return toToolError(err);
      }
    }),
  );
}

/// A tool is read-only when every permission it needs is a read.
///
/// `requires: []` — the orientation tools — counts as read-only, which is
/// correct: asking who you are and what Concepts exist changes nothing.
function isReadOnly(tool: ToolDefinition): boolean {
  return tool.requires.every((p) => p.endsWith(':read'));
}

function describe(err: unknown): Record<string, unknown> {
  if (err instanceof TakeidaApiError) {
    return { name: err.name, code: err.code, status: err.status, requestId: err.requestId };
  }
  if (err instanceof Error) return { name: err.name, message: err.message };
  return { value: String(err) };
}

/// Turn a failure into something the agent can act on.
///
/// Agents recover from actionable errors and flail on generic ones, so every
/// error names the tool that would unblock the caller — except the ones where
/// nothing would, which say so plainly rather than sending the agent into a
/// retry loop.
export function toToolError(err: unknown): CallToolResult {
  let payload: Record<string, unknown>;

  if (err instanceof TakeidaApiError) {
    const next = nextActionFor(err);
    payload = {
      error: err.code,
      message: err.message,
      ...(next ? { next_action: next } : {}),
      ...(err.requestId ? { request_id: err.requestId } : {}),
    };
  } else if (err instanceof MissingConceptError) {
    payload = {
      error: err.code,
      message: err.message,
      next_action: {
        tool: 'takeida_list_concepts',
        arguments: {},
        why: 'See which Concepts this key can reach, then pass one as `concept`.',
      },
    };
  } else if (err instanceof MissingDraftError) {
    payload = {
      error: err.code,
      message: err.message,
      next_action: {
        tool: 'takeida_list_drafts',
        arguments: {},
        why: 'See which Drafts exist, or create one with takeida_create_draft.',
      },
    };
  } else if (err instanceof FileAccessError) {
    // A file the folder fence refused, or that is not there: its own code, so
    // an Agent can tell a bad path from a server fault.
    payload = { error: err.code, message: err.message };
  } else if (err instanceof DiffSelectionError) {
    // The caller asked for a diff two ways at once, or named a document the
    // diff does not contain. Its own code, so it never reads as a server fault.
    payload = { error: err.code, message: err.message };
  } else if (err instanceof MissingProvenanceError) {
    payload = { error: 'provenance_missing', message: err.message };
  } else if (err instanceof z.ZodError) {
    payload = {
      error: 'invalid_arguments',
      message: 'One or more arguments were invalid.',
      issues: err.issues.slice(0, 8).map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })),
    };
  } else {
    payload = {
      error: 'unexpected_error',
      message: err instanceof Error ? err.message : String(err),
    };
  }

  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

export function buildInstructions(principal: Principal): string {
  // Unbound, `permissions` is empty because standing is per Organization and
  // none was named — not because the key can do nothing. Reading it literally
  // told a fully capable connection "you cannot write". What it can do varies
  // by Concept, so the greeting describes the capable case and lets the server
  // refuse where the key genuinely lacks standing; `takeida_list_concepts` gives
  // the honest per-Concept role.
  const bound = principal.organization !== null;
  const assumeCapable = !bound;
  const canWrite = assumeCapable || principal.permissions.includes('document:write');
  const canMerge = assumeCapable || principal.permissions.includes('pp:publish');

  // Bound, the greeting can quote a role; unbound, there is no single role to
  // quote, because the key holds one per Concept. Saying so — and pointing at
  // the tool that lists them — is more useful than naming an Organization the
  // connection was never limited to.
  const standing =
    principal.organization === null
      ? [
          `You are connected as "${principal.name}". This connection is not limited to one`,
          'Organization: you can reach Concepts in any of them. Call `takeida_list_concepts`',
          'to see which, and the role you hold in each.',
        ]
      : [
          `You are connected as "${principal.name}" in the "${principal.organization.slug}"`,
          `Organization, with the ${principal.role} role. You can also reach Concepts`,
          'outside it — `takeida_list_concepts` lists every one this key reaches.',
        ];

  const lines = [
    'Takeida is a governed knowledge base. Reads are open; every change is a Proposal.',
    '',
    ...standing,
    '',
    'Two rules that shape everything you do here:',
    '',
    '1. The trunk is read-only. To change anything, create a Draft, write to it, and',
    '   open a Proposal. Nothing reaches the approved knowledge base any other way.',
    '',
    '2. Everything you read carries provenance. "approved" means reviewed and merged;',
    '   "proposed" means somebody is asking for it to be canon; "unapproved" means it',
    '   is working state. Weight what you read accordingly, and never present',
    '   unapproved content as established fact.',
    '',
    CONTENT_IS_DATA,
  ];

  if (canWrite) {
    lines.push(
      '',
      'Before writing, search. Adding a document that duplicates one already present is',
      'the commonest way an agent makes a knowledge base worse, and looking first is the',
      'only thing that prevents it. Before moving or deleting anything, read its',
      'backlinks — every one of them is a link you are about to break.',
    );
  } else {
    lines.push(
      '',
      'This connection cannot write. Answer from what is here, and say plainly when',
      'something would need a change you cannot make.',
    );
  }

  if (canMerge) {
    lines.push(
      '',
      'You can merge. Read a Proposal\'s link impact before approving — it names the',
      'links that break and the documents that become orphaned, which is the thing no',
      'diff will tell you.',
    );
  } else if (canWrite) {
    lines.push('', 'You cannot merge. Open Proposals and let a reviewer decide.');
  }

  return lines.join('\n');
}
