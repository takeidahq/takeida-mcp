#!/usr/bin/env node
// Proves the published @takeida/mcp stands alone: build, pack, install the tarball into an empty folder (only its
// declared npm dependencies), and run its bin there. The bundle must carry the sibling packages' code (esbuild inlines
// ../concept-mcp, ../message-mcp, ../design-mcp) and reach nothing outside the tarball.
//
//   node scripts/pack-check.mjs
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (why) => {
  process.stderr.write(`pack-check: FAIL: ${why}\n`);
  process.exit(1);
};
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

run('npm', ['run', '--silent', 'build'], pkgDir);
const bundle = readFileSync(join(pkgDir, 'dist/main.js'), 'utf8');
for (const sibling of ['concept-mcp', 'message-mcp', 'design-mcp']) {
  if (new RegExp(`from\\s+["'][^"']*${sibling}`).test(bundle)) fail(`the bundle imports ${sibling} at run time instead of carrying it`);
}

const work = mkdtempSync(join(tmpdir(), 'takeida-mcp-pack-'));
try {
  const tgz = run('npm', ['pack', '--silent', '--pack-destination', work], pkgDir).trim().split('\n').pop();
  const listed = run('tar', ['-tzf', join(work, tgz)], work).split('\n').filter(Boolean);
  for (const want of ['package/dist/main.js', 'package/README.md', 'package/LICENSE', 'package/package.json']) {
    if (!listed.includes(want)) fail(`the tarball lacks ${want}`);
  }
  const stray = listed.filter((f) => !/^package\/(dist\/|README\.md$|LICENSE$|package\.json$)/.test(f));
  if (stray.length > 0) fail(`the tarball carries more than dist, README, LICENSE and package.json: ${stray.join(', ')}`);
  run('npm', ['init', '-y'], work);
  run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', join(work, tgz)], work);
  const bin = join(work, 'node_modules/.bin/takeida-mcp');
  const key = 'tkd_packcheck_0123456789abcdef';

  // 1. No key: it loads every module, then refuses with words.
  const noKey = spawnSync(bin, [], { cwd: work, encoding: 'utf8', env: { PATH: process.env.PATH } });
  if (noKey.status !== 1 || !noKey.stderr.includes('TAKEIDA_API_KEY')) fail(`with no key: status ${noKey.status}, stderr ${noKey.stderr}`);

  // 2. A key and a server on this machine that refuses it: it asks /v1/agent/me, refuses to start, and never says the key.
  let asked = '';
  const stub = createServer((req, res) => {
    asked ||= `${req.method} ${req.url} ${req.headers.authorization === `Bearer ${key}` ? 'with-key' : 'without-key'}`;
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'unauthorized', message: 'no' } }));
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${stub.address().port}`;
  // Not spawnSync: the stub answers on this process's event loop.
  const refused = await new Promise((resolve) => {
    const child = spawn(bin, [], { cwd: work, env: { PATH: process.env.PATH, TAKEIDA_API_KEY: key, TAKEIDA_SERVER_URL: url } });
    let stderr = '';
    child.stdout.on('data', () => undefined);
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stderr });
    });
  });
  stub.close();
  if (!asked.startsWith('GET /v1/agent/me') || !asked.endsWith('with-key')) fail(`the server was asked: ${asked || 'nothing'}`);
  if (refused.status !== 1) fail(`a refused key: status ${refused.status}`);
  if (refused.stderr.includes(key)) fail('the key appears in what it printed');
  process.stdout.write(`pack-check: OK: ${tgz}, ${listed.length} files; loads alone; asks ${asked.split(' ').slice(0, 2).join(' ')} with the key; refuses a bad key without printing it\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
