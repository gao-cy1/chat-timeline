import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TailReader } from '../core/tail_reader.mjs';
import { anchorText, createTimelineService } from '../core/timeline_service.mjs';
import { antigravityAdapter } from '../core/antigravity_adapter.mjs';
import { renderMarkdown } from '../web/markdown.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const service = createTimelineService({ antigravityDir: path.join(fixtures, 'antigravity'),
  codexDir: path.join(fixtures, 'codex') });

test('tail combines UTF-8 half-lines, skips malformed rows and resets on truncation', () => {
  const dir = fs.mkdtempSync(path.join(fixtures, '../tail-'));
  try {
    const file = path.join(dir, 'log.jsonl');
    const tail = new TailReader();
    const partial = Buffer.from('{"text":"半行"}\n');
    fs.writeFileSync(file, Buffer.concat([Buffer.from('{"n":1}\nbad\n'), partial.subarray(0, 10)]));
    const first = tail.read(file);
    assert.deepEqual(first, [{ n: 1 }]);
    fs.appendFileSync(file, partial.subarray(10));
    assert.equal(tail.read(file)[0], first[0]);
    assert.deepEqual(tail.read(file), [{ n: 1 }, { text: '半行' }]);
    fs.writeFileSync(file, '{"n":2}\n');
    assert.deepEqual(tail.read(file), [{ n: 2 }]);
  } finally {
    for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file));
    fs.rmdirSync(dir);
  }
});

test('large append retains parsed records', () => {
  const dir = fs.mkdtempSync(path.join(fixtures, '../tail-'));
  const file = path.join(dir, 'large.jsonl');
  try {
    fs.writeFileSync(file, (JSON.stringify({ text: 'x'.repeat(1000) }) + '\n').repeat(11000));
    const tail = new TailReader();
    const first = tail.read(file)[0];
    fs.appendFileSync(file, '{"appended":true}\n');
    const records = tail.read(file);
    assert.equal(records.length, 11001);
    assert.equal(records[0], first);
    assert.deepEqual(records.at(-1), { appended: true });
  } finally {
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
  }
});

test('Antigravity pairs messages and recovers full text', async () => {
  const [turn] = await service.getTimeline({ source: 'antigravity', sessionId: 'demo' });
  assert.equal(turn.question.text, '如何检查时间轴？');
  assert.equal(turn.answer.text, '完整回答：逐轮核对时间轴。');
  assert.equal(turn.answer.truncated, false);
  assert.equal(turn.answer.toolCount, 2);
  assert.match(turn.commentary[0].text, /read_file/);
});

test('Codex rejects injected prompts, filters workers and tracks completion', async () => {
  assert.deepEqual((await service.listSessions()).map(item => item.id), ['main']);
  assert.equal((await service.listSessions({ includeSubagents: true })).find(item => item.id === 'worker').isSubagent, true);
  const turns = await service.getTimeline({ sessionId: 'main' });
  assert.deepEqual(turns.map(turn => turn.question.text), ['真实问题', '旧版提问']);
  assert.equal(turns[0].commentary[0].text, 'commentary');
  assert.match(turns[0].answer.text, /^## Timeline verification\n/);
  assert.equal(turns[0].answer.durationMs, 123);
  assert.equal(turns[1].answer.phaseOrStatus, 'commentary');
  assert.equal(turns[1].answer.text, '仍在处理');
  assert.deepEqual(await service.getTimeline({ sessionId: 'main', query: '处理' }), []);
  assert.deepEqual((await service.getTimeline({ sessionId: 'main', query: '处理', includeCommentary: true }))
    .map(turn => turn.turnIndex), [2]);
});

test('tail caches only projected rows and projects the optional final line', () => {
  const dir = fs.mkdtempSync(path.join(fixtures, '../tail-'));
  const file = path.join(dir, 'projection.jsonl');
  try {
    const encrypted_content = 'x'.repeat(150000);
    const row = JSON.stringify({ id: 1, encrypted_content, payload: { output: encrypted_content } });
    fs.writeFileSync(file, row + '\n{"skip":true}\n{"id":2}');
    const tail = new TailReader();
    const project = row => row.id == null ? null : { id: row.id };
    const first = tail.read(file, { project })[0];
    assert.deepEqual(first, { id: 1 });
    assert.equal(first.encrypted_content, undefined);
    assert.deepEqual(tail.read(file, { project, acceptFinalLine: true }), [{ id: 1 }, { id: 2 }]);
    fs.appendFileSync(file, '\n');
    const records = tail.read(file, { project });
    assert.equal(records[0], first);
    assert.deepEqual(records, [{ id: 1 }, { id: 2 }]);
  } finally {
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
  }
});

test('Antigravity list finds the first explicit user title within the bounded head and caches the list for four seconds', async (t) => {
  const now = t.mock.method(performance, 'now', () => 0);
  const dir = fs.mkdtempSync(path.join(fixtures, '../heads-'));
  const logs = path.join(dir, 'demo', '.system_generated', 'logs');
  const file = path.join(logs, 'transcript.jsonl');
  fs.mkdirSync(logs, { recursive: true });
  try {
    const title = JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '首条提问' });
    const prefix = 'bad\n{"type":"USER_INPUT","source":"OTHER","content":"跳过"}\n';
    const filler = JSON.stringify({ padding: 'x'.repeat(66000) }) + '\n';
    fs.writeFileSync(file, prefix + title + '\n' + filler);
    const adapter = antigravityAdapter(dir);
    assert.equal((await adapter.list())[0].title, '首条提问');
    fs.writeFileSync(file, prefix + filler + title + '\n\n');
    now.mock.mockImplementation(() => 3999);
    assert.equal((await adapter.list())[0].title, '首条提问');
    now.mock.mockImplementation(() => 4000);
    assert.equal((await adapter.list())[0].title, 'demo');
  } finally {
    fs.unlinkSync(file);
    fs.rmdirSync(logs);
    fs.rmdirSync(path.dirname(logs));
    fs.rmdirSync(path.dirname(path.dirname(logs)));
    fs.rmdirSync(dir);
  }
});

test('Markdown renders blocks and highlights text without exposing HTML or unsafe URLs', () => {
  const markdown = '# 标题\n\n**Bold** *em* `code`\n- list\n1. first\n> quote\n' +
    '```js\n<script>&\n```\n' +
    '[secure](https://example.com) [plain](http://example.com) [bad](javascript:alert%281%29)\n' +
    '<img src=x onerror="alert(1)"> <script>alert(1)</script>\n';
  const html = renderMarkdown(markdown, { query: 'Bold' });
  for (const expected of [
    '<h1>标题</h1>', '<strong><mark>Bold</mark></strong>', '<em>em</em>', '<code>code</code>',
    '<ul><li>list</li></ul>', '<ol start="1"><li>first</li></ol>', '<blockquote>quote</blockquote>',
    'data-copy-code', '<pre><code>&lt;script&gt;&amp;\n</code></pre>',
    'href="https://example.com"', 'href="http://example.com"',
    '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;', '&lt;script&gt;alert(1)&lt;/script&gt;'
  ]) assert.ok(html.includes(expected), expected);
  assert.doesNotMatch(html, /href="javascript:|<script|<img|<[^>]+\sonerror=/i);
  assert.doesNotMatch(renderMarkdown('[x](https://example.com/"onerror="x)'), /"onerror="/);
  assert.equal(renderMarkdown("<&'\"", { raw: true }), '<pre>&lt;&amp;&#39;&quot;</pre>');
});

test('copy anchors remove Markdown noise and count Unicode characters', () => {
  const anchor = anchorText('## **' + '一段可在原始对话中搜索定位的文字'.repeat(6) + '**');
  assert.doesNotMatch(anchor, /[#*>`]/);
  assert.equal(Array.from(anchor).length, 60);
  assert.equal(anchorText('> **短句**'), '短句');
});

test('Antigravity cleans USER_REQUEST and ADDITIONAL_METADATA wrappers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-clean-'));
  const logs = path.join(dir, 'conv1', '.system_generated', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(path.join(logs, 'transcript.jsonl'), JSON.stringify({
    type: 'USER_INPUT', source: 'USER_EXPLICIT', step_index: 1,
    content: '<USER_REQUEST>\n真正的用户问题\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-15\n</ADDITIONAL_METADATA>'
  }) + '\n');
  try {
    const agy = antigravityAdapter(dir);
    const sessions = await agy.list();
    assert.equal(sessions[0].title, '真正的用户问题');
    const turns = agy.timeline('conv1');
    assert.equal(turns[0].question.text, '真正的用户问题');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Codex filters guardian_review, exec, automation and subagent sessions accurately', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-filter-'));
  const sessDir = path.join(dir, 'sessions', '2026', '12', '15');
  fs.mkdirSync(sessDir, { recursive: true });
  const writeSession = (name, metaPayload) => {
    fs.writeFileSync(path.join(sessDir, name), JSON.stringify({ type: 'session_meta', payload: metaPayload }) + '\n');
  };
  writeSession('rollout-main.jsonl', { id: 'main-1', thread_source: 'user', source: 'vscode' });
  writeSession('rollout-guardian.jsonl', { id: 'guard-1', thread_source: 'guardian_review', source: { subagent: { other: 'guardian' } }, parent_thread_id: 'main-1' });
  writeSession('rollout-exec.jsonl', { id: 'exec-1', thread_source: 'user', source: 'exec' });
  writeSession('rollout-auto.jsonl', { id: 'auto-1', thread_source: 'automation', source: 'vscode' });
  writeSession('rollout-sub.jsonl', { id: 'sub-1', thread_source: 'subagent', source: { subagent: { thread_spawn: { parent_thread_id: 'main-1' } } }, parent_thread_id: 'main-1' });
  try {
    const svc = createTimelineService({ codexDir: dir });
    const defaultList = await svc.listSessions({ source: 'codex', includeSubagents: false });
    assert.deepEqual(defaultList.map(s => [s.id, s.kind]), [['main-1', 'main']]);
    const fullList = await svc.listSessions({ source: 'codex', includeSubagents: true });
    const kinds = Object.fromEntries(fullList.map(s => [s.id, s.kind]));
    assert.deepEqual(kinds, {
      'main-1': 'main',
      'guard-1': 'guardian',
      'exec-1': 'exec',
      'auto-1': 'automation',
      'sub-1': 'subagent'
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Codex groups attached side threads into parent sideThreads and filters boundary notice', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-side-'));
  const sessDir = path.join(dir, 'sessions', '2026', '12', '15');
  fs.mkdirSync(sessDir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'session_index.jsonl'), [
    JSON.stringify({ id: 'main-1', thread_name: '主对话', updated_at: '2026-12-15T10:00:00Z' }),
    JSON.stringify({ id: 'side-1', thread_name: '侧边问题', updated_at: '2026-12-15T12:00:00Z' }),
    JSON.stringify({ id: 'side-orphan', thread_name: '孤儿侧边', updated_at: '2026-12-15T09:00:00Z' })
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(sessDir, 'rollout-main.jsonl'), JSON.stringify({
    type: 'session_meta', payload: { id: 'main-1', thread_source: 'user', source: 'vscode' }
  }) + '\n');
  fs.writeFileSync(path.join(sessDir, 'rollout-side.jsonl'), [
    JSON.stringify({ type: 'session_meta', payload: { id: 'side-1', thread_source: 'user', source: 'vscode', attached_thread: true, forked_from_id: 'main-1' } }),
    JSON.stringify({ type: 'response_item', timestamp: '2026-12-15T12:00:01Z', metadata: { user_input_order: 0 }, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Side conversation boundary. Everything before this boundary is inherited.' }] } }),
    JSON.stringify({ type: 'response_item', timestamp: '2026-12-15T12:00:02Z', metadata: { user_input_order: 1 }, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '真正的侧边提问' }] } })
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(sessDir, 'rollout-orphan.jsonl'), JSON.stringify({
    type: 'session_meta', payload: { id: 'side-orphan', thread_source: 'user', source: 'vscode', attached_thread: true, forked_from_id: 'missing-parent' }
  }) + '\n');
  fs.utimesSync(path.join(sessDir, 'rollout-main.jsonl'), new Date('2026-12-15T10:00:00Z'), new Date('2026-12-15T10:00:00Z'));
  fs.utimesSync(path.join(sessDir, 'rollout-side.jsonl'), new Date('2026-12-15T12:00:00Z'), new Date('2026-12-15T12:00:00Z'));
  fs.utimesSync(path.join(sessDir, 'rollout-orphan.jsonl'), new Date('2026-12-15T09:00:00Z'), new Date('2026-12-15T09:00:00Z'));
  try {
    const svc = createTimelineService({ codexDir: dir });
    const list = await svc.listSessions({ source: 'codex', includeSubagents: false });
    assert.deepEqual(list.map(s => s.id), ['main-1', 'side-orphan']);
    assert.equal(list[0].sideThreads.length, 1);
    assert.equal(list[0].sideThreads[0].id, 'side-1');
    assert.equal(Date.parse(list[0].updatedAt), Date.parse('2026-12-15T12:00:00Z'));
    assert.equal(list[1].kind, 'side');
    const turns = await svc.getTimeline({ source: 'codex', sessionId: 'side-1' });
    assert.deepEqual(turns.map(t => t.question.text), ['真正的侧边提问']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
