import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolRequestSchema, type CallToolRequest, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { nameActing, stampingServer, type ActingAgent } from './acting.js';

/* Sections, and listing tools only when they are wanted.
 *
 * Forty-odd tool definitions are several thousand tokens a model pays before
 * it has read a word of the task, and most conversations use five of them. So
 * the surface is cut into a handful of SECTIONS, and in `deferred` mode only
 * a few tools are listed up front: the ones that say where you are, one that
 * lists a section's tools with their full schemas, and one that runs any tool
 * by name. Everything stays reachable; it is described when asked for.
 *
 * This is the pattern large servers have settled on — GitHub's dynamic
 * toolsets, Speakeasy's search / describe / execute — in the form that works
 * on EVERY client. The alternative, enabling a toolset and announcing
 * `tools/list_changed`, depends on the client honouring that notification,
 * and a connector cannot assume it does. Listing and calling through two
 * ordinary tools assumes nothing.
 *
 * `all` mode lists every tool directly, for a client that does its own tool
 * search and wants the definitions themselves.
 */

export type ToolListing = 'deferred' | 'all';

/// One tool as a section holds it: how to describe it, how to list it
/// directly, and how to run it by name. Built by whoever owns the tool's
/// context, so tools with different contexts sit in one list.
export interface SectionTool {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  readOnly: boolean;
  destructive: boolean;
  /// List it on the server as a tool in its own right.
  register(server: McpServer): void;
  /// Run it with arguments not yet validated.
  run(args: unknown): Promise<CallToolResult>;
}

export interface Section {
  name: string;
  /// One line: what the section is for, and when to open it.
  summary: string;
  tools: SectionTool[];
  /// Listed up front even in `deferred` mode.
  alwaysListed?: boolean;
}

export const LIST_TOOLS = 'takeida_list_tools';
export const USE_TOOL = 'takeida_use_tool';

export interface Mounted {
  /// Tools listed to the client directly.
  listed: string[];
  /// Tools reachable only through `takeida_list_tools` and `takeida_use_tool`.
  deferred: string[];
}

const text = (payload: unknown, isError = false): CallToolResult => ({
  ...(isError ? { isError: true } : {}),
  content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
});

/// A tool's arguments as JSON Schema, for a model to fill in.
export function schemaOf(tool: SectionTool): unknown {
  const { $schema: _dropped, ...schema } = z.toJSONSchema(tool.inputSchema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  return schema;
}

/// Put the sections on a server. Empty sections are dropped: a section this
/// key can do nothing in is not offered.
/// Who acted: named in every successful result (acting.ts, generated from
/// the shared tool definitions).
export { actingOf, nameActing, type ActingAgent } from './acting.js';

export function mountSections(server: McpServer, all: readonly Section[], listing: ToolListing, acting?: ActingAgent): Mounted {
  const stamped = (t: SectionTool): SectionTool =>
    acting === undefined
      ? t
      : { ...t, register: (srv) => t.register(stampingServer(srv, acting)), run: async (args) => nameActing(await t.run(args), acting) };
  const sections = all.filter((s) => s.tools.length > 0).map((s) => ({ ...s, tools: s.tools.map(stamped) }));
  const byName = new Map(sections.flatMap((s) => s.tools.map((t) => [t.name, t] as const)));

  if (listing === 'all') {
    for (const tool of byName.values()) tool.register(server);
    return { listed: [...byName.keys()], deferred: [] };
  }

  const listed: string[] = [];
  for (const s of sections.filter((x) => x.alwaysListed)) {
    for (const tool of s.tools) {
      tool.register(server);
      listed.push(tool.name);
    }
  }
  const upFront = new Set(listed);
  const names = sections.map((s) => s.name);

  server.registerTool(
    LIST_TOOLS,
    {
      title: 'List tools',
      description:
        'The tools this connection has, by section. Most are not listed up front: call this with no ' +
        'arguments to see every section and the names of its tools, then with `section` to get those tools ' +
        'in full — what each does and the exact arguments it takes — or with `tool` for one. Run any of them ' +
        `with ${USE_TOOL}. Sections: ${sections.map((s) => `${s.name} (${s.summary})`).join('; ')}.`,
      inputSchema: {
        section: z.string().optional().describe(`One of: ${names.join(', ')}.`),
        tool: z.string().optional().describe('One tool’s name, to get just that tool in full.'),
      },
      annotations: { title: 'List tools', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args: { section?: string | undefined; tool?: string | undefined }): Promise<CallToolResult> => {
      const describe = (t: SectionTool) => ({
        name: t.name,
        title: t.title,
        description: t.description,
        read_only: t.readOnly,
        ...(t.destructive ? { destructive: true } : {}),
        ...(upFront.has(t.name) ? { listed: true } : { call_with: USE_TOOL }),
        arguments: schemaOf(t),
      });
      if (args.tool) {
        const found = byName.get(args.tool);
        if (!found) return text({ error: 'unknown_tool', message: `No tool named "${args.tool}".`, sections: names }, true);
        return text(describe(found));
      }
      if (args.section) {
        const section = sections.find((s) => s.name === args.section);
        if (!section) return text({ error: 'unknown_section', message: `No section named "${args.section}".`, sections: names }, true);
        return text({ section: section.name, summary: section.summary, tools: section.tools.map(describe) });
      }
      return text({
        sections: sections.map((s) => ({ name: s.name, summary: s.summary, tools: s.tools.map((t) => t.name) })),
        next: `Call ${LIST_TOOLS} with a section to get its tools’ arguments, then ${USE_TOOL} to run one.`,
      });
    },
  );

  server.registerTool(
    USE_TOOL,
    {
      title: 'Use a tool',
      description:
        `Run any tool by name, with its arguments — the way to reach a tool ${LIST_TOOLS} describes but which ` +
        'is not listed up front. It behaves exactly as the tool itself would: the same checks, the same ' +
        `answer, the same errors. Get the arguments from ${LIST_TOOLS} first; guessing them wastes a turn.`,
      inputSchema: {
        name: z.string().describe(`The tool’s name, as ${LIST_TOOLS} gives it.`),
        arguments: z
          .record(z.string().max(200), z.unknown())
          .refine((r) => Object.keys(r).length <= 100, 'At most 100 arguments')
          .optional()
          .describe('The tool’s own arguments, as an object.'),
      },
      // What it does depends on the tool it runs, so it claims nothing.
      annotations: { title: 'Use a tool', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args: { name: string; arguments?: Record<string, unknown> | undefined }): Promise<CallToolResult> => {
      // A model that read "takeida_use_tool" as the tool to use, and nested its
      // own name inside, is asking for the tool it names.
      const nested = args.name === USE_TOOL && typeof args.arguments?.name === 'string' ? (args.arguments as { name: string; arguments?: Record<string, unknown> }) : null;
      const name = nested ? nested.name : args.name;
      const tool = byName.get(name);
      if (!tool) return unknownTool(name, byName, names);
      return routeNextActions(await tool.run((nested ? nested.arguments : args.arguments) ?? {}), deferredNames);
    },
  );

  const deferredNames = new Set([...byName.keys()].filter((n) => !upFront.has(n)));
  acceptDirectCalls(server, byName, deferredNames, names);
  return { listed: [...listed, LIST_TOOLS, USE_TOOL], deferred: [...deferredNames] };
}

/* A deferred tool called by its own name.
 *
 * In `deferred` mode most tools are not listed, and a model that reads a tool's
 * name — in the instructions, in another tool's description, in a
 * `next_action` — calls it by that name. The SDK answered "MCP error -32602:
 * Tool X not found", and the model concluded the tool did not exist. Every
 * tool here is reachable, so the call runs: the same tool, the same checks, as
 * through takeida_use_tool. (A client that refuses unlisted names itself never
 * sends the call; for that one, the instructions and every `next_action` say
 * how to reach the tool.)
 *
 * The handler replaces the SDK's own, which every tool registered so far was
 * routed through; a name this server did not mount falls through to it. */
function acceptDirectCalls(server: McpServer, byName: ReadonlyMap<string, SectionTool>, deferred: ReadonlySet<string>, sections: string[]): void {
  type Handler = (request: CallToolRequest, extra: unknown) => Promise<unknown>;
  const handlers = (server.server as unknown as { _requestHandlers?: Map<string, Handler> })._requestHandlers;
  const sdkCall = handlers?.get('tools/call');
  if (!sdkCall) return;
  server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const name = request.params.name;
    if (deferred.has(name)) return routeNextActions(await byName.get(name)!.run(request.params.arguments ?? {}), deferred);
    if (name === LIST_TOOLS || name === USE_TOOL) return (await sdkCall(request, extra)) as CallToolResult;
    if (byName.has(name)) return routeNextActions((await sdkCall(request, extra)) as CallToolResult, deferred);
    return unknownTool(name, byName, sections);
  });
}

/// Names that look like the one asked for: shared words, or a near spelling.
function nearNames(name: string, byName: ReadonlyMap<string, SectionTool>): string[] {
  const words = name
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter((w) => w.length > 2 && w !== 'takeida' && w !== 'design');
  const scored = [...byName.keys()].map((n) => {
    const own = n.toLowerCase().split('_');
    return { n, score: words.filter((w) => own.some((o) => o.startsWith(w) || w.startsWith(o))).length };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.n.localeCompare(b.n))
    .slice(0, 5)
    .map((s) => s.n);
}

function unknownTool(name: string, byName: ReadonlyMap<string, SectionTool>, sections: string[]): CallToolResult {
  const near = nearNames(name, byName);
  return text(
    {
      error: 'unknown_tool',
      message: `No tool named "${name}".${near.length > 0 ? ` Did you mean ${near.map((n) => `"${n}"`).join(', ')}?` : ''}`,
      ...(near.length > 0 ? { did_you_mean: near } : {}),
      next_action: { tool: LIST_TOOLS, why: 'See the tools there are, by section, and run one with takeida_use_tool.' },
      sections,
    },
    true,
  );
}

/// A `next_action` naming a deferred tool says how to reach it: through
/// takeida_use_tool, with the arguments it gave. A model that cannot see the
/// tool in its list would otherwise call it by name and be told it is not there.
function routeNextActions(result: CallToolResult, deferred: ReadonlySet<string>): CallToolResult {
  if (deferred.size === 0) return result;
  let changed = false;
  const content = result.content.map((c) => {
    if (c.type !== 'text' || !c.text.includes('next_action')) return c;
    let payload: unknown;
    try {
      payload = JSON.parse(c.text);
    } catch {
      return c;
    }
    const next = (payload as { next_action?: { tool?: unknown; arguments?: unknown } } | null)?.next_action;
    if (!next || typeof next.tool !== 'string' || !deferred.has(next.tool)) return c;
    changed = true;
    const via = { tool: USE_TOOL, arguments: { name: next.tool, ...(next.arguments ? { arguments: next.arguments } : {}) } };
    return { ...c, text: JSON.stringify({ ...(payload as object), next_action: { ...next, call_with: via } }, null, 2) };
  });
  return changed ? { ...result, content } : result;
}

/// The paragraph that tells a model the sections exist. Without it, a model
/// sees four tools and concludes that is all there is.
export function sectionsNote(sections: readonly Section[], listing: ToolListing): string[] {
  const live = sections.filter((s) => s.tools.length > 0);
  if (listing === 'all' || live.length === 0) return [];
  return [
    '',
    `Only a few tools are listed up front. There are ${live.reduce((n, s) => n + s.tools.length, 0)} in all, in sections:`,
    ...live.map((s) => `  - ${s.name}: ${s.summary} (${s.tools.length})`),
    `Call ${LIST_TOOLS} with a section to see its tools and their arguments, and ${USE_TOOL} to run one.`,
    `Every tool named in these instructions, in a tool's description or in an answer's next_action exists, even when`,
    `it is not in your tool list: run it as ${USE_TOOL} { name: "<tool>", arguments: { … } }. A tool missing from your`,
    `list is a deferred one, never one that does not exist; "not found" means it was called by name — use ${USE_TOOL}.`,
  ];
}
