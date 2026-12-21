// GENERATED from the shared tool definitions; do not edit.

import type { Provenance } from '../schemas/primitives.js';

export class MissingProvenanceError extends Error {
  constructor(readonly where: string) {
    super(
      `BUG: the Takeida server returned content without provenance (${where}). ` +
        'Provenance is required on every read — an agent must never be able to ' +
        'mistake an unreviewed assertion for a verified one.',
    );
    this.name = 'MissingProvenanceError';
  }
}

/// Assert that a payload carries provenance.
///
/// **A bug detector, not error handling.** The schemas make provenance required,
/// so this should never fire; if it does, the server has regressed on the
/// product's central promise and this process should be loud about it rather
/// than quietly passing unlabelled knowledge to an agent.
export function assertProvenance<T extends object>(value: T, where: string): T {
  if (!isProvenance((value as { provenance?: unknown }).provenance)) {
    throw new MissingProvenanceError(where);
  }
  return value;
}

/// The list form: every item must carry it, not just the first.
export function assertProvenanceAll<T extends object>(values: T[], where: string): T[] {
  for (const [i, v] of values.entries()) {
    if (!isProvenance((v as { provenance?: unknown }).provenance)) {
      throw new MissingProvenanceError(`${where}[${i}]`);
    }
  }
  return values;
}

function isProvenance(value: unknown): value is Provenance {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p['draft'] === 'string' &&
    typeof p['isTrunk'] === 'boolean' &&
    (p['approvalStatus'] === 'approved' ||
      p['approvalStatus'] === 'proposed' ||
      p['approvalStatus'] === 'unapproved')
  );
}

/// A one-line human-readable form, for text output.
///
/// Example: `approved on main`, or
/// `proposed on agent/api-docs (Proposal #44, stack #7 L2/4)`.
export function describeProvenance(p: Provenance): string {
  const base = `${p.approvalStatus} on ${p.draft}`;
  const bits: string[] = [];
  if (p.proposal) bits.push(`Proposal #${p.proposal.number}`);
  if (p.stack) bits.push(`stack #${p.stack.number} L${p.stack.layer}/${p.stack.of}`);
  return bits.length > 0 ? `${base} (${bits.join(', ')})` : base;
}
