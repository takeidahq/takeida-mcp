import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { ALL_TOOLS } from '../src/registry.js';
import { DocumentPath, DraftName } from '../src/schemas/primitives.js';

/* The server's input limits, mirrored so an agent is told at the tool rather
 * than by a 400 after the call. Each is tested at the edge: the longest value
 * accepted, and one past it. */

const s = (n: number, c = 'a') => c.repeat(n);

const field = (tool: string, name: string): z.ZodTypeAny => {
  const found = ALL_TOOLS.find((t) => t.name === tool);
  if (!found) throw new Error(`no tool ${tool}`);
  const shape = (found.inputSchema as z.ZodObject).shape as Record<string, z.ZodTypeAny>;
  const f = shape[name];
  if (!f) throw new Error(`${tool} has no input ${name}`);
  return f;
};
const ok = (schema: z.ZodTypeAny, v: unknown) => schema.safeParse(v).success;

describe('limits the tools enforce before calling the server', () => {
  it('a new Draft name is at most 120 characters', () => {
    const name = field('takeida_create_draft', 'name');
    expect(ok(name, `agent/${s(114)}`)).toBe(true);
    expect(ok(name, `agent/${s(115)}`)).toBe(false);
  });

  it('a Proposal title is 1–256 characters', () => {
    const title = field('takeida_open_proposal', 'title');
    expect(ok(title, s(256))).toBe(true);
    expect(ok(title, s(257))).toBe(false);
    expect(ok(title, '')).toBe(false);
  });

  for (const tool of ['takeida_write_document', 'takeida_move_document']) {
    it(`${tool} holds a folder name to 40 characters`, () => {
      const path = field(tool, 'path');
      expect(ok(path, `${s(40)}/a.md`)).toBe(true);
      expect(ok(path, `${s(41)}/a.md`)).toBe(false);
    });

    it(`${tool} refuses a path past 10 folders or a name past 50 characters`, () => {
      const path = field(tool, 'path');
      expect(ok(path, `${'f/'.repeat(10)}n.md`)).toBe(true);
      expect(ok(path, `${'f/'.repeat(11)}n.md`)).toBe(false);
      // Counted without `.md`.
      expect(ok(path, `Notes/${s(50)}.md`)).toBe(true);
      expect(ok(path, `Notes/${s(51)}.md`)).toBe(false);
    });
  }

  it('still parses what already exists — the response schemas keep the old bounds', () => {
    // A Draft named, or a document placed, before the server tightened these
    // must still read back; refusing it on the way OUT would fail the tool.
    expect(ok(DraftName, `agent/${s(194)}`)).toBe(true);
    expect(ok(DocumentPath, `${'f/'.repeat(15)}${s(300)}.md`)).toBe(true);
  });
});

describe('inputs zod alone would not bound (GHSA-mrhx follow-up)', () => {
  const keys = (n: number, v: unknown = 1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, v]));

  it('frontmatter is at most 500 properties, each list at most 1 000 values', () => {
    const fm = field('takeida_write_document', 'frontmatter');
    expect(ok(fm, keys(500))).toBe(true);
    expect(ok(fm, keys(501))).toBe(false);
    expect(ok(fm, { tags: new Array(1_000).fill('a') })).toBe(true);
    expect(ok(fm, { tags: new Array(1_001).fill('a') })).toBe(false);
    expect(ok(fm, { [s(201)]: 1 })).toBe(false);
  });

  it('one frontmatter value is a list of at most 1 000', () => {
    const value = field('takeida_manage_frontmatter', 'value');
    expect(ok(value, new Array(1_000).fill(1))).toBe(true);
    expect(ok(value, new Array(1_001).fill(1))).toBe(false);
  });
});
