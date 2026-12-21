import { z } from 'zod';
import type { ToolDefinition } from '../../src/tools/defineTool.js';

/// A tool's arguments as an agent is shown them.
export function inputJsonSchema(tool: ToolDefinition): { properties: Record<string, { description?: string }> } {
  const schema = z.toJSONSchema(tool.inputSchema, { io: 'input', unrepresentable: 'any' }) as { properties?: Record<string, { description?: string }> };
  return { properties: schema.properties ?? {} };
}
