import { describe, expect, it } from 'vitest';
import {
  assertProvenance,
  assertProvenanceAll,
  describeProvenance,
  MissingProvenanceError,
} from '../src/shaping/provenance.js';
import { DEFAULT_LIMIT, effectiveLimit, toPage } from '../src/shaping/bounds.js';
import { provenance } from './helpers/fixtures.js';

describe('provenance', () => {
  it('passes a payload that carries it', () => {
    const doc: { id: string; provenance: unknown } = { id: 'd1', provenance: provenance() };
    expect(assertProvenance(doc, 'test')).toBe(doc);
  });

  it('throws when it is missing entirely', () => {
    expect(() => assertProvenance({ id: 'd1' }, 'test')).toThrow(MissingProvenanceError);
  });

  it('throws when approvalStatus is not one of the three states', () => {
    const bad = { provenance: { ...provenance(), approvalStatus: 'maybe' } };
    expect(() => assertProvenance(bad, 'test')).toThrow(MissingProvenanceError);
  });

  it('throws when the Draft is missing, not only the status', () => {
    // The field is `draft`. A payload still naming it `branch` is a server this
    // adapter no longer speaks to, and passing it on would be worse than failing.
    const { draft: _draft, ...withoutDraft } = provenance();
    expect(() => assertProvenance({ provenance: withoutDraft }, 'test')).toThrow(
      MissingProvenanceError,
    );
  });

  it('checks every item in a list, not just the first', () => {
    const items = [
      { provenance: provenance() },
      { provenance: provenance() },
      { id: 'third-has-none' },
    ];
    expect(() => assertProvenanceAll(items, 'search')).toThrow(/search\[2\]/);
  });

  it('names where the failure happened so it is debuggable', () => {
    expect(() => assertProvenance({}, 'takeida_get_document')).toThrow(/takeida_get_document/);
  });

  describe('describeProvenance', () => {
    it('renders the plain trunk case', () => {
      expect(describeProvenance(provenance())).toBe('approved on main');
    });

    it('renders a Proposal', () => {
      expect(
        describeProvenance({
          ...provenance({ draft: 'agent/x', isTrunk: false, approvalStatus: 'proposed' }),
          proposal: { number: 44, state: 'open' },
        }),
      ).toBe('proposed on agent/x (Proposal #44)');
    });

    it('renders a stack layer so its depth is visible at a glance', () => {
      expect(
        describeProvenance({
          ...provenance({ draft: 'agent/x', isTrunk: false, approvalStatus: 'proposed' }),
          proposal: { number: 44, state: 'open' },
          stack: { number: 7, layer: 2, of: 4 },
        }),
      ).toBe('proposed on agent/x (Proposal #44, stack #7 L2/4)');
    });
  });
});

describe('bounds', () => {
  it('defaults to a modest page when nothing is requested', () => {
    expect(effectiveLimit(undefined, 50)).toBe(DEFAULT_LIMIT);
  });

  it('honours a smaller request', () => {
    expect(effectiveLimit(5, 50)).toBe(5);
  });

  it('clamps a larger request to the ceiling', () => {
    // An agent's context window is the scarcest resource here; the tool layer
    // owns this, not the caller.
    expect(effectiveLimit(500, 50)).toBe(50);
  });

  it('reports the page shape a caller needs to continue', () => {
    const page = toPage([1, 2, 3], true, 'cur_abc');
    expect(page.page).toEqual({ hasMore: true, nextCursor: 'cur_abc', returned: 3 });
  });

  it('reports a terminal page with no cursor', () => {
    expect(toPage([1], false, null).page).toEqual({
      hasMore: false,
      nextCursor: null,
      returned: 1,
    });
  });
});
