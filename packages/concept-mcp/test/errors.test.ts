import { describe, expect, it } from 'vitest';
import { TakeidaApiError, nextActionFor } from '../src/client/errors.js';
import { toToolError } from '../src/server.js';

function apiError(code: string, status = 409): TakeidaApiError {
  return new TakeidaApiError(status, code, `${code} occurred`, 'req_abc123', null, []);
}

function payloadOf(result: { content: { type: string; text?: string }[] }) {
  const first = result.content[0];
  if (!first?.text) throw new Error('expected text content');
  return JSON.parse(first.text) as Record<string, unknown>;
}

describe('guided errors', () => {
  describe('nextActionFor', () => {
    it('points a write against the trunk at creating a Draft', () => {
      const next = nextActionFor(apiError('trunk_is_protected'));
      expect(next?.tool).toBe('takeida_create_draft');
      expect(next?.why).toMatch(/draft/i);
    });

    it('points a Concept that requires review at creating a Draft', () => {
      expect(nextActionFor(apiError('direct_entry_disabled'))?.tool).toBe('takeida_create_draft');
    });

    it('points a version conflict at re-reading the document', () => {
      expect(nextActionFor(apiError('version_conflict'))?.tool).toBe('takeida_get_document');
    });

    it('points a merge conflict at the Proposal, where the conflicts are reported', () => {
      expect(nextActionFor(apiError('merge_conflict'))?.tool).toBe('takeida_get_proposal');
    });

    it('points an unmergeable Proposal at reading blockedBy rather than retrying', () => {
      const next = nextActionFor(apiError('not_mergeable'));
      expect(next?.tool).toBe('takeida_get_proposal');
      expect(next?.why).toMatch(/retrying will not/i);
    });

    it('points a drifted base at updating the Draft from it', () => {
      expect(nextActionFor(apiError('stack_drifted'))?.tool).toBe(
        'takeida_update_draft_from_base',
      );
    });

    it('points a taken path at patching the document that is already there', () => {
      expect(nextActionFor(apiError('path_taken'))?.tool).toBe('takeida_patch_document');
    });

    it('points a malformed query at explain', () => {
      expect(nextActionFor(apiError('unparseable_query'))?.tool).toBe('takeida_explain_query');
    });

    it.each(['insufficient_role', 'human_only_action', 'agent_forbidden_action'])(
      'offers nothing for %s',
      (code) => {
        // No tool here would change the answer. Naming one would send the agent
        // into a retry loop chasing authority it will never hold.
        expect(nextActionFor(apiError(code, 403))).toBeNull();
      },
    );

    it('offers nothing for an unrecognised code', () => {
      expect(nextActionFor(apiError('something_new'))).toBeNull();
    });

    it('only ever names tools this adapter actually registers', async () => {
      // A guidance entry pointing at a deleted tool would be worse than none:
      // the agent would call something that does not exist.
      const { ALL_TOOLS } = await import('../src/registry.js');
      const registered = new Set(ALL_TOOLS.map((t) => t.name));

      const codes = [
        'trunk_is_protected',
        'direct_entry_disabled',
        'version_conflict',
        'merge_conflict',
        'not_mergeable',
        'stack_drifted',
        'path_taken',
        'draft_exists',
        'unparseable_query',
        'unsafe_regex',
        'draft_out_of_scope',
        'concept_out_of_scope',
        'not_found',
      ];

      for (const code of codes) {
        const next = nextActionFor(apiError(code));
        expect(next, `${code} should have guidance`).not.toBeNull();
        expect(registered, `${code} names ${next?.tool}`).toContain(next?.tool);
      }
    });
  });

  describe('toToolError', () => {
    it('renders an api error with its code, message, guidance and request id', () => {
      const payload = payloadOf(toToolError(apiError('trunk_is_protected')));
      expect(payload['error']).toBe('trunk_is_protected');
      expect(payload['request_id']).toBe('req_abc123');
      expect(payload['next_action']).toMatchObject({ tool: 'takeida_create_draft' });
    });

    it('omits next_action when there is nothing to suggest', () => {
      const payload = payloadOf(toToolError(apiError('insufficient_role', 403)));
      expect(payload).not.toHaveProperty('next_action');
      expect(payload['error']).toBe('insufficient_role');
    });

    it('marks every error result with isError', () => {
      expect(toToolError(apiError('merge_conflict')).isError).toBe(true);
      expect(toToolError(new Error('boom')).isError).toBe(true);
    });

    it('never leaks a key or a token into an error payload', () => {
      const err = new TakeidaApiError(401, 'unauthenticated', 'Invalid credentials', 'req_1', null, []);
      const text = JSON.stringify(toToolError(err));
      expect(text).not.toMatch(/tkd_(live|test|dev)_/);
      expect(text.toLowerCase()).not.toContain('bearer');
    });
  });

  describe('retryability', () => {
    it.each([500, 502, 503, 408, 429])('treats %i as retryable', (status) => {
      expect(new TakeidaApiError(status, 'x', 'x', null, null, []).retryable).toBe(true);
    });

    it.each([400, 401, 403, 404, 409, 422])('treats %i as final', (status) => {
      // A 409 version conflict is information for the agent, not a blip.
      expect(new TakeidaApiError(status, 'x', 'x', null, null, []).retryable).toBe(false);
    });
  });

  describe('parsing a server error body', () => {
    it('reads code, detail, requestId and nextAction from problem details', async () => {
      const err = await TakeidaApiError.from(
        409,
        JSON.stringify({
          code: 'merge_conflict',
          detail: 'Two edits to the same paragraph.',
          requestId: 'req_xyz',
          nextAction: 'GET /v1/agent/c/kb/proposals/44/conflicts',
        }),
      );
      expect(err.code).toBe('merge_conflict');
      expect(err.message).toBe('Two edits to the same paragraph.');
      expect(err.requestId).toBe('req_xyz');
      expect(err.serverNextAction).toBe('GET /v1/agent/c/kb/proposals/44/conflicts');
    });

    it('carries field-level validation detail through', async () => {
      const err = await TakeidaApiError.from(
        400,
        JSON.stringify({
          code: 'validation_failed',
          errors: [{ path: 'path', message: 'must be relative to the Concept root' }],
        }),
      );
      expect(err.fieldErrors).toEqual([
        { path: 'path', message: 'must be relative to the Concept root' },
      ]);
    });

    it('survives a non-JSON error body without losing the status', async () => {
      const err = await TakeidaApiError.from(502, '<html>bad gateway</html>');
      expect(err.status).toBe(502);
      expect(err.code).toBe('internal');
      expect(err.retryable).toBe(true);
    });
  });
});
