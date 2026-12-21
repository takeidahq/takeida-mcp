import { describe, expect, it } from 'vitest';
import { TakeidaApiError, nextActionFor } from '../src/client/errors.js';
import { ALL_TOOLS } from '../src/registry.js';
import { inputJsonSchema } from './helpers/schema.js';

/* A Concept is named by its identifier, and an agent is told so twice: on the
 * argument, and when it gets it wrong. */

describe('the concept argument', () => {
  it('says it is the identifier, on every tool that takes one', () => {
    const taking = ALL_TOOLS.filter((tool) => 'concept' in inputJsonSchema(tool).properties);
    expect(taking.length).toBeGreaterThan(20);
    for (const tool of taking) {
      const described = inputJsonSchema(tool).properties.concept?.description ?? '';
      expect(described, tool.name).toContain('identifier');
      expect(described, tool.name).toContain('Never its slug');
    }
  });

  it('a missing Concept points at the Concepts; a missing document at the documents; a missing skill at the skills', () => {
    const missing = (message: string) => new TakeidaApiError(404, 'not_found', message, null, null, []);
    expect(nextActionFor(missing('No such Concept'))?.tool).toBe('takeida_list_concepts');
    expect(nextActionFor(missing('No such document'))?.tool).toBe('takeida_list_documents');
    expect(nextActionFor(missing('No skill called nope on main here'))?.tool).toBe('takeida_list_skills');
    // A skill whose name contains "concept" is still a missing skill.
    expect(nextActionFor(missing('No skill called concept-review on main here'))?.tool).toBe('takeida_list_skills');
    // A missing document whose path names a SKILL.md is still a missing document.
    expect(nextActionFor(missing('No such document: agentic-team/skills/x/SKILL.md'))?.tool).toBe('takeida_list_documents');
  });
});
