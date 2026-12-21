import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TakeidaClient } from '../src/client/TakeidaClient.js';

/* The key goes only where TAKEIDA_SERVER_URL says: a redirect from the server is never followed, so a 3xx can't carry
 * the Authorization header to another host (or from https down to http). Real HTTP through the real client. */

const KEY = `tkd_${'r'.repeat(28)}`;
const servers: Server[] = [];
const listen = async (handler: Parameters<typeof createServer>[1]): Promise<string> => {
  const s = createServer(handler);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

describe('redirects', () => {
  it.each([301, 302, 307, 308])('a %i from the server is not followed, and the other host never sees the key', async (status) => {
    const seenElsewhere: (string | undefined)[] = [];
    const elsewhere = await listen((req, res) => {
      seenElsewhere.push(req.headers.authorization);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    const server = await listen((_req, res) => {
      res.writeHead(status, { location: `${elsewhere}/steal` });
      res.end();
    });
    const client = new TakeidaClient({
      baseUrl: server,
      apiKey: KEY,
      logger: pino({ level: 'silent' }),
      timeoutMs: 5_000,
      retry: { attempts: 1, baseDelayMs: 1, maxDelayMs: 1, sleep: async () => {} },
    });
    await expect(client.get('/me', z.object({ ok: z.boolean() }))).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 50));
    expect(seenElsewhere).toEqual([]);
    await client.close();
  });
});
