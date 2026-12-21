import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.js';
import { startup, StartupError } from '../src/startup.js';

/* Who the key is, as the server really answers GET /v1/agent/me: an Agent key
 * is the key (`API_KEY`), with its Agent beside it in `agent`. */

const logger = pino({ level: 'silent' });
const env = loadEnv({ TAKEIDA_API_KEY: 'tkd_live_x', TAKEIDA_SERVER_URL: 'https://takeida.test' });
// Placeholder ids, not real ones: no key or secret is in this test.
const KEY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AGENT = '11111111-1111-4111-8111-111111111111';

// The dev server's answer for an Agent key, as it is (2026-11-18).
const agentKeyMe = {
  principal: { type: 'API_KEY', id: KEY_ID, name: 'Painter', email: null, username: null, avatar: null, picture: null },
  agent: { id: AGENT, name: 'Painter', slug: 'painter', description: null },
  organization: null,
  role: null,
  permissions: [],
  features: {},
  nav: null,
  sync: null,
  onboarding: null,
};

const answering = (body: unknown) => (url: string) => {
  expect(new URL(url).pathname).toBe('/v1/agent/me');
  return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify(body)) });
};

describe('startup', () => {
  it('takes an Agent key as the server answers it: API_KEY, with its Agent', async () => {
    const { principal, client } = await startup(env, logger, answering(agentKeyMe));
    expect(principal).toMatchObject({ type: 'API_KEY', id: KEY_ID, name: 'Painter' });
    await client.close();
  });

  it('still takes a principal typed AGENT', async () => {
    const { principal, client } = await startup(env, logger, answering({ ...agentKeyMe, principal: { ...agentKeyMe.principal, type: 'AGENT' }, agent: null }));
    expect(principal.type).toBe('AGENT');
    await client.close();
  });

  it('refuses a key with no Agent, a person’s own', async () => {
    const err = await startup(env, logger, answering({ ...agentKeyMe, agent: null })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StartupError);
    expect((err as StartupError).message).toBe('This key does not belong to an Agent.');
  });
});
