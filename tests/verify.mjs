import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures');
const CLEAN_ENV = { ...process.env };
delete CLEAN_ENV.ANTIGRAVITY_LS_ADDRESS;
delete CLEAN_ENV.ANTIGRAVITY_CSRF_TOKEN;

function walkJs(dir, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJs(full, list);
    else if (entry.name.endsWith('.mjs') || (full.includes(`${path.sep}web${path.sep}`) && entry.name.endsWith('.js'))) {
      list.push(full);
    }
  }
  return list;
}

function runSync(args) {
  execFileSync(process.execPath, args, { cwd: ROOT, env: CLEAN_ENV, stdio: 'inherit' });
}

async function verifyHttp() {
  const server = spawn(process.execPath, [
    'packages/codex-companion/server.mjs',
    '--port', '0',
    '--antigravity-dir', path.join(FIXTURES, 'antigravity'),
    '--codex-dir', path.join(FIXTURES, 'codex')
  ], { cwd: ROOT, env: CLEAN_ENV, stdio: ['pipe', 'pipe', 'inherit'] });

  try {
    const base = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Server startup timeout')), 10000);
      server.stdout.on('data', chunk => {
        buf += String(chunk);
        const nl = buf.indexOf('\n');
        if (nl !== -1) {
          clearTimeout(timer);
          resolve(buf.slice(0, nl).trim());
        }
      });
      server.on('exit', code => {
        clearTimeout(timer);
        reject(new Error(`Server exited early with code ${code}`));
      });
    });

    assert.ok(base.startsWith('http://127.0.0.1:'), base);

    const getJson = async (route, params = {}) => {
      const qs = new URLSearchParams(params).toString();
      const res = await fetch(`${base}/api/${route}${qs ? '?' + qs : ''}`);
      assert.equal(res.status, 200);
      return res.json();
    };

    assert.equal((await getJson('health')).ok, true);

    for (const [source, session, expected] of [
      ['antigravity', 'demo', ['如何检查时间轴？']],
      ['codex', 'main', ['真实问题', '旧版提问']]
    ]) {
      const { sessions } = await getJson('sessions', { source });
      assert.deepEqual(sessions.map(s => s.id), [session]);
      const { turns } = await getJson('timeline', { source, sessionId: session });
      assert.deepEqual(turns.map(t => t.question.text), expected);
      assert.ok(turns[0].answer.text);
    }

    assert.equal((await getJson('sessions', { source: 'codex', includeSubagents: '1' })).sessions.length, 2);
    assert.deepEqual((await getJson('timeline', { sessionId: 'main', query: 'commentary' })).turns, []);
    assert.equal((await getJson('timeline', { sessionId: 'main', query: 'commentary', includeCommentary: '1' })).turns.length, 1);

    for (const route of ['/', '/styles.css', '/favicon.svg', '/favicon.png', '/markdown.js', '/app.js', '/markdown.mjs', '/preload.js']) {
      const res = await fetch(base + route);
      assert.equal(res.status, 200, route);
      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(buf.length > 0, route);
      if (route === '/') assert.ok(buf.toString('utf8').includes('<script src="/preload.js"></script>'));
      if (route === '/preload.js') assert.equal(buf.toString('utf8'), '// standalone mode\n');
    }
  } finally {
    if (server.exitCode === null) {
      server.stdin.write('stop\n');
      server.stdin.end();
      await new Promise(resolve => server.once('exit', resolve));
    }
    assert.equal(server.exitCode, 0);
  }
  console.log('HTTP checks passed');
}

for (const file of walkJs(ROOT).sort()) {
  runSync(['--check', file]);
}
runSync(['--test', '--test-isolation=none', 'tests/test_adapters.mjs']);
await verifyHttp();
console.log('Verification passed');
