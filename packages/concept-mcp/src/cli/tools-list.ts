#!/usr/bin/env node
/// Print the tools this API key would expose, and exit.
///
/// The fastest way to confirm an agent got the credential you intended:
///
///   TAKEIDA_API_KEY=$AGENT_KEY pnpm tools:list
///
/// A tool listed as not registered is one the key lacks a permission for, which
/// is the answer to almost every "why did the agent not do that" question.
import { EnvError, loadEnv } from '../env.js';
import { createLogger } from '../logger.js';
import { startup, StartupError } from '../startup.js';
import { selectTools, TOOL_GROUPS } from '../registry.js';

async function main(): Promise<void> {
  let env;
  try {
    env = loadEnv();
  } catch (err) {
    process.stderr.write(err instanceof EnvError ? `${err.message}\n` : `${String(err)}\n`);
    process.exit(1);
  }

  const logger = createLogger({ TAKEIDA_LOG_LEVEL: 'error' });

  try {
    const { principal, client } = await startup(env, logger);
    const selected = new Set(selectTools(principal).map((t) => t.name));

    const out: string[] = [
      '',
      `principal    ${principal.name} (${principal.type})`,
      // "(any)" rather than blank: an unbound connection reaches Concepts in
      // every Organization, so the absence is a capability, not a gap.
      `role         ${principal.role ?? '(per Concept — see takeida_list_concepts)'}`,
      `organization ${principal.organization?.slug ?? '(any)'}`,
      `concept      ${env.TAKEIDA_CONCEPT ?? '(none)'}`,
      `draft        ${env.TAKEIDA_DEFAULT_DRAFT ?? '(trunk)'}`,
      '',
    ];

    for (const group of TOOL_GROUPS) {
      const included = group.tools.filter((t) => selected.has(t.name));
      const excluded = group.tools.filter((t) => !selected.has(t.name));
      out.push(`${group.name}  (${included.length}/${group.tools.length})`);
      for (const t of included) out.push(`  + ${t.name}`);
      for (const t of excluded) out.push(`  - ${t.name}  — not registered`);
      out.push('');
    }

    out.push(`total registered: ${selected.size}`);
    process.stdout.write(`${out.join('\n')}\n`);
    await client.close();
  } catch (err) {
    if (err instanceof StartupError) {
      process.stderr.write(`\n${err.message}\n  ${err.hint}\n`);
    } else {
      process.stderr.write(`${String(err)}\n`);
    }
    process.exit(1);
  }
}

void main();
