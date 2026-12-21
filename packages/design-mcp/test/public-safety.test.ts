import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from '../src/env.js';
import { createLogger } from '../src/logger.js';
import { DEFAULT_SERVER_URL, scrubSecrets, serverUrlAllowed } from '../src/public-safety.js';

/* What the public package does with the server it talks to and the key it talks with. */

// A made-up key, low in entropy so no scanner mistakes it for a real one.
const KEY = `tkd_${'x'.repeat(28)}`;

describe('the server the key goes to', () => {
  it("defaults to Takeida's API", () => {
    expect(loadEnv({ TAKEIDA_API_KEY: KEY }).TAKEIDA_SERVER_URL).toBe(DEFAULT_SERVER_URL);
    expect(DEFAULT_SERVER_URL).toBe('https://api.takeida.com');
  });

  it('takes https anywhere, and plain http only to this machine', () => {
    for (const ok of ['https://api.takeida.com', 'https://example.org:8443', 'http://localhost:3001', 'http://127.0.0.1:3001', 'http://[::1]:3001']) {
      expect(serverUrlAllowed(ok), ok).toBe(true);
      expect(() => loadEnv({ TAKEIDA_API_KEY: KEY, TAKEIDA_SERVER_URL: ok }), ok).not.toThrow();
    }
    for (const bad of ['http://api.takeida.com', 'http://192.0.2.10:3001', 'http://localhost.example.org', 'ftp://api.takeida.com', 'https://user:secret@example.org', 'api.takeida.com']) {
      expect(serverUrlAllowed(bad), bad).toBe(false);
      expect(() => loadEnv({ TAKEIDA_API_KEY: KEY, TAKEIDA_SERVER_URL: bad }), bad).toThrow(EnvError);
    }
  });

  it('refuses to start with TLS certificate checks turned off', () => {
    expect(() => loadEnv({ TAKEIDA_API_KEY: KEY, NODE_TLS_REJECT_UNAUTHORIZED: '0' })).toThrow(/NODE_TLS_REJECT_UNAUTHORIZED/);
    expect(() => loadEnv({ TAKEIDA_API_KEY: KEY, NODE_TLS_REJECT_UNAUTHORIZED: '1' })).not.toThrow();
  });
});

describe('the key never shows', () => {
  it('scrubSecrets takes out the configured key and anything shaped like one', () => {
    expect(scrubSecrets(`fetch failed: Bearer ${KEY}`, KEY)).toBe('fetch failed: Bearer [redacted]');
    expect(scrubSecrets('an old key tkd_dev_zzz_999 in a message')).toBe('an old key tkd_[redacted] in a message');
    expect(scrubSecrets('nothing here', KEY)).toBe('nothing here');
  });

  it('an environment error never carries the key', () => {
    let said = '';
    try {
      loadEnv({ TAKEIDA_API_KEY: KEY, TAKEIDA_SERVER_URL: 'http://example.org', TAKEIDA_LOG_LEVEL: 'loud' });
    } catch (e) {
      said = (e as Error).message;
    }
    expect(said).not.toBe('');
    expect(said).not.toContain(KEY);
  });

  it('no log line carries the key, wherever it sits in what was logged', () => {
    const lines: string[] = [];
    const logger = createLogger({ TAKEIDA_LOG_LEVEL: 'info', TAKEIDA_API_KEY: KEY }, { write: (s: string) => void lines.push(s) });
    logger.info({ apiKey: KEY }, 'redacted by path');
    logger.info({ detail: `upstream said: Authorization: Bearer ${KEY}` }, 'a value no path names');
    logger.error({ err: new Error(`request with ${KEY} failed`) }, `message with ${KEY}`);
    logger.warn({ other: 'tkd_live_someone_elses_key' }, 'a key-shaped value');
    const all = lines.join('');
    expect(lines.length).toBe(4);
    expect(all).not.toContain(KEY);
    expect(all).not.toContain('tkd_live_someone_elses_key');
    expect(all).toContain('[redacted]');
  });
});
