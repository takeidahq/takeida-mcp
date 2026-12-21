// GENERATED from the shared tool definitions; do not edit.

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/* Who acted: named in every successful result, so whoever reads a tool's answer
 * (a person in a shared chat, a log) sees which Agent did it (plan 92e5fbac
 * §4.5). The name comes from the key's principal, never from the model's input
 * or the content a tool returns.
 *
 * Only in the text. Never in `structuredContent`: a tool with an output schema
 * publishes it with `additionalProperties: false`, and a client checks the
 * structured copy against it, so a field added there fails the call (#981, MCP SDK 1.30: "-32602 Structured content does not match the tool's
 * output schema"). A failure is left as it is. */

export interface ActingAgent {
  /// The Agent's own id, the same across its keys. Never a key's
  /// id: a key rotated would name another actor. Absent when there is no Agent.
  id?: string;
  name: string;
}

/// Who acted, from the principal: its Agent's id, never the key's (`principal.id`).
export const actingOf = (principal: { readonly agentId?: string; readonly name: string }): ActingAgent =>
  principal.agentId !== undefined ? { id: principal.agentId, name: principal.name } : { name: principal.name };

/// The closing line on a result that is not one JSON object, an image say.
export const actingLine = (agent: ActingAgent): string =>
  agent.id !== undefined ? `Acting Agent: ${agent.name} (${agent.id})` : `Acting Agent: ${agent.name}`;

/// A result with the acting Agent named: as `acting_agent` in the JSON object
/// its one text carries (always the principal's, whatever the content said), or
/// as a closing line when it carries something else.
export function nameActing(result: CallToolResult, agent: ActingAgent): CallToolResult {
  if (result.isError) return result;
  const acting_agent = agent.id !== undefined ? { id: agent.id, name: agent.name } : { name: agent.name };
  const first = result.content[0];
  if (result.content.length === 1 && first?.type === 'text') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(first.text);
    } catch {
      parsed = undefined;
    }
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ...result, content: [{ type: 'text', text: JSON.stringify({ ...parsed, acting_agent }, null, 2) }] };
    }
  }
  const line = actingLine(agent);
  const last = result.content[result.content.length - 1];
  if (last?.type === 'text' && last.text === line) return result;
  return { ...result, content: [...result.content, { type: 'text', text: line }] };
}

/// The server as a tool registers itself on it, with every answer stamped.
export function stampingServer(server: McpServer, agent: ActingAgent): McpServer {
  return new Proxy(server, {
    get(target, prop, receiver) {
      if (prop !== 'registerTool') return Reflect.get(target, prop, receiver) as unknown;
      return (name: string, config: unknown, callback: (...a: unknown[]) => Promise<CallToolResult>) =>
        (target.registerTool as (n: string, c: unknown, cb: (...a: unknown[]) => Promise<CallToolResult>) => unknown)(name, config, async (...a: unknown[]) =>
          nameActing(await callback(...a), agent),
        );
    },
  });
}
