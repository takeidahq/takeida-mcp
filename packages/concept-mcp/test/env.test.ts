import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from '../src/env.js';

const minimal = {
  TAKEIDA_API_KEY: 'tkd_dev_abc_secret',
  TAKEIDA_SERVER_URL: 'http://localhost:3001',
};

describe('environment', () => {
  it('accepts the minimal configuration', () => {
    const env = loadEnv(minimal);
    expect(env.TAKEIDA_MCP_MAX_RESULTS).toBe(50);
  });

  it('refuses to load without an API key', () => {
    expect(() => loadEnv({ TAKEIDA_SERVER_URL: 'http://x' })).toThrow(EnvError);
  });

  it('refuses a server URL that is not absolute', () => {
    expect(() => loadEnv({ ...minimal, TAKEIDA_SERVER_URL: 'localhost:3001' })).toThrow(EnvError);
  });

  it('names every offending variable in one message', () => {
    const err = (() => {
      try {
        loadEnv({});
        return null;
      } catch (e) {
        return e as EnvError;
      }
    })();
    expect(err?.message).toContain('TAKEIDA_API_KEY');
    // The server URL has a default (https://api.takeida.com), so only the key is missing.
    expect(err?.message).not.toContain('TAKEIDA_SERVER_URL');
  });

  it('strips a trailing slash from the server URL so paths do not double up', () => {
    expect(loadEnv({ ...minimal, TAKEIDA_SERVER_URL: 'https://x.example:3001///' }).TAKEIDA_SERVER_URL).toBe(
      'https://x.example:3001',
    );
  });

  it('carries the default Draft under its own name', () => {
    // The variable is TAKEIDA_DEFAULT_DRAFT. Nothing reads a branch-named one.
    const env = loadEnv({ ...minimal, TAKEIDA_DEFAULT_DRAFT: 'agent/notes' });
    expect(env.TAKEIDA_DEFAULT_DRAFT).toBe('agent/notes');
  });

  it('leaves the default Draft unset rather than guessing a trunk name', () => {
    // Only the server knows what a Concept calls its trunk, so an unset value
    // means "let the server decide" rather than "main".
    expect(loadEnv(minimal).TAKEIDA_DEFAULT_DRAFT).toBeUndefined();
  });

  it('rejects an out-of-range result cap rather than silently clamping', () => {
    expect(() => loadEnv({ ...minimal, TAKEIDA_MCP_MAX_RESULTS: '5000' })).toThrow(EnvError);
  });

  it('has no HTTP mode: stdio only, whatever an old setting says', () => {
    const env = loadEnv({ ...minimal, TAKEIDA_MCP_TRANSPORT: 'http', TAKEIDA_MCP_PORT: '3002' });
    expect('TAKEIDA_MCP_TRANSPORT' in env).toBe(false);
    expect('TAKEIDA_MCP_PORT' in env).toBe(false);
  });
});
